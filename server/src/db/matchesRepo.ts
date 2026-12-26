import type {
  BallEvent,
  Bucket,
  ChatMessage,
  ExtraType,
  LeaderboardEntry,
  MatchSummary,
  PredictionRecord,
} from '../../../shared/types.ts';
import { scorePrediction } from '../../../shared/scorecard.ts';
import { pool } from './index.ts';

interface BallRow {
  id: number;
  match_id: string;
  seq: number;
  cycle: number;
  innings: number;
  over_num: number;
  ball_in_over: number;
  legal_ball: boolean;
  runs: number;
  bat_runs: number;
  extras: number;
  extra_type: ExtraType | null;
  is_wicket: boolean;
  wicket_kind: string | null;
  batsman: string;
  bowler: string;
  batting_team: string;
  bowling_team: string;
  commentary: string;
  created_at: Date;
}

export function rowToBall(row: BallRow): BallEvent {
  return {
    type: 'ball',
    id: row.id,
    matchId: row.match_id,
    seq: row.seq,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over_num,
    ballInOver: row.ball_in_over,
    legalBall: row.legal_ball,
    runs: row.runs,
    batRuns: row.bat_runs,
    extras: row.extras,
    extraType: row.extra_type,
    isWicket: row.is_wicket,
    wicketKind: row.wicket_kind,
    batsman: row.batsman,
    bowler: row.bowler,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    commentary: row.commentary,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export async function listMatches(): Promise<MatchSummary[]> {
  const { rows } = await pool.query<{
    id: string;
    title: string;
    status: string;
    team_a: string;
    team_b: string;
    cycle: number;
    current_innings: number;
  }>('SELECT id, title, status, team_a, team_b, cycle, current_innings FROM matches ORDER BY id');
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    teamA: r.team_a,
    teamB: r.team_b,
    cycle: r.cycle,
    currentInnings: r.current_innings,
  }));
}

export async function getMatch(matchId: string): Promise<MatchSummary | null> {
  const { rows } = await pool.query<{
    id: string;
    title: string;
    status: string;
    team_a: string;
    team_b: string;
    cycle: number;
    current_innings: number;
  }>(
    'SELECT id, title, status, team_a, team_b, cycle, current_innings FROM matches WHERE id = $1',
    [matchId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    teamA: r.team_a,
    teamB: r.team_b,
    cycle: r.cycle,
    currentInnings: r.current_innings,
  };
}

export async function getBallsSince(matchId: string, sinceSeq = 0): Promise<BallEvent[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT id, match_id, seq, cycle, innings, over_num, ball_in_over, legal_ball,
            runs, bat_runs, extras, extra_type, is_wicket, wicket_kind,
            batsman, bowler, batting_team, bowling_team, commentary, created_at
     FROM balls
     WHERE match_id = $1 AND seq > $2
     ORDER BY seq ASC`,
    [matchId, sinceSeq],
  );
  return rows.map(rowToBall);
}

export async function getLatestCycleBalls(matchId: string): Promise<BallEvent[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT b.id, b.match_id, b.seq, b.cycle, b.innings, b.over_num, b.ball_in_over, b.legal_ball,
            b.runs, b.bat_runs, b.extras, b.extra_type, b.is_wicket, b.wicket_kind,
            b.batsman, b.bowler, b.batting_team, b.bowling_team, b.commentary, b.created_at
     FROM balls b
     JOIN matches m ON m.id = b.match_id
     WHERE b.match_id = $1 AND b.cycle = m.cycle
     ORDER BY b.seq ASC`,
    [matchId],
  );
  return rows.map(rowToBall);
}

export interface NewBallInput {
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  runs: number;
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketKind: string | null;
  batsman: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  commentary: string;
}

export async function persistSimulatedBall(input: NewBallInput): Promise<BallEvent> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock match row so concurrent calls never generate duplicate seq
    await client.query('SELECT id FROM matches WHERE id = $1 FOR UPDATE', [input.matchId]);
    const seqRes = await client.query<{ next_seq: number }>(
      'SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM balls WHERE match_id = $1',
      [input.matchId],
    );
    const nextSeq = seqRes.rows[0].next_seq;

    const { rows } = await client.query<BallRow>(
      `INSERT INTO balls (
         match_id, seq, cycle, innings, over_num, ball_in_over, legal_ball,
         runs, bat_runs, extras, extra_type, is_wicket, wicket_kind,
         batsman, bowler, batting_team, bowling_team, commentary
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING *`,
      [
        input.matchId,
        nextSeq,
        input.cycle,
        input.innings,
        input.over,
        input.ballInOver,
        input.legalBall,
        input.runs,
        input.batRuns,
        input.extras,
        input.extraType,
        input.isWicket,
        input.wicketKind,
        input.batsman,
        input.bowler,
        input.battingTeam,
        input.bowlingTeam,
        input.commentary,
      ],
    );

    await client.query(
      'UPDATE matches SET cycle = $2, current_innings = $3 WHERE id = $1',
      [input.matchId, input.cycle, input.innings],
    );

    await client.query('COMMIT');
    return rowToBall(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function updateBallCommentary(
  matchId: string,
  seq: number,
  commentary: string,
): Promise<void> {
  await pool.query(
    'UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2',
    [matchId, seq, commentary],
  );
}

export async function scoreOverPredictions(
  matchId: string,
  cycle: number,
  innings: number,
  overNum: number,
  overRuns: number,
): Promise<boolean> {
  const { rows } = await pool.query<{ id: number; bucket: Bucket }>(
    `SELECT id, bucket FROM predictions
     WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND points IS NULL`,
    [matchId, cycle, innings, overNum],
  );
  if (rows.length === 0) return false;

  for (const row of rows) {
    const pts = scorePrediction(row.bucket, overRuns);
    await pool.query('UPDATE predictions SET points = $2 WHERE id = $1', [row.id, pts]);
  }
  return true;
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const { rows } = await pool.query<{
    user_id: number;
    name: string;
    points: string;
    exact_hits: string;
    adjacent_hits: string;
    predictions_count: string;
  }>(
    `SELECT u.id AS user_id,
            u.name,
            COALESCE(SUM(p.points), 0)::text AS points,
            COUNT(*) FILTER (WHERE p.points = 10)::text AS exact_hits,
            COUNT(*) FILTER (WHERE p.points = 3)::text AS adjacent_hits,
            COUNT(*)::text AS predictions_count
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY COALESCE(SUM(p.points), 0) DESC,
              COUNT(*) FILTER (WHERE p.points = 10) DESC,
              u.id ASC
     LIMIT 50`,
    [matchId],
  );
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.name,
    points: Number(r.points),
    exactHits: Number(r.exact_hits),
    adjacentHits: Number(r.adjacent_hits),
    predictionsCount: Number(r.predictions_count),
  }));
}

export async function getUserPredictions(
  matchId: string,
  userId: number,
  cycle: number,
): Promise<PredictionRecord[]> {
  const { rows } = await pool.query<{
    id: number;
    match_id: string;
    user_id: number;
    cycle: number;
    innings: number;
    over_num: number;
    bucket: Bucket;
    points: number | null;
    created_at: Date;
  }>(
    `SELECT id, match_id, user_id, cycle, innings, over_num, bucket, points, created_at
     FROM predictions
     WHERE match_id = $1 AND user_id = $2 AND cycle = $3
     ORDER BY innings DESC, over_num DESC`,
    [matchId, userId, cycle],
  );
  return rows.map((r) => ({
    id: r.id,
    matchId: r.match_id,
    userId: r.user_id,
    cycle: r.cycle,
    innings: r.innings,
    over: r.over_num,
    bucket: r.bucket,
    points: r.points,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function getRecentChat(matchId: string, limit = 50): Promise<ChatMessage[]> {
  const { rows } = await pool.query<{
    id: number;
    match_id: string;
    user_id: number;
    user_name: string;
    text: string;
    created_at: Date;
  }>(
    `SELECT id, match_id, user_id, user_name, text, created_at
     FROM chat_messages
     WHERE match_id = $1
     ORDER BY id DESC
     LIMIT $2`,
    [matchId, limit],
  );
  return rows
    .reverse()
    .map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      text: r.text,
      createdAt: r.created_at.toISOString(),
    }));
}

export async function insertChatMessage(
  matchId: string,
  userId: number,
  userName: string,
  text: string,
): Promise<ChatMessage> {
  const { rows } = await pool.query<{
    id: number;
    match_id: string;
    user_id: number;
    user_name: string;
    text: string;
    created_at: Date;
  }>(
    `INSERT INTO chat_messages (match_id, user_id, user_name, text)
     VALUES ($1, $2, $3, $4)
     RETURNING id, match_id, user_id, user_name, text, created_at`,
    [matchId, userId, userName, text],
  );
  const r = rows[0];
  return {
    id: r.id,
    matchId: r.match_id,
    userId: r.user_id,
    userName: r.user_name,
    text: r.text,
    createdAt: r.created_at.toISOString(),
  };
}
