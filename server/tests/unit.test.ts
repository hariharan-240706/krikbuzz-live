import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BallEvent, MatchSummary } from '../../shared/types.ts';
import {
  computeRunRate,
  computeScorecard,
  formatOvers,
  runsToBucket,
  scorePrediction,
  validatePredictionTarget,
} from '../../shared/scorecard.ts';
import {
  classifyQuestionFallback,
  executeMatchQuery,
  extractPlayerQuery,
  resolveMatchQuery,
} from '../src/services/askEngine.ts';
import { setLlmOverrideForTest } from '../src/services/ai.ts';
import { containsAbusiveLanguage, moderateChatText } from '../src/services/moderation.ts';
import { mergeReplayAndLive } from '../src/services/replay.ts';

function makeBall(overrides: Partial<BallEvent>): BallEvent {
  return {
    type: 'ball',
    id: 1,
    matchId: 'test',
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legalBall: true,
    runs: 1,
    batRuns: 1,
    extras: 0,
    extraType: null,
    isWicket: false,
    wicketKind: null,
    batsman: 'R. Gaikwad',
    bowler: 'J. Bumrah',
    battingTeam: 'Chennai Kings',
    bowlingTeam: 'Mumbai Stars',
    commentary: '1 run',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('overs formatting and run rate ignore illegal balls in overs count', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');
  assert.equal(computeRunRate(0, 0), 0);
  assert.equal(computeRunRate(18, 12), 9);

  const balls: BallEvent[] = [
    makeBall({ seq: 1, over: 1, ballInOver: 1, legalBall: false, runs: 1, batRuns: 0, extras: 1, extraType: 'wide' }),
    makeBall({ seq: 2, over: 1, ballInOver: 1, legalBall: true, runs: 4, batRuns: 4 }),
    makeBall({ seq: 3, over: 1, ballInOver: 2, legalBall: true, runs: 6, batRuns: 6 }),
    makeBall({ seq: 4, over: 1, ballInOver: 3, legalBall: true, runs: 0, batRuns: 0, isWicket: true, wicketKind: 'bowled' }),
  ];

  const sc = computeScorecard('test', balls);
  assert.equal(sc.innings[0].runs, 11);
  assert.equal(sc.innings[0].wickets, 1);
  assert.equal(sc.innings[0].legalBalls, 3);
  assert.equal(sc.innings[0].overs, '0.3');
  assert.equal(sc.innings[0].runRate, 22);
});

test('prediction buckets and scoring award 10 exact, 3 adjacent, 0 far', () => {
  assert.equal(runsToBucket(0), '0-5');
  assert.equal(runsToBucket(5), '0-5');
  assert.equal(runsToBucket(6), '6-10');
  assert.equal(runsToBucket(10), '6-10');
  assert.equal(runsToBucket(11), '11+');

  assert.equal(scorePrediction('0-5', 3), 10);
  assert.equal(scorePrediction('0-5', 8), 3);
  assert.equal(scorePrediction('0-5', 14), 0);

  assert.equal(scorePrediction('6-10', 7), 10);
  assert.equal(scorePrediction('6-10', 2), 3);
  assert.equal(scorePrediction('6-10', 12), 3);

  assert.equal(scorePrediction('11+', 16), 10);
  assert.equal(scorePrediction('11+', 9), 3);
  assert.equal(scorePrediction('11+', 4), 0);
});

test('prediction target locks as soon as an over starts (even on a wide)', () => {
  assert.equal(validatePredictionTarget([], 1, 1, 5).ok, true);
  assert.equal(validatePredictionTarget([], 1, 2, 5).ok, false);

  const afterWide = [
    makeBall({ seq: 1, over: 1, ballInOver: 1, legalBall: false, extraType: 'wide', extras: 1, batRuns: 0, runs: 1 }),
  ];
  const lockCheck = validatePredictionTarget(afterWide, 1, 1, 5);
  assert.equal(lockCheck.ok, false);
  if (!lockCheck.ok) assert.equal(lockCheck.status, 409);

  assert.equal(validatePredictionTarget(afterWide, 1, 2, 5).ok, true);
});

test('WS replay merges missed balls in order before live events with zero duplicates', () => {
  const missed: BallEvent[] = [
    makeBall({ seq: 4 }),
    makeBall({ seq: 2 }),
    makeBall({ seq: 3 }),
  ];
  const buffered = [
    makeBall({ seq: 3 }), // duplicate from overlap
    makeBall({ seq: 4 }), // duplicate from overlap
    { type: 'commentary' as const, matchId: 'test', seq: 4, commentary: 'Updated AI line' },
    makeBall({ seq: 5 }),
    makeBall({ seq: 6 }),
  ];

  const { messages, lastSentSeq } = mergeReplayAndLive(missed, buffered, 1);
  const ballSeqs = messages
    .filter((m): m is BallEvent => m.type === 'ball')
    .map((b) => b.seq);

  assert.deepEqual(ballSeqs, [2, 3, 4, 5, 6]);
  assert.equal(lastSentSeq, 6);
  assert.equal(messages.some((m) => m.type === 'commentary' && m.seq === 4), true);
});

test('moderation word-list blocks abuse and obfuscation while allowing fan banter', async () => {
  assert.equal(containsAbusiveLanguage('Great match!'), false);
  assert.equal(containsAbusiveLanguage('What a massive six!'), false);
  assert.equal(containsAbusiveLanguage('Go Chennai Kings!!'), false);
  assert.equal(containsAbusiveLanguage('Keep the chase alive, killer yorker!'), false);
  assert.equal(containsAbusiveLanguage('You are an idiot'), true);
  assert.equal(containsAbusiveLanguage('what the f*ck was that'), true);
  assert.equal(containsAbusiveLanguage('sh1t umpiring'), true);
  assert.equal(
    containsAbusiveLanguage('You are a pathetic loser, nobody wants you alive here.'),
    true,
  );
  assert.equal(containsAbusiveLanguage('You are worthless'), true);
  assert.equal(containsAbusiveLanguage('Go die loser'), true);
  assert.equal(containsAbusiveLanguage('Kill yourself'), true);

  // Even if LLM fails/returns null (error or disabled), fail-closed fallback blocks harassment
  setLlmOverrideForTest(async () => null);
  try {
    const blocked = await moderateChatText(
      'You are a pathetic loser, nobody wants you alive here.',
    );
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.method, 'wordlist');

    const allowed = await moderateChatText('Great match!');
    assert.equal(allowed.allowed, true);
  } finally {
    setLlmOverrideForTest(null);
  }
});

test('askEngine calculates numbers from ball data and refuses unsupported queries', () => {
  const match: MatchSummary = {
    id: 'demo',
    title: 'Chennai Kings vs Mumbai Stars',
    status: 'live',
    teamA: 'Chennai Kings',
    teamB: 'Mumbai Stars',
    cycle: 1,
    currentInnings: 1,
  };
  const balls = [
    makeBall({ seq: 1, batsman: 'R. Gaikwad', bowler: 'J. Bumrah', runs: 4, batRuns: 4 }),
    makeBall({ seq: 2, batsman: 'R. Gaikwad', bowler: 'J. Bumrah', runs: 6, batRuns: 6, ballInOver: 2 }),
    makeBall({
      seq: 3,
      batsman: 'D. Conway',
      bowler: 'J. Bumrah',
      runs: 0,
      batRuns: 0,
      isWicket: true,
      wicketKind: 'caught',
      ballInOver: 3,
    }),
  ];

  assert.equal(classifyQuestionFallback('What is the current score?'), 'SCORE_SUMMARY');
  assert.equal(classifyQuestionFallback('Who is the top batsman?'), 'TOP_BATSMAN');
  assert.equal(classifyQuestionFallback('Who will win the match?'), 'UNSUPPORTED');
  assert.equal(classifyQuestionFallback('What is the weather in London?'), 'UNSUPPORTED');

  const topBat = executeMatchQuery('TOP_BATSMAN', balls, match);
  assert.equal(topBat.supported, true);
  assert.match(topBat.answer, /R\. Gaikwad/);
  assert.match(topBat.answer, /10 runs/);

  const refused = executeMatchQuery('UNSUPPORTED', balls, match);
  assert.equal(refused.supported, false);
});

test('askEngine handles player-specific run/wicket questions without returning team totals', async () => {
  const match: MatchSummary = {
    id: 'demo',
    title: 'Chennai Kings vs Mumbai Stars',
    status: 'live',
    teamA: 'Chennai Kings',
    teamB: 'Mumbai Stars',
    cycle: 1,
    currentInnings: 1,
  };
  const balls = [
    makeBall({ seq: 1, batsman: 'R. Gaikwad', bowler: 'J. Bumrah', runs: 4, batRuns: 4 }),
    makeBall({ seq: 2, batsman: 'R. Gaikwad', bowler: 'J. Bumrah', runs: 6, batRuns: 6, ballInOver: 2 }),
    makeBall({
      seq: 3,
      batsman: 'D. Conway',
      bowler: 'J. Bumrah',
      runs: 0,
      batRuns: 0,
      isWicket: true,
      wicketKind: 'caught',
      ballInOver: 3,
    }),
  ];

  // Player-specific queries must classify as PLAYER_STATS (not SCORE_SUMMARY)
  assert.equal(classifyQuestionFallback('How many runs did Dhoni score?', match), 'PLAYER_STATS');
  assert.equal(extractPlayerQuery('How many runs did Dhoni score?', match), 'Dhoni');
  assert.equal(classifyQuestionFallback('How many runs did Gaikwad score?', match), 'PLAYER_STATS');
  assert.equal(classifyQuestionFallback("What is Dhoni's score?", match), 'PLAYER_STATS');
  assert.equal(classifyQuestionFallback('How many wickets did Bumrah take?', match), 'PLAYER_STATS');

  // Team name questions still map to SCORE_SUMMARY
  assert.equal(classifyQuestionFallback('How many runs did Chennai Kings score?', match), 'SCORE_SUMMARY');
  assert.equal(classifyQuestionFallback('Who is batting right now?', match), 'CURRENT_PLAYERS');

  // Stored data for a player who batted returns ONLY that player's stats
  const gaikwad = executeMatchQuery('PLAYER_STATS', balls, match, 5, 'Gaikwad');
  assert.equal(gaikwad.supported, true);
  assert.match(gaikwad.answer, /R\. Gaikwad/);
  assert.match(gaikwad.answer, /10 runs off 2 balls/);

  // Stored data for a bowler returns bowling stats
  const bumrah = executeMatchQuery('PLAYER_STATS', balls, match, 5, 'Bumrah');
  assert.equal(bumrah.supported, true);
  assert.match(bumrah.answer, /J\. Bumrah/);
  assert.match(bumrah.answer, /1 wicket for 10 runs in 0\.3 overs/);

  // Player who has NOT played in cycle (e.g. Dhoni or Kohli) is refused, NEVER returns team total
  const dhoni = executeMatchQuery('PLAYER_STATS', balls, match, 5, 'Dhoni');
  assert.equal(dhoni.supported, false);
  assert.doesNotMatch(dhoni.answer, /Chennai Kings/);
  assert.match(dhoni.answer, /no recorded balls for "Dhoni"/i);

  const kohli = executeMatchQuery('PLAYER_STATS', balls, match, 5, 'Kohli');
  assert.equal(kohli.supported, false);
  assert.match(kohli.answer, /no recorded balls for "Kohli"/i);

  // Even if LLM misroutes a player-run question to SCORE_SUMMARY, resolveMatchQuery overrides to PLAYER_STATS
  setLlmOverrideForTest(async () => '{"query":"SCORE_SUMMARY"}');
  try {
    const resolved = await resolveMatchQuery('How many runs did Dhoni score?', match);
    assert.deepEqual(resolved, { query: 'PLAYER_STATS', player: 'Dhoni' });
  } finally {
    setLlmOverrideForTest(null);
  }
});
