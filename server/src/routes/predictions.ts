import { Router } from 'express';
import type { Bucket } from '../../../shared/types.ts';
import {
  BUCKETS,
  DEFAULT_OVERS_PER_INNINGS,
  validatePredictionTarget,
} from '../../../shared/scorecard.ts';
import { requireRole } from '../auth.ts';
import { pool } from '../db/index.ts';
import {
  getLatestCycleBalls,
  getLeaderboard,
  getMatch,
  getUserPredictions,
} from '../db/matchesRepo.ts';

export const predictionsRouter = Router();

predictionsRouter.post('/:id/predictions', requireRole('fan', 'admin'), async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }

  const innings = Number(req.body?.innings);
  const over = Number(req.body?.over);
  const bucket = req.body?.bucket as Bucket;

  if (!BUCKETS.includes(bucket)) {
    res.status(400).json({ error: 'bucket must be "0-5", "6-10", or "11+"' });
    return;
  }

  const cycleBalls = await getLatestCycleBalls(match.id);
  const check = validatePredictionTarget(cycleBalls, innings, over, DEFAULT_OVERS_PER_INNINGS);
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }

  const userId = Number(res.locals.userId);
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
    `INSERT INTO predictions (match_id, user_id, cycle, innings, over_num, bucket)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (match_id, user_id, cycle, innings, over_num) DO NOTHING
     RETURNING *`,
    [match.id, userId, match.cycle, innings, over, bucket],
  );

  if (!rows[0]) {
    res.status(409).json({ error: 'Already predicted for this over' });
    return;
  }

  const r = rows[0];
  res.status(201).json({
    prediction: {
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      cycle: r.cycle,
      innings: r.innings,
      over: r.over_num,
      bucket: r.bucket,
      points: r.points,
      createdAt: r.created_at.toISOString(),
    },
  });
});

predictionsRouter.get('/:id/predictions/me', requireRole('fan', 'admin'), async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }
  const userId = Number(res.locals.userId);
  const predictions = await getUserPredictions(match.id, userId, match.cycle);
  res.json({ predictions });
});

predictionsRouter.get('/:id/leaderboard', async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }
  const leaderboard = await getLeaderboard(match.id);
  res.json({ leaderboard });
});
