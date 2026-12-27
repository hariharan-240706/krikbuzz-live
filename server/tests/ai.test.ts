import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { BallEvent } from '../../shared/types.ts';
import { config } from '../src/config.ts';
import {
  callLlm,
  generateBallCommentary,
  getAiMetrics,
  parseRetryAfterMs,
  resetAiStateForTest,
  setLlmOverrideForTest,
  templateCommentary,
} from '../src/services/ai.ts';
import { selectMatchQuery } from '../src/services/askEngine.ts';
import { moderateChatText } from '../src/services/moderation.ts';

const originalFetch = globalThis.fetch;
const originalProvider = config.aiProvider;
const originalGroqKey = config.groqApiKey;

afterEach(() => {
  globalThis.fetch = originalFetch;
  config.aiProvider = originalProvider;
  config.groqApiKey = originalGroqKey;
  setLlmOverrideForTest(null);
  resetAiStateForTest();
});

function sampleBall(overrides: Partial<BallEvent> = {}): BallEvent {
  return {
    type: 'ball',
    id: 1,
    matchId: 'demo',
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legalBall: true,
    runs: 6,
    batRuns: 6,
    extras: 0,
    extraType: null,
    isWicket: false,
    wicketKind: null,
    batsman: 'S. Dube',
    bowler: 'J. Bumrah',
    battingTeam: 'Chennai Kings',
    bowlingTeam: 'Mumbai Stars',
    commentary: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('parseRetryAfterMs handles numeric Retry-After and Groq reset headers', () => {
  assert.equal(parseRetryAfterMs(new Headers({ 'retry-after': '8' })), 8000);
  assert.equal(parseRetryAfterMs(new Headers({ 'retry-after': '1' })), 5000); // clamped min
  assert.equal(parseRetryAfterMs(new Headers({ 'x-ratelimit-reset-requests': '12s' })), 12000);
  assert.equal(parseRetryAfterMs(new Headers({ 'x-ratelimit-reset-requests': '1m10s' })), 60000); // clamped max
  assert.equal(parseRetryAfterMs(new Headers()), 15000);
});

test('callLlm handles Groq 429 rate limits with cooldown and fallback without caching fallback commentary', async () => {
  config.aiProvider = 'groq';
  if (!config.groqApiKey) config.groqApiKey = 'test-placeholder';
  let fetchCalls = 0;
  let returnRateLimit = true;

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    if (returnRateLimit) {
      return new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
        status: 429,
        headers: { 'retry-after': '10' },
      });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: 'Dube launches Bumrah high over long-on for a monster six!' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const ball = sampleBall();

  // First call hits 429 -> returns template fallback and activates cooldown
  const line1 = await generateBallCommentary(ball);
  assert.equal(line1, templateCommentary(ball));
  assert.equal(fetchCalls, 1);
  assert.equal(getAiMetrics().llmRateLimits, 1);

  // Immediate follow-up calls short-circuit during cooldown without hammering Groq
  const rawDuringCooldown = await callLlm('sys', 'user');
  assert.equal(rawDuringCooldown, null);
  assert.equal(fetchCalls, 1);

  // Moderation & Ask still work cleanly via deterministic fallback during 429 cooldown
  const modClean = await moderateChatText('What a shot!');
  assert.deepEqual(modClean, { allowed: true, method: 'wordlist' });
  const modBad = await moderateChatText('You are an idiot!');
  assert.equal(modBad.allowed, false);
  assert.equal(modBad.method, 'wordlist');

  const fallbackQuery = await selectMatchQuery('What is the current score?');
  assert.equal(fallbackQuery, 'SCORE_SUMMARY');

  // Once cooldown clears and Groq recovers, the ball was NOT poisoned with cached template text
  resetAiStateForTest();
  returnRateLimit = false;
  const line2 = await generateBallCommentary(ball);
  assert.equal(line2, 'Dube launches Bumrah high over long-on for a monster six!');
  assert.equal(fetchCalls, 2);

  // Third call hits commentary cache without hitting fetch again
  const line3 = await generateBallCommentary(ball);
  assert.equal(line3, line2);
  assert.equal(fetchCalls, 2);
  assert.equal(getAiMetrics().commentaryCacheHits, 1);

  // Immediate uncached ball within pacing window falls back to template without hitting fetch
  const otherBall = sampleBall({ batsman: 'R. Jadeja', runs: 1, batRuns: 1 });
  const pacedLine = await generateBallCommentary(otherBall);
  assert.equal(pacedLine, templateCommentary(otherBall));
  assert.equal(fetchCalls, 2);
  assert.equal(getAiMetrics().commentaryPacedSkips, 1);
});

test('AI commentary, AI moderation, and Ask query selector honor LLM responses and recover from malformed outputs', async () => {
  setLlmOverrideForTest(async (system, user) => {
    if (system.includes('chat moderator')) {
      return user.includes('family suffers') ? 'UNSAFE' : 'SAFE';
    }
    if (system.includes('intent router')) {
      if (user.includes('hammered')) return '```json\n{"query":"TOP_BATSMAN"}\n```';
      return 'not valid json at all';
    }
    return 'Gaikwad threads it cleanly past cover for four!';
  });

  const modBlocked = await moderateChatText('I hope your family suffers tonight');
  assert.deepEqual(modBlocked, {
    allowed: false,
    reason: 'Message blocked by AI moderation',
    method: 'ai',
  });

  const modOk = await moderateChatText('Go Chennai Kings!');
  assert.deepEqual(modOk, { allowed: true, method: 'ai' });

  const qAi = await selectMatchQuery('Which player has hammered the most runs?');
  assert.equal(qAi, 'TOP_BATSMAN');

  const qMalformed = await selectMatchQuery('How many boundaries so far?');
  assert.equal(qMalformed, 'BOUNDARIES');

  const aiComm = await generateBallCommentary(sampleBall({ batsman: 'R. Gaikwad', batRuns: 4, runs: 4 }));
  assert.equal(aiComm, 'Gaikwad threads it cleanly past cover for four!');
});
