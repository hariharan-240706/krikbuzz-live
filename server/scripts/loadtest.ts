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

async function main() {
  await initDb();
  const server = http.createServer(app);
  wsHub.attach(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  const wsUrl = `ws://localhost:${port}/ws?matchId=demo&since=0`;

  console.log(`Load test starting with ${CLIENT_COUNT} WebSocket clients on port ${port}...`);

  const clients: Array<{
    ws: WebSocket;
    seqs: number[];
    receivedAt: Map<number, number>;
  }> = [];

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
  await new Promise((r) => setTimeout(r, 400));

  const sentTimes = new Map<number, number>();
  const targetSeqs: number[] = [];

  for (let i = 0; i < LIVE_BALLS_TO_BROADCAST; i += 1) {
    const start = performance.now();
    const ball = await simulator.step('demo');
    sentTimes.set(ball.seq, start);
    targetSeqs.push(ball.seq);
    await new Promise((r) => setTimeout(r, 150));
  }

  // Wait up to 2s for all 50 clients to receive all targetSeqs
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
    clients: clients.length,
    liveBallsBroadcast: LIVE_BALLS_TO_BROADCAST,
    totalDeliveriesVerified: latencies.length,
    missingDeliveries,
    duplicateCount,
    outOfOrderCount,
    p95LatencyMs: Number(p95.toFixed(2)),
    maxLatencyMs: Number(max.toFixed(2)),
    wsPortUsed: port,
    adminConfigured: Boolean(config.adminEmail),
  });

  // Reconnect catchup check on 10 clients
  const cutoffSeq = targetSeqs[1];
  for (let i = 0; i < 10; i += 1) clients[i].ws.close();
  const reconnectedBalls = await Promise.all(
    Array.from({ length: 10 }, () =>
      new Promise<number[]>((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo&since=${cutoffSeq}`);
        const rx: number[] = [];
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw)) as WsServerMessage;
          if (msg.type === 'ball') rx.push(msg.seq);
        });
        ws.on('open', () => {
          setTimeout(() => {
            ws.close();
            resolve(rx);
          }, 300);
        });
        ws.on('error', reject);
      }),
    ),
  );
  const expectedTail = targetSeqs.slice(2);
  const reconnectOk = reconnectedBalls.every(
    (rx) => JSON.stringify(rx) === JSON.stringify(expectedTail),
  );
  console.log({ reconnectCatchupPassed: reconnectOk, expectedTail });

  for (const c of clients) c.ws.close();
  wsHub.close();
  server.close();
  await pool.end();

  if (missingDeliveries > 0 || duplicateCount > 0 || outOfOrderCount > 0 || max >= 1000 || !reconnectOk) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
