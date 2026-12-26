import type {
  BallEvent,
  Bucket,
  InningsScore,
  PredictTarget,
  Scorecard,
} from './types.ts';

export const DEFAULT_OVERS_PER_INNINGS = 5;
export const BUCKETS: readonly Bucket[] = ['0-5', '6-10', '11+'] as const;

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function runsToBucket(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: Bucket, actualRuns: number): number {
  const actual = runsToBucket(actualRuns);
  const idxPred = BUCKETS.indexOf(predicted);
  const idxActual = BUCKETS.indexOf(actual);
  if (idxPred === -1 || idxActual === -1) return 0;
  const diff = Math.abs(idxPred - idxActual);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function computeInningsScore(
  balls: readonly BallEvent[],
  innings: number,
  battingTeam: string,
  bowlingTeam: string,
  oversPerInnings = DEFAULT_OVERS_PER_INNINGS,
  targetToChase: number | null = null,
): InningsScore {
  const filtered = balls.filter((b) => b.innings === innings);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extras = { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 };

  for (const b of filtered) {
    runs += b.runs;
    if (b.isWicket) wickets += 1;
    if (b.legalBall) legalBalls += 1;
    if (b.batRuns === 4) fours += 1;
    if (b.batRuns === 6) sixes += 1;
    if (b.extras > 0) {
      extras.total += b.extras;
      if (b.extraType === 'wide') extras.wide += b.extras;
      else if (b.extraType === 'noball') extras.noball += b.extras;
      else if (b.extraType === 'bye') extras.bye += b.extras;
      else if (b.extraType === 'legbye') extras.legbye += b.extras;
    }
  }

  const maxLegalBalls = oversPerInnings * 6;
  const chasedTarget = targetToChase !== null && runs >= targetToChase;
  const completed = wickets >= 10 || legalBalls >= maxLegalBalls || chasedTarget;

  return {
    innings,
    battingTeam: filtered[0]?.battingTeam ?? battingTeam,
    bowlingTeam: filtered[0]?.bowlingTeam ?? bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    fours,
    sixes,
    extras,
    completed,
  };
}

export function getNextPredictionTarget(
  cycleBalls: readonly BallEvent[],
  oversPerInnings = DEFAULT_OVERS_PER_INNINGS,
  teamA = 'Chennai Kings',
  teamB = 'Mumbai Stars',
): PredictTarget | null {
  if (cycleBalls.length === 0) {
    return { innings: 1, over: 1 };
  }

  const inn1 = computeInningsScore(cycleBalls, 1, teamA, teamB, oversPerInnings);
  if (!inn1.completed) {
    const maxOver1 = cycleBalls
      .filter((b) => b.innings === 1)
      .reduce((max, b) => Math.max(max, b.over), 0);
    if (maxOver1 < oversPerInnings) {
      return { innings: 1, over: maxOver1 + 1 };
    }
    return { innings: 2, over: 1 };
  }

  const target = inn1.runs + 1;
  const inn2 = computeInningsScore(cycleBalls, 2, teamB, teamA, oversPerInnings, target);
  if (inn2.completed) {
    return null;
  }

  const maxOver2 = cycleBalls
    .filter((b) => b.innings === 2)
    .reduce((max, b) => Math.max(max, b.over), 0);
  if (maxOver2 < oversPerInnings) {
    return { innings: 2, over: maxOver2 + 1 };
  }
  return null;
}

export function validatePredictionTarget(
  cycleBalls: readonly BallEvent[],
  innings: number,
  over: number,
  oversPerInnings = DEFAULT_OVERS_PER_INNINGS,
): { ok: true } | { ok: false; status: 400 | 409; error: string } {
  if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
    return { ok: false, status: 400, error: 'innings must be 1 or 2' };
  }
  if (!Number.isInteger(over) || over < 1 || over > oversPerInnings) {
    return { ok: false, status: 400, error: `over must be between 1 and ${oversPerInnings}` };
  }

  const alreadyHasBalls = cycleBalls.some((b) => b.innings === innings && b.over === over);
  if (alreadyHasBalls) {
    return { ok: false, status: 409, error: 'Over already started; predictions locked' };
  }

  const inn1 = computeInningsScore(cycleBalls, 1, 'Team A', 'Team B', oversPerInnings);
  const currentInnings = inn1.completed ? 2 : 1;
  if (innings < currentInnings) {
    return { ok: false, status: 409, error: 'Innings already completed; predictions locked' };
  }

  const maxOverInTargetInnings = cycleBalls
    .filter((b) => b.innings === innings)
    .reduce((max, b) => Math.max(max, b.over), 0);
  if (over <= maxOverInTargetInnings) {
    return { ok: false, status: 409, error: 'Over already started or completed; predictions locked' };
  }

  const nextTarget = getNextPredictionTarget(cycleBalls, oversPerInnings);
  if (!nextTarget) {
    return { ok: false, status: 409, error: 'Current cycle is finishing; wait for next over' };
  }
  if (nextTarget.innings !== innings || nextTarget.over !== over) {
    return {
      ok: false,
      status: 400,
      error: `Predictions are only open for the next over (Innings ${nextTarget.innings}, Over ${nextTarget.over})`,
    };
  }

  return { ok: true };
}

export function computeScorecard(
  matchId: string,
  allBalls: readonly BallEvent[],
  teamA = 'Chennai Kings',
  teamB = 'Mumbai Stars',
  oversPerInnings = DEFAULT_OVERS_PER_INNINGS,
): Scorecard {
  const latestCycle = allBalls.reduce((max, b) => Math.max(max, b.cycle), 1);
  const cycleBalls = allBalls
    .filter((b) => b.cycle === latestCycle)
    .slice()
    .sort((a, b) => a.seq - b.seq);

  const inn1 = computeInningsScore(cycleBalls, 1, teamA, teamB, oversPerInnings);
  const target = inn1.completed ? inn1.runs + 1 : null;
  const inn2 = computeInningsScore(cycleBalls, 2, teamB, teamA, oversPerInnings, target);

  const hasInn2Balls = cycleBalls.some((b) => b.innings === 2);
  const currentInnings = inn1.completed || hasInn2Balls ? 2 : 1;

  let requiredRunRate: number | null = null;
  let resultText: string | null = null;
  const maxLegalBalls = oversPerInnings * 6;

  if (target !== null) {
    const runsNeeded = target - inn2.runs;
    const ballsRemaining = Math.max(0, maxLegalBalls - inn2.legalBalls);
    if (inn2.runs >= target) {
      const wicketsLeft = Math.max(1, 10 - inn2.wickets);
      resultText = `${inn2.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
      requiredRunRate = 0;
    } else if (inn2.completed) {
      if (inn2.runs === inn1.runs) {
        resultText = 'Match tied';
      } else {
        const margin = inn1.runs - inn2.runs;
        resultText = `${inn1.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
      requiredRunRate = null;
    } else if (ballsRemaining > 0) {
      requiredRunRate = Number(((runsNeeded / ballsRemaining) * 6).toFixed(2));
    }
  }

  const inningsList = hasInn2Balls || inn1.completed ? [inn1, inn2] : [inn1];
  const nextPredictTarget = getNextPredictionTarget(cycleBalls, oversPerInnings, teamA, teamB);
  const lastBall = cycleBalls[cycleBalls.length - 1] ?? null;

  return {
    matchId,
    cycle: latestCycle,
    oversPerInnings,
    currentInnings,
    target,
    requiredRunRate,
    resultText,
    nextPredictTarget,
    innings: inningsList,
    lastBall,
  };
}
