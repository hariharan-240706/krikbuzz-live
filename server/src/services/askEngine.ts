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
  'UNSUPPORTED',
] as const;

export type SupportedQuery = (typeof SUPPORTED_QUERIES)[number];

const UNSUPPORTED_ANSWER =
  'I can only answer factual questions about the current match (score, run rate, top batsman, top bowler, boundaries, extras, last over, last wicket, or match status).';

export function classifyQuestionFallback(question: string): SupportedQuery {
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

  if (/\b(last wicket|recent wicket|who got out|latest wicket|dismissal)\b/i.test(q)) {
    return 'LAST_WICKET';
  }
  if (/\b(last over|previous over|recent over|this over|current over)\b/i.test(q)) {
    return 'LAST_OVER';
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

export async function selectMatchQuery(question: string): Promise<SupportedQuery> {
  const systemPrompt = [
    'You are an intent router for a live cricket match assistant.',
    'Choose EXACTLY ONE query ID from this list based on the user question, and reply ONLY with JSON {"query":"<ID>"}:',
    '- SCORE_SUMMARY: current score, runs, wickets, overs',
    '- RUN_RATE: current run rate or required run rate',
    '- TOP_BATSMAN: highest run scorer in the current match cycle',
    '- TOP_BOWLER: leading wicket taker / best bowler in the current match cycle',
    '- BOUNDARIES: count of fours and sixes',
    '- EXTRAS: count of wides, no-balls, byes, leg-byes',
    '- LAST_OVER: runs and wickets in the latest over',
    '- LAST_WICKET: details of the most recent wicket',
    '- MATCH_STATUS: target, chase status, innings, cycle, or match result',
    '- UNSUPPORTED: predictions about who will win, general cricket history/trivia, weather, off-topic requests, or anything else',
  ].join('\n');

  const raw = await callLlm(systemPrompt, question, 3500);
  if (raw) {
    try {
      const match = raw.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(match ? match[0] : raw) as { query?: string };
      if (parsed.query && (SUPPORTED_QUERIES as readonly string[]).includes(parsed.query)) {
        return parsed.query as SupportedQuery;
      }
    } catch {
      const keyMatch = raw.match(/query["']?\s*:\s*["']?([A-Z_]+)/i)?.[1]?.toUpperCase();
      const token = keyMatch ?? raw.trim().toUpperCase().replace(/[^A-Z_]/g, '');
      if ((SUPPORTED_QUERIES as readonly string[]).includes(token)) {
        return token as SupportedQuery;
      }
    }
  }
  return classifyQuestionFallback(question);
}

export function executeMatchQuery(
  query: SupportedQuery,
  allBalls: readonly BallEvent[],
  match: MatchSummary,
  oversPerInnings = DEFAULT_OVERS_PER_INNINGS,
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
