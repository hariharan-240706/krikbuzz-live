import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import type { BallEvent, WsServerMessage } from '../../shared/types.ts';
import { app } from '../src/app.ts';
import { config } from '../src/config.ts';
import { initDb, pool } from '../src/db/index.ts';
import { resetChatRateLimits } from '../src/rateLimit.ts';
import { wsHub } from '../src/services/wsHub.ts';

const MATCH_ID = `contract_${Date.now()}`;
const FAN1_EMAIL = `fan1_${Date.now()}@test.local`;
const FAN2_EMAIL = `fan2_${Date.now()}@test.local`;

let server: http.Server;
let httpBase = '';
let wsBase = '';
let adminToken = '';
let fan1Token = '';
let fan2Token = '';

async function jsonReq(path: string, method = 'GET', body?: object, token?: string) {
  const res = await fetch(`${httpBase}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  return { status: res.status, data };
}

function openWs(path: string): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}${path}`);
    const messages: WsServerMessage[] = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(String(raw)) as WsServerMessage);
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

before(async () => {
  await initDb();
  await pool.query(
    `INSERT INTO matches (id, title, status, team_a, team_b)
     VALUES ($1, 'Contract Test Match', 'live', 'Chennai Kings', 'Mumbai Stars')`,
    [MATCH_ID],
  );

  server = http.createServer(app);
  wsHub.attach(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  httpBase = `http://localhost:${port}/api`;
  wsBase = `ws://localhost:${port}`;

  const adminLogin = await jsonReq('/auth/login', 'POST', {
    email: config.adminEmail,
    password: config.adminPassword,
  });
  adminToken = adminLogin.data.token;

  const s1 = await jsonReq('/auth/signup', 'POST', {
    email: FAN1_EMAIL,
    password: 'password123',
    name: 'Fan One',
  });
  fan1Token = s1.data.token;

  const s2 = await jsonReq('/auth/signup', 'POST', {
    email: FAN2_EMAIL,
    password: 'password123',
    name: 'Fan Two',
  });
  fan2Token = s2.data.token;
});

after(async () => {
  wsHub.close();
  server?.close();
  await pool.query('DELETE FROM matches WHERE id = $1', [MATCH_ID]);
  await pool.query('DELETE FROM users WHERE email IN ($1, $2)', [FAN1_EMAIL, FAN2_EMAIL]);
  await pool.end();
});

test('predictions, locking, scoring, leaderboard, WS replay/dedupe, chat limits, and ask contract', async () => {
  resetChatRateLimits();

  // 1. Predict over 1 before over 1 starts
  const pred1 = await jsonReq(
    `/matches/${MATCH_ID}/predictions`,
    'POST',
    { innings: 1, over: 1, bucket: '6-10' },
    fan1Token,
  );
  assert.equal(pred1.status, 201);

  // Duplicate prediction by same fan for same over is rejected (409)
  const dupPred = await jsonReq(
    `/matches/${MATCH_ID}/predictions`,
    'POST',
    { innings: 1, over: 1, bucket: '0-5' },
    fan1Token,
  );
  assert.equal(dupPred.status, 409);

  // 2. Emit 1st ball of over 1 -> over 1 is now locked!
  const sim1 = await jsonReq(`/matches/${MATCH_ID}/simulate`, 'POST', {}, adminToken);
  assert.equal(sim1.status, 200);
  const firstSeq = sim1.data.ball.seq as number;
  assert.equal(firstSeq, 1);

  const lockedPred = await jsonReq(
    `/matches/${MATCH_ID}/predictions`,
    'POST',
    { innings: 1, over: 1, bucket: '0-5' },
    fan2Token,
  );
  assert.equal(lockedPred.status, 409);

  // Fan 2 predicts over 2 cleanly while over 1 is active
  const pred2 = await jsonReq(
    `/matches/${MATCH_ID}/predictions`,
    'POST',
    { innings: 1, over: 2, bucket: '6-10' },
    fan2Token,
  );
  assert.equal(pred2.status, 201);

  // 3. Emit balls until over 1 finishes (6 legal balls), checking monotonic seq
  let legalCount = sim1.data.ball.legalBall ? 1 : 0;
  let lastSeq = firstSeq;
  while (legalCount < 6) {
    const step = await jsonReq(`/matches/${MATCH_ID}/simulate`, 'POST', {}, adminToken);
    assert.equal(step.status, 200);
    assert.equal(step.data.ball.seq, lastSeq + 1);
    lastSeq = step.data.ball.seq;
    if (step.data.ball.legalBall) legalCount += 1;
  }

  // Leaderboard should now have Fan One scored (0, 3, or 10)
  const lb = await jsonReq(`/matches/${MATCH_ID}/leaderboard`);
  assert.equal(lb.status, 200);
  assert.equal(lb.data.leaderboard.length >= 1, true);

  // 4. REST balls?since=<seq> contract
  const since2 = await jsonReq(`/matches/${MATCH_ID}/balls?since=2`);
  assert.equal(since2.status, 200);
  const seqs = (since2.data.balls as BallEvent[]).map((b) => b.seq);
  assert.equal(seqs[0], 3);
  assert.equal(seqs[seqs.length - 1], lastSeq);

  // 5. WebSocket replay (?since=2) in order + live ball fan-out < 1s + zero duplicates
  const { ws, messages } = await openWs(`/ws?matchId=${MATCH_ID}&since=2`);
  await waitFor(() => messages.filter((m) => m.type === 'ball').length === lastSeq - 2);

  const startedAt = Date.now();
  const liveStep = await jsonReq(`/matches/${MATCH_ID}/simulate`, 'POST', {}, adminToken);
  const liveSeq = liveStep.data.ball.seq as number;
  await waitFor(() => messages.some((m) => m.type === 'ball' && m.seq === liveSeq));
  const latency = Date.now() - startedAt;
  assert.ok(latency < 1000, `Expected fan-out < 1000ms, got ${latency}ms`);

  const wsBallSeqs = messages
    .filter((m): m is BallEvent => m.type === 'ball')
    .map((b) => b.seq);
  const expectedSeqs = Array.from({ length: liveSeq - 2 }, (_, i) => i + 3);
  assert.deepEqual(wsBallSeqs, expectedSeqs);
  ws.close();

  // 6. Chat: moderation (422) and rate limit (5 per 10s -> 6th is 429)
  const badChat = await jsonReq(
    `/matches/${MATCH_ID}/chat`,
    'POST',
    { text: 'You are an idiot!' },
    fan2Token,
  );
  assert.equal(badChat.status, 422);

  const harassChat = await jsonReq(
    `/matches/${MATCH_ID}/chat`,
    'POST',
    { text: 'You are a pathetic loser, nobody wants you alive here.' },
    fan2Token,
  );
  assert.equal(harassChat.status, 422);

  for (let i = 1; i <= 5; i += 1) {
    const okChat = await jsonReq(
      `/matches/${MATCH_ID}/chat`,
      'POST',
      { text: i === 1 ? 'Great match!' : `Great shot #${i}` },
      fan1Token,
    );
    assert.equal(okChat.status, 201);
  }
  const rateLimited = await jsonReq(
    `/matches/${MATCH_ID}/chat`,
    'POST',
    { text: 'Message #6 too fast' },
    fan1Token,
  );
  assert.equal(rateLimited.status, 429);

  // 7. Ask the match: factual query + player query + refusal, strict { answer } contract
  const askScore = await jsonReq(`/matches/${MATCH_ID}/ask`, 'POST', {
    question: 'What is the current score?',
  });
  assert.equal(askScore.status, 200);
  assert.deepEqual(Object.keys(askScore.data), ['answer']);
  assert.match(askScore.data.answer, /Innings 1/);

  const askPlayer = await jsonReq(`/matches/${MATCH_ID}/ask`, 'POST', {
    question: 'How many runs did Dhoni score?',
  });
  assert.equal(askPlayer.status, 200);
  assert.deepEqual(Object.keys(askPlayer.data), ['answer']);
  assert.doesNotMatch(askPlayer.data.answer, /Innings 1 \(Chennai Kings\):/);

  const askRefuse = await jsonReq(`/matches/${MATCH_ID}/ask`, 'POST', {
    question: 'What is the weather in Tokyo tomorrow?',
  });
  assert.equal(askRefuse.status, 200);
  assert.deepEqual(Object.keys(askRefuse.data), ['answer']);
  assert.match(askRefuse.data.answer, /^I can only answer/);

  // 8. Simulator loops past innings 1 & innings 2 into cycle 2 with monotonic seq (never resets)
  let currentCycle = 1;
  let prevSeq = liveSeq;
  for (let i = 0; i < 90 && currentCycle === 1; i += 1) {
    const step = await jsonReq(`/matches/${MATCH_ID}/simulate`, 'POST', {}, adminToken);
    assert.equal(step.status, 200);
    assert.equal(step.data.ball.seq, prevSeq + 1);
    prevSeq = step.data.ball.seq;
    currentCycle = step.data.ball.cycle;
  }
  assert.equal(currentCycle, 2, 'Simulator should roll into cycle 2 without resetting seq');
});
