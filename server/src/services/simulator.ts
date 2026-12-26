import type { BallEvent, ExtraType } from '../../../shared/types.ts';
import {
  computeScorecard,
  DEFAULT_OVERS_PER_INNINGS,
} from '../../../shared/scorecard.ts';
import {
  getLatestCycleBalls,
  getLeaderboard,
  getMatch,
  persistSimulatedBall,
  scoreOverPredictions,
  updateBallCommentary,
} from '../db/matchesRepo.ts';
import { generateBallCommentary, templateCommentary } from './ai.ts';
import { wsHub } from './wsHub.ts';

const TEAM_LINEUPS: Record<string, { batters: string[]; bowlers: string[] }> = {
  'Chennai Kings': {
    batters: [
      'R. Gaikwad',
      'D. Conway',
      'S. Dube',
      'R. Jadeja',
      'M. Dhoni',
      'A. Rahane',
      'M. Ali',
      'D. Chahar',
      'S. Thakur',
      'M. Pathirana',
      'T. Deshpande',
    ],
    bowlers: ['D. Chahar', 'T. Deshpande', 'R. Jadeja', 'M. Ali', 'M. Pathirana'],
  },
  'Mumbai Stars': {
    batters: [
      'R. Sharma',
      'I. Kishan',
      'S. Yadav',
      'T. Varma',
      'H. Pandya',
      'T. David',
      'N. Wadhera',
      'G. Coetzee',
      'P. Chawla',
      'J. Bumrah',
      'A. Madhwal',
    ],
    bowlers: ['J. Bumrah', 'G. Coetzee', 'H. Pandya', 'P. Chawla', 'A. Madhwal'],
  },
};

function getLineup(team: string) {
  return (
    TEAM_LINEUPS[team] ?? {
      batters: ['Opener 1', 'Opener 2', 'Batter 3', 'Batter 4', 'Batter 5', 'Batter 6', 'Batter 7', 'Batter 8', 'Batter 9', 'Batter 10', 'Batter 11'],
      bowlers: ['Bowler 1', 'Bowler 2', 'Bowler 3', 'Bowler 4', 'Bowler 5'],
    }
  );
}

interface GeneratedOutcome {
  legalBall: boolean;
  runs: number;
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketKind: string | null;
}

const WICKET_KINDS = ['caught', 'bowled', 'lbw', 'run out'] as const;

function rollOutcome(): GeneratedOutcome {
  const r = Math.random();
  if (r < 0.25) {
    return { legalBall: true, runs: 0, batRuns: 0, extras: 0, extraType: null, isWicket: false, wicketKind: null };
  }
  if (r < 0.54) {
    return { legalBall: true, runs: 1, batRuns: 1, extras: 0, extraType: null, isWicket: false, wicketKind: null };
  }
  if (r < 0.68) {
    return { legalBall: true, runs: 2, batRuns: 2, extras: 0, extraType: null, isWicket: false, wicketKind: null };
  }
  if (r < 0.80) {
    return { legalBall: true, runs: 4, batRuns: 4, extras: 0, extraType: null, isWicket: false, wicketKind: null };
  }
  if (r < 0.88) {
    return { legalBall: true, runs: 6, batRuns: 6, extras: 0, extraType: null, isWicket: false, wicketKind: null };
  }
  if (r < 0.92) {
    return { legalBall: false, runs: 1, batRuns: 0, extras: 1, extraType: 'wide', isWicket: false, wicketKind: null };
  }
  if (r < 0.945) {
    const bat = Math.random() < 0.4 ? 4 : 1;
    return { legalBall: false, runs: bat + 1, batRuns: bat, extras: 1, extraType: 'noball', isWicket: false, wicketKind: null };
  }
  if (r < 0.96) {
    return { legalBall: true, runs: 1, batRuns: 0, extras: 1, extraType: 'legbye', isWicket: false, wicketKind: null };
  }
  const kind = WICKET_KINDS[Math.floor(Math.random() * WICKET_KINDS.length)];
  return { legalBall: true, runs: 0, batRuns: 0, extras: 0, extraType: null, isWicket: true, wicketKind: kind };
}

class MatchSimulator {
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private locks = new Map<string, Promise<unknown>>();

  isRunning(matchId: string): boolean {
    return this.timers.has(matchId);
  }

  start(matchId: string, intervalMs = 2500): boolean {
    if (this.timers.has(matchId)) return false;
    const timer = setInterval(() => {
      void this.step(matchId).catch((err) => {
        console.error(`Simulator error for ${matchId}:`, err);
      });
    }, intervalMs);
    timer.unref();
    this.timers.set(matchId, timer);
    return true;
  }

  stop(matchId: string): boolean {
    const timer = this.timers.get(matchId);
    if (!timer) return false;
    clearInterval(timer);
    this.timers.delete(matchId);
    return true;
  }

  stopAll(): void {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  step(matchId: string): Promise<BallEvent> {
    const prev = this.locks.get(matchId) ?? Promise.resolve();
    const next = prev.then(() => this.doStep(matchId));
    this.locks.set(
      matchId,
      next.catch(() => undefined),
    );
    return next;
  }

  private async doStep(matchId: string): Promise<BallEvent> {
    const match = await getMatch(matchId);
    if (!match) {
      throw new Error(`Match not found: ${matchId}`);
    }

    const existingCycleBalls = await getLatestCycleBalls(matchId);
    const scorecard = computeScorecard(
      matchId,
      existingCycleBalls,
      match.teamA,
      match.teamB,
      DEFAULT_OVERS_PER_INNINGS,
    );

    let cycle = match.cycle;
    let innings = scorecard.currentInnings;
    let activeBalls = existingCycleBalls;

    const inn1 = scorecard.innings[0];
    const inn2 = scorecard.innings[1];
    const cycleComplete = Boolean(inn1?.completed && inn2?.completed);

    if (cycleComplete) {
      cycle += 1;
      innings = 1;
      activeBalls = [];
    } else if (inn1?.completed && innings === 1) {
      innings = 2;
    }

    const battingTeam = innings === 1 ? match.teamA : match.teamB;
    const bowlingTeam = innings === 1 ? match.teamB : match.teamA;
    const inningsBalls = activeBalls.filter((b) => b.innings === innings);
    const legalSoFar = inningsBalls.filter((b) => b.legalBall).length;
    const wicketsSoFar = inningsBalls.filter((b) => b.isWicket).length;

    const over = Math.floor(legalSoFar / 6) + 1;
    const ballInOver = (legalSoFar % 6) + 1;

    const batLineup = getLineup(battingTeam).batters;
    const bowlLineup = getLineup(bowlingTeam).bowlers;
    const strikerIdx = Math.min(batLineup.length - 1, wicketsSoFar + (legalSoFar % 2));
    const batsman = batLineup[strikerIdx];
    const bowler = bowlLineup[(over - 1) % bowlLineup.length];

    const outcome = rollOutcome();

    const draftBall: BallEvent = {
      type: 'ball',
      id: 0,
      matchId,
      seq: 0,
      cycle,
      innings,
      over,
      ballInOver,
      legalBall: outcome.legalBall,
      runs: outcome.runs,
      batRuns: outcome.batRuns,
      extras: outcome.extras,
      extraType: outcome.extraType,
      isWicket: outcome.isWicket,
      wicketKind: outcome.wicketKind,
      batsman,
      bowler,
      battingTeam,
      bowlingTeam,
      commentary: '',
      createdAt: new Date().toISOString(),
    };
    draftBall.commentary = templateCommentary(draftBall);

    const saved = await persistSimulatedBall({
      matchId,
      cycle,
      innings,
      over,
      ballInOver,
      legalBall: outcome.legalBall,
      runs: outcome.runs,
      batRuns: outcome.batRuns,
      extras: outcome.extras,
      extraType: outcome.extraType,
      isWicket: outcome.isWicket,
      wicketKind: outcome.wicketKind,
      batsman,
      bowler,
      battingTeam,
      bowlingTeam,
      commentary: draftBall.commentary,
    });

    // Fan-out immediately so live feed is never delayed by AI calls
    wsHub.broadcast(matchId, saved);

    // Check if the over just completed (6th legal ball or innings ended) and score predictions
    const updatedInningsBalls = [...inningsBalls, saved];
    const overBalls = updatedInningsBalls.filter((b) => b.over === over);
    const overLegalCount = overBalls.filter((b) => b.legalBall).length;
    const newWickets = updatedInningsBalls.filter((b) => b.isWicket).length;
    const newRuns = updatedInningsBalls.reduce((s, b) => s + b.runs, 0);
    const target = innings === 2 && inn1 ? inn1.runs + 1 : null;
    const inningsEndedNow =
      newWickets >= 10 ||
      (target !== null && newRuns >= target) ||
      (over === DEFAULT_OVERS_PER_INNINGS && overLegalCount >= 6);

    if (overLegalCount >= 6 || inningsEndedNow) {
      const overRuns = overBalls.reduce((s, b) => s + b.runs, 0);
      const scoredAny = await scoreOverPredictions(matchId, cycle, innings, over, overRuns);
      if (scoredAny) {
        const leaderboard = await getLeaderboard(matchId);
        wsHub.broadcast(matchId, { type: 'leaderboard', matchId, leaderboard });
      }
    }

    // Async AI commentary enrichment (fire-and-forget; never delays the ball stream)
    void generateBallCommentary(saved)
      .then(async (aiLine) => {
        if (aiLine && aiLine !== saved.commentary) {
          await updateBallCommentary(matchId, saved.seq, aiLine);
          wsHub.broadcast(matchId, {
            type: 'commentary',
            matchId,
            seq: saved.seq,
            commentary: aiLine,
          });
        }
      })
      .catch(() => undefined);

    return saved;
  }
}

export const simulator = new MatchSimulator();
