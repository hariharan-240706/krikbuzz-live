import type { BallEvent, MatchSummary } from '../../../shared/types.ts';
import {
  computeScorecard,
  DEFAULT_OVERS_PER_INNINGS,
  formatOvers,
} from '../../../shared/scorecard.ts';
import { callLlm } from './ai.ts';

export const SUPPORTED_QUERIES = [
  'SCORE_SUMMARY',
  'RUN_RATE',
  'TOP_BATSMAN',
  'TOP_BOWLER',
  'BOUNDARIES',
  'EXTRAS',
  'LAST_OVER',
  'LAST_WICKET',
  'MATCH_STATUS',
  'CURRENT_PLAYERS',
  'PLAYER_STATS',
  'UNSUPPORTED',
] as const;

export type SupportedQuery = (typeof SUPPORTED_QUERIES)[number];

export const UNSUPPORTED_ANSWER =
  'I can only answer factual questions about the current match (score, run rate, top batsman, top bowler, player stats, boundaries, extras, last over, last wicket, or match status).';

const NON_PLAYER_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'our', 'your', 'their',
  'they', 'we', 'you', 'he', 'she', 'it', 'someone', 'anyone', 'everyone', 'nobody',
  'team', 'teams', 'side', 'sides', 'match', 'game', 'innings', 'inning', 'over', 'overs',
  'ball', 'balls', 'run', 'runs', 'wicket', 'wickets', 'score', 'scores', 'scorecard',
  'total', 'overall', 'current', 'present', 'now', 'today', 'latest', 'last', 'recent',
  'previous', 'first', 'second', 'both', 'each', 'all', 'player', 'players', 'batter',
  'batters', 'batsman', 'batsmen', 'bowler', 'bowlers', 'top', 'best', 'leading', 'highest',
  'most', 'boundary', 'boundaries', 'four', 'fours', 'six', 'sixes', 'extra', 'extras',
  'wide', 'wides', 'noball', 'bye', 'legbye', 'chennai', 'kings', 'mumbai', 'stars',
  'how', 'many', 'much', 'what', 'which', 'who', 'whose', 'where', 'when', 'why',
  'did', 'do', 'does', 'has', 'have', 'had', 'is', 'are', 'was', 'were', 'been',
]);

function cleanCandidateName(raw: string, match?: MatchSummary): string | null {
  const cleaned = raw
    .replace(/['’]s\b/gi, '')
    .replace(/[^a-zA-Z.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();
  if (match) {
    const teamA = match.teamA.toLowerCase();
    const teamB = match.teamB.toLowerCase();
    if (lower === teamA || lower === teamB || teamA.includes(lower) || teamB.includes(lower)) {
      return null;
    }
  }

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) return null;

  const meaningful = tokens.filter((t) => !NON_PLAYER_WORDS.has(t.toLowerCase()));
  if (meaningful.length === 0) return null;

  // Reject single-character non-initials unless paired with a surname token
  if (meaningful.every((t) => t.length < 2)) return null;

  return meaningful.join(' ');
}

export function extractPlayerQuery(question: string, match?: MatchSummary): string | null {
  const q = question.trim();
  if (!q) return null;

  // Don't treat generic leader / over / wicket questions as a player lookup
  if (
    /\b(top batsman|top batter|most runs|leading scorer|highest scorer|best batsman|top bowler|most wickets|leading wicket|best bowler|last wicket|last over|this over|current score)\b/i.test(
      q,
    )
  ) {
    return null;
  }

  const patterns: RegExp[] = [
    /\bhow many (?:runs|balls|fours|sixes|boundaries|wickets) (?:did|has|have) ([a-zA-Z.\s'-]{2,40}?)(?:\s+(?:score|scored|make|made|hit|face|faced|play|played|take|took|get|got))?\??$/i,
    /\bhow many (?:runs|balls|fours|sixes|boundaries|wickets) (?:for|by|of) ([a-zA-Z.\s'-]{2,40}?)\??$/i,
    /\bwhat (?:is|was) ([a-zA-Z.\s'-]{2,40}?)(?:'s|’s) (?:score|runs|wickets|stats|figures)\??$/i,
    /\b([a-zA-Z.\s-]{2,40}?)(?:'s|’s) (?:score|runs|wickets|stats|figures)\b/i,
    /\b(?:did|has) ([a-zA-Z.\s-]{2,40}?) (?:score|scored|hit|take|took|get out|got out|bat|bowl)\b/i,
    /^\s*([a-zA-Z.\s-]{2,30}?)\s+(?:runs|score|wickets|stats)\??$/i,
  ];

  for (const re of patterns) {
    const m = q.match(re);
    if (m?.[1]) {
      const candidate = cleanCandidateName(m[1], match);
      if (candidate) return candidate;
    }
  }

  return null;
}

export function classifyQuestionFallback(question: string, match?: MatchSummary): SupportedQuery {
  const q = question.toLowerCase().trim();
  if (!q) return 'UNSUPPORTED';

  // Reject speculative, predictive, or off-topic questions explicitly
  if (
    /\b(who will win|going to win|predict|prediction|odds|bet|weather|rain|forecast|world cup|ipl|salary|net worth|age|wife|poem|joke|story|code|bitcoin|recipe|capital of)\b/i.test(
      q,
    )
  ) {
    return 'UNSUPPORTED';
  }

  // Must check player-specific questions BEFORE team SCORE_SUMMARY ("runs", "score", "wickets")
  if (extractPlayerQuery(question, match)) {
    return 'PLAYER_STATS';
  }

  if (/\b(last wicket|recent wicket|who got out|latest wicket|dismissal)\b/i.test(q)) {
    return 'LAST_WICKET';
  }
  if (/\b(last over|previous over|recent over|this over|current over)\b/i.test(q)) {
    return 'LAST_OVER';
  }
  if (/\b(who is batting|who is on strike|current batsman|current batter|who is bowling|current bowler)\b/i.test(q)) {
    return 'CURRENT_PLAYERS';
  }
  if (/\b(top batsman|top batter|most runs|leading scorer|highest scorer|best batsman|batsman|batter)\b/i.test(q)) {
    return 'TOP_BATSMAN';
  }
  if (/\b(top bowler|most wickets|leading wicket|best bowler|bowler|wickets taken)\b/i.test(q)) {
    return 'TOP_BOWLER';
  }
  if (/\b(boundary|boundaries|fours|sixes|how many 4s|how many 6s)\b/i.test(q)) {
    return 'BOUNDARIES';
  }
  if (/\b(extra|extras|wide|wides|no ball|noball|bye|legbye)\b/i.test(q)) {
    return 'EXTRAS';
  }
  if (/\b(run rate|runrate|crr|rrr|required rate)\b/i.test(q)) {
    return 'RUN_RATE';
  }
  if (/\b(target|chase|chasing|status|innings|cycle|who is ahead|leading|result)\b/i.test(q)) {
    return 'MATCH_STATUS';
  }
  if (/\b(score|scorecard|runs|wickets|overs)\b/i.test(q)) {
    return 'SCORE_SUMMARY';
  }

  return 'UNSUPPORTED';
}

export async function resolveMatchQuery(
  question: string,
  match?: MatchSummary,
): Promise<{ query: SupportedQuery; player?: string }> {
  const systemPrompt = [
    'You are an intent router for a live cricket match assistant.',
    'Choose EXACTLY ONE query ID from this list based on the user question, and reply ONLY with JSON {"query":"<ID>"} (or {"query":"PLAYER_STATS","player":"<name>"}):',
    '- SCORE_SUMMARY: overall team score, runs, wickets, overs',
    '- RUN_RATE: current run rate or required run rate',
    '- TOP_BATSMAN: highest run scorer in the current match cycle',
    '- TOP_BOWLER: leading wicket taker / best bowler in the current match cycle',
    '- BOUNDARIES: count of fours and sixes',
    '- EXTRAS: count of wides, no-balls, byes, leg-byes',
    '- LAST_OVER: runs and wickets in the latest over',
    '- LAST_WICKET: details of the most recent wicket',
    '- CURRENT_PLAYERS: who is currently batting or bowling',
    '- PLAYER_STATS: runs, balls, boundaries, or wickets for a specific named player (include "player":"<name>")',
    '- MATCH_STATUS: target, chase status, innings, cycle, or match result',
    '- UNSUPPORTED: predictions about who will win, general cricket history/trivia, weather, off-topic requests, or anything else',
    'IMPORTANT: If the question asks about a specific named player (e.g. "Dhoni", "Kohli", "Gaikwad", "Bumrah"), NEVER choose SCORE_SUMMARY, TOP_BATSMAN, or TOP_BOWLER; choose PLAYER_STATS with "player" or UNSUPPORTED.',
  ].join('\n');

  const detectedPlayer = extractPlayerQuery(question, match);
  const raw = await callLlm(systemPrompt, question, 3500);
  if (raw) {
    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw) as {
        query?: string;
        player?: string;
      };
      if (parsed.query && (SUPPORTED_QUERIES as readonly string[]).includes(parsed.query)) {
        const selected = parsed.query as SupportedQuery;
        const player =
          typeof parsed.player === 'string' && parsed.player.trim()
            ? parsed.player.trim()
            : detectedPlayer ?? undefined;

        // Guard: never let a player-specific runs/wickets question fall into team totals
        if (
          detectedPlayer &&
          selected !== 'UNSUPPORTED' &&
          selected !== 'PLAYER_STATS'
        ) {
          return { query: 'PLAYER_STATS', player: detectedPlayer };
        }
        return { query: selected, player };
      }
    } catch {
      const keyMatch = raw.match(/query["']?\s*:\s*["']?([A-Z_]+)/i)?.[1]?.toUpperCase();
      const token = keyMatch ?? raw.trim().toUpperCase().replace(/[^A-Z_]/g, '');
      if ((SUPPORTED_QUERIES as readonly string[]).includes(token)) {
        const selected = token as SupportedQuery;
        if (detectedPlayer && selected !== 'UNSUPPORTED' && selected !== 'PLAYER_STATS') {
          return { query: 'PLAYER_STATS', player: detectedPlayer };
        }
        return { query: selected, player: detectedPlayer ?? undefined };
      }
    }
  }

  const fallbackQuery = classifyQuestionFallback(question, match);
  return {
    query: fallbackQuery,
    player: fallbackQuery === 'PLAYER_STATS' ? detectedPlayer ?? undefined : undefined,
  };
}

export async function selectMatchQuery(question: string): Promise<SupportedQuery> {
  const { query } = await resolveMatchQuery(question);
  return query;
}

function tokenizePlayerName(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function findMatchingPlayers(cycleBalls: readonly BallEvent[], queryName: string): string[] {
  const allPlayers = new Set<string>();
  for (const b of cycleBalls) {
    allPlayers.add(b.batsman);
    allPlayers.add(b.bowler);
  }

  const qNorm = tokenizePlayerName(queryName).join(' ');
  const qTokens = tokenizePlayerName(queryName).filter((t) => t.length >= 2);
  if (qTokens.length === 0) return [];

  const exact: string[] = [];
  const partial: string[] = [];

  for (const p of allPlayers) {
    const pTokens = tokenizePlayerName(p);
    const pNorm = pTokens.join(' ');
    if (pNorm === qNorm) {
      exact.push(p);
      continue;
    }
    const allTokensMatch = qTokens.every((qt) => pTokens.includes(qt));
    if (allTokensMatch) {
      partial.push(p);
    }
  }

  return exact.length > 0 ? exact : partial;
}

export function executeMatchQuery(
  query: SupportedQuery,
  allBalls: readonly BallEvent[],
  match: MatchSummary,
  oversPerInnings = DEFAULT_OVERS_PER_INNINGS,
  playerQuery?: string,
): { answer: string; supported: boolean; query: SupportedQuery } {
  if (query === 'UNSUPPORTED') {
    return { answer: UNSUPPORTED_ANSWER, supported: false, query };
  }

  const scorecard = computeScorecard(
    match.id,
    allBalls,
    match.teamA,
    match.teamB,
    oversPerInnings,
  );
  const cycleBalls = allBalls
    .filter((b) => b.cycle === scorecard.cycle)
    .slice()
    .sort((a, b) => a.seq - b.seq);

  if (cycleBalls.length === 0) {
    if (query === 'PLAYER_STATS') {
      const targetLabel = playerQuery ? `"${playerQuery}"` : 'that player';
      return {
        answer: `I have no recorded balls for ${targetLabel} in Cycle ${scorecard.cycle}.`,
        supported: false,
        query,
      };
    }
    return {
      answer: `${match.title} (Cycle ${scorecard.cycle}): No balls bowled yet in this cycle.`,
      supported: true,
      query,
    };
  }

  const activeInnings =
    scorecard.innings.find((i) => i.innings === scorecard.currentInnings) ??
    scorecard.innings[0];

  switch (query) {
    case 'SCORE_SUMMARY': {
      const parts = scorecard.innings.map(
        (inn) =>
          `Innings ${inn.innings} (${inn.battingTeam}): ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate.toFixed(2)})`,
      );
      const suffix = scorecard.resultText
        ? ` Result: ${scorecard.resultText}.`
        : scorecard.target !== null
          ? ` Target: ${scorecard.target}.`
          : '';
      return {
        answer: `${match.title} (Cycle ${scorecard.cycle}) — ${parts.join(' | ')}.${suffix}`,
        supported: true,
        query,
      };
    }

    case 'RUN_RATE': {
      const base = `${activeInnings.battingTeam} current run rate is ${activeInnings.runRate.toFixed(
        2,
      )} (${activeInnings.runs} runs in ${activeInnings.overs} overs).`;
      if (scorecard.requiredRunRate !== null && scorecard.target !== null && !scorecard.resultText) {
        const needed = Math.max(0, scorecard.target - activeInnings.runs);
        const ballsLeft = Math.max(0, oversPerInnings * 6 - activeInnings.legalBalls);
        return {
          answer: `${base} Required run rate is ${scorecard.requiredRunRate.toFixed(
            2,
          )} (${needed} runs needed from ${ballsLeft} balls).`,
          supported: true,
          query,
        };
      }
      return { answer: base, supported: true, query };
    }

    case 'TOP_BATSMAN': {
      const stats = new Map<string, { runs: number; balls: number; fours: number; sixes: number; team: string }>();
      for (const b of cycleBalls) {
        const cur = stats.get(b.batsman) ?? { runs: 0, balls: 0, fours: 0, sixes: 0, team: b.battingTeam };
        cur.runs += b.batRuns;
        if (b.extraType !== 'wide') cur.balls += 1;
        if (b.batRuns === 4) cur.fours += 1;
        if (b.batRuns === 6) cur.sixes += 1;
        stats.set(b.batsman, cur);
      }
      const ranked = [...stats.entries()].sort((a, b) => b[1].runs - a[1].runs || a[1].balls - b[1].balls);
      const [name, top] = ranked[0];
      return {
        answer: `Top batsman in Cycle ${scorecard.cycle}: ${name} (${top.team}) with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes).`,
        supported: true,
        query,
      };
    }

    case 'TOP_BOWLER': {
      const stats = new Map<string, { wickets: number; runs: number; legalBalls: number; team: string }>();
      for (const b of cycleBalls) {
        const cur = stats.get(b.bowler) ?? { wickets: 0, runs: 0, legalBalls: 0, team: b.bowlingTeam };
        if (b.isWicket && b.wicketKind !== 'run out') cur.wickets += 1;
        if (b.extraType !== 'bye' && b.extraType !== 'legbye') cur.runs += b.runs;
        if (b.legalBall) cur.legalBalls += 1;
        stats.set(b.bowler, cur);
      }
      const ranked = [...stats.entries()].sort(
        (a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs,
      );
      const [name, top] = ranked[0];
      return {
        answer: `Top bowler in Cycle ${scorecard.cycle}: ${name} (${top.team}) with ${top.wickets} wicket${
          top.wickets === 1 ? '' : 's'
        } for ${top.runs} runs in ${formatOvers(top.legalBalls)} overs.`,
        supported: true,
        query,
      };
    }

    case 'BOUNDARIES': {
      const totalFours = scorecard.innings.reduce((s, i) => s + i.fours, 0);
      const totalSixes = scorecard.innings.reduce((s, i) => s + i.sixes, 0);
      return {
        answer: `In Cycle ${scorecard.cycle}, there have been ${totalFours} four${
          totalFours === 1 ? '' : 's'
        } and ${totalSixes} six${totalSixes === 1 ? '' : 'es'} (${totalFours + totalSixes} total boundaries).`,
        supported: true,
        query,
      };
    }

    case 'EXTRAS': {
      const e = activeInnings.extras;
      return {
        answer: `${activeInnings.battingTeam} (Innings ${activeInnings.innings}) has ${e.total} extras: ${e.wide} wide${
          e.wide === 1 ? '' : 's'
        }, ${e.noball} no-ball${e.noball === 1 ? '' : 's'}, ${e.bye} bye${
          e.bye === 1 ? '' : 's'
        }, ${e.legbye} leg-bye${e.legbye === 1 ? '' : 's'}.`,
        supported: true,
        query,
      };
    }

    case 'LAST_OVER': {
      const last = cycleBalls[cycleBalls.length - 1];
      const overBalls = cycleBalls.filter(
        (b) => b.innings === last.innings && b.over === last.over,
      );
      const overRuns = overBalls.reduce((s, b) => s + b.runs, 0);
      const overWickets = overBalls.filter((b) => b.isWicket).length;
      const legalCount = overBalls.filter((b) => b.legalBall).length;
      const state = legalCount >= 6 ? 'completed' : `in progress (${legalCount}/6 legal balls)`;
      return {
        answer: `Latest over (Innings ${last.innings}, Over ${last.over}, ${state}): ${overRuns} runs, ${overWickets} wicket${
          overWickets === 1 ? '' : 's'
        } bowled by ${last.bowler}.`,
        supported: true,
        query,
      };
    }

    case 'LAST_WICKET': {
      const wickets = cycleBalls.filter((b) => b.isWicket);
      const lastWicket = wickets[wickets.length - 1];
      if (!lastWicket) {
        return {
          answer: `No wickets have fallen yet in Cycle ${scorecard.cycle}.`,
          supported: true,
          query,
        };
      }
      return {
        answer: `Last wicket: ${lastWicket.batsman} (${lastWicket.wicketKind ?? 'out'}) off ${lastWicket.bowler} in Innings ${lastWicket.innings}, Over ${lastWicket.over}.${lastWicket.ballInOver}.`,
        supported: true,
        query,
      };
    }

    case 'CURRENT_PLAYERS': {
      const last = cycleBalls[cycleBalls.length - 1];
      return {
        answer: `In Cycle ${scorecard.cycle} (Innings ${last.innings}, Over ${last.over - 1}.${last.ballInOver}): ${last.batsman} (${last.battingTeam}) is facing ${last.bowler} (${last.bowlingTeam}).`,
        supported: true,
        query,
      };
    }

    case 'PLAYER_STATS': {
      if (!playerQuery) {
        return { answer: UNSUPPORTED_ANSWER, supported: false, query: 'UNSUPPORTED' };
      }
      const matches = findMatchingPlayers(cycleBalls, playerQuery);
      if (matches.length !== 1) {
        const reason =
          matches.length === 0
            ? `I have no recorded balls for "${playerQuery}" in Cycle ${scorecard.cycle}.`
            : `Multiple players match "${playerQuery}" (${matches.join(', ')}); please specify the full name.`;
        return { answer: reason, supported: false, query: 'UNSUPPORTED' };
      }

      const playerName = matches[0];
      const batBalls = cycleBalls.filter((b) => b.batsman === playerName);
      const bowlBalls = cycleBalls.filter((b) => b.bowler === playerName);

      const parts: string[] = [];
      let team = '';

      if (batBalls.length > 0) {
        team = batBalls[0].battingTeam;
        const runs = batBalls.reduce((s, b) => s + b.batRuns, 0);
        const ballsFaced = batBalls.filter((b) => b.extraType !== 'wide').length;
        const fours = batBalls.filter((b) => b.batRuns === 4).length;
        const sixes = batBalls.filter((b) => b.batRuns === 6).length;
        const outBall = batBalls.find((b) => b.isWicket);
        const dismissal = outBall ? `, out (${outBall.wicketKind ?? 'out'})` : ', not out';
        parts.push(
          `Batting: ${runs} run${runs === 1 ? '' : 's'} off ${ballsFaced} ball${
            ballsFaced === 1 ? '' : 's'
          } (${fours} fours, ${sixes} sixes${dismissal})`,
        );
      }

      if (bowlBalls.length > 0) {
        if (!team) team = bowlBalls[0].bowlingTeam;
        const wickets = bowlBalls.filter((b) => b.isWicket && b.wicketKind !== 'run out').length;
        const runsConceded = bowlBalls.reduce(
          (s, b) => (b.extraType !== 'bye' && b.extraType !== 'legbye' ? s + b.runs : s),
          0,
        );
        const legal = bowlBalls.filter((b) => b.legalBall).length;
        parts.push(
          `Bowling: ${wickets} wicket${wickets === 1 ? '' : 's'} for ${runsConceded} runs in ${formatOvers(
            legal,
          )} overs`,
        );
      }

      return {
        answer: `${playerName} (${team}) in Cycle ${scorecard.cycle} — ${parts.join(' | ')}.`,
        supported: true,
        query,
      };
    }

    case 'MATCH_STATUS': {
      if (scorecard.resultText) {
        return {
          answer: `Cycle ${scorecard.cycle} finished: ${scorecard.resultText}. A new cycle begins on the next delivery.`,
          supported: true,
          query,
        };
      }
      if (scorecard.target !== null) {
        const needed = Math.max(0, scorecard.target - activeInnings.runs);
        const ballsLeft = Math.max(0, oversPerInnings * 6 - activeInnings.legalBalls);
        return {
          answer: `Cycle ${scorecard.cycle}, Innings 2: ${activeInnings.battingTeam} are ${activeInnings.runs}/${activeInnings.wickets} (${activeInnings.overs} ov), needing ${needed} runs off ${ballsLeft} balls to chase ${scorecard.target}.`,
          supported: true,
          query,
        };
      }
      return {
        answer: `Cycle ${scorecard.cycle}, Innings 1: ${activeInnings.battingTeam} are ${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs (max ${oversPerInnings} overs).`,
        supported: true,
        query,
      };
    }
  }
}
