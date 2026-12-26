import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { WsServerMessage } from '../../shared/types.ts';
import { app } from '../src/app.ts';
import { config } from '../src/config.ts';
import { initDb, pool } from '../src/db/index.ts';
import { simulator } from '../src/services/simulator.ts';
import { wsHub } from '../src/services/wsHub.ts';

const CLIENT_COUNT = 50;
const LIVE_BALLS_TO_BROADCAST = 5;

function isContiguousFrom(seqs: readonly number[], startSeq: number, minLength: number): boolean {
  if (seqs.length < minLength) return false;
  for (let i = 0; i < seqs.length; i += 1) {
    if (seqs[i] !== startSeq + i) return false;
  }
  return true;
}

async function runAgainstTarget(
  httpBase: string,
  wsBase: string,
  matchId: string,
  initialSince: number,
  stepBall: () => Promise<number>,
) {
  const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${initialSince}`;

  const clients: Array<{
    ws: WebSocket;
    seqs: number[];
    receivedAt: Map<number, number>;
  }> = [];

  try {
    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () =>
        new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(wsUrl);
          const state = { ws, seqs: [] as number[], receivedAt: new Map<number, number>() };
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw)) as WsServerMessage;
            if (msg.type === 'ball') {
              state.seqs.push(msg.seq);
              state.receivedAt.set(msg.seq, performance.now());
            }
          });
          ws.on('open', () => {
            clients.push(state);
            resolve();
          });
          ws.on('error', reject);
        }),
      ),
    );

    // Wait briefly for initial replay drain
    await new Promise((r) => setTimeout(r, 300));

    const sentTimes = new Map<number, number>();
    const targetSeqs: number[] = [];

    for (let i = 0; i < LIVE_BALLS_TO_BROADCAST; i += 1) {
      const start = performance.now();
      const seq = await stepBall();
      sentTimes.set(seq, start);
      targetSeqs.push(seq);
      await new Promise((r) => setTimeout(r, 150));
    }

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const allDone = clients.every((c) => targetSeqs.every((s) => c.receivedAt.has(s)));
      if (allDone) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const latencies: number[] = [];
    let duplicateCount = 0;
    let outOfOrderCount = 0;
    let missingDeliveries = 0;

    for (const c of clients) {
      const seen = new Set<number>();
      let prev = 0;
      for (const seq of c.seqs) {
        if (seen.has(seq)) duplicateCount += 1;
        seen.add(seq);
        if (seq <= prev) outOfOrderCount += 1;
        prev = seq;
      }
      for (const seq of targetSeqs) {
        const rx = c.receivedAt.get(seq);
        const tx = sentTimes.get(seq);
        if (rx === undefined || tx === undefined) {
          missingDeliveries += 1;
        } else {
          latencies.push(Math.max(0, rx - tx));
        }
      }
    }

    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
    const max = latencies[latencies.length - 1] ?? 0;

    console.log({
      httpBase,
      matchId,
      clients: clients.length,
      liveBallsBroadcast: LIVE_BALLS_TO_BROADCAST,
      totalDeliveriesVerified: latencies.length,
      missingDeliveries,
      duplicateCount,
      outOfOrderCount,
      p95LatencyMs: Number(p95.toFixed(2)),
      maxLatencyMs: Number(max.toFixed(2)),
    });

    // Reconnect catchup check on 10 clients: assert contiguous unique seqs from cutoffSeq + 1
    const cutoffSeq = targetSeqs[1];
    const minExpectedCount = targetSeqs[targetSeqs.length - 1] - cutoffSeq;
    for (let i = 0; i < 10; i += 1) clients[i].ws.close();

    const reconnectedBalls = await Promise.all(
      Array.from({ length: 10 }, () =>
        new Promise<number[]>((resolve, reject) => {
          const ws = new WebSocket(`${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${cutoffSeq}`);
          const rx: number[] = [];
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw)) as WsServerMessage;
            if (msg.type === 'ball') rx.push(msg.seq);
          });
          ws.on('open', () => {
            setTimeout(() => {
              ws.close();
              resolve(rx);
            }, 350);
          });
          ws.on('error', reject);
        }),
      ),
    );

    const reconnectOk = reconnectedBalls.every((rx) =>
      isContiguousFrom(rx, cutoffSeq + 1, minExpectedCount),
    );
    console.log({
      reconnectCatchupPassed: reconnectOk,
      since: cutoffSeq,
      sampleReceived: reconnectedBalls[0],
    });

    if (
      missingDeliveries > 0 ||
      duplicateCount > 0 ||
      outOfOrderCount > 0 ||
      max >= 1000 ||
      !reconnectOk
    ) {
      return false;
    }
    return true;
  } finally {
    for (const c of clients) c.ws.close();
  }
}

async function main() {
  const targetUrl = process.env.TARGET_URL?.replace(/\/$/, '');

  if (targetUrl) {
    const loginRes = await fetch(`${targetUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    if (!loginRes.ok) {
      throw new Error(`Admin login failed against ${targetUrl}: ${loginRes.status}`);
    }
    const { token } = (await loginRes.json()) as { token: string };
    const wsBase = targetUrl.replace(/^http/i, 'ws');
    console.log(`Load test starting with ${CLIENT_COUNT} WebSocket clients against ${targetUrl}...`);

    const ballsRes = await fetch(`${targetUrl}/api/matches/demo/balls?since=0`);
    const ballsData = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    const startSeq = ballsData.balls.reduce((m, b) => Math.max(m, b.seq), 0);

    const ok = await runAgainstTarget(targetUrl, wsBase, 'demo', startSeq, async () => {
      const res = await fetch(`${targetUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: '{}',
      });
      if (!res.ok) throw new Error(`Simulate failed: ${res.status}`);
      const data = (await res.json()) as { ball: { seq: number } };
      return data.ball.seq;
    });
    if (!ok) process.exit(1);
    return;
  }

  await initDb();
  const matchId = `loadtest_${Date.now()}`;
  await pool.query(
    `INSERT INTO matches (id, title, status, team_a, team_b)
     VALUES ($1, 'Load Test Match', 'live', 'Chennai Kings', 'Mumbai Stars')`,
    [matchId],
  );

  const server = http.createServer(app);
  wsHub.attach(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  const httpBase = `http://localhost:${port}`;
  const wsBase = `ws://localhost:${port}`;

  console.log(`Load test starting with ${CLIENT_COUNT} WebSocket clients on isolated match ${matchId} (port ${port})...`);

  try {
    const ok = await runAgainstTarget(httpBase, wsBase, matchId, 0, async () => {
      const ball = await simulator.step(matchId);
      return ball.seq;
    });
    if (!ok) process.exitCode = 1;
  } finally {
    wsHub.close();
    server.close();
    await pool.query('DELETE FROM matches WHERE id = $1', [matchId]);
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
