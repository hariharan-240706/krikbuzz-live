import http from 'node:http';
import { app } from './app.ts';
import { config } from './config.ts';
import { initDb, pool } from './db/index.ts';
import { simulator } from './services/simulator.ts';
import { wsHub } from './services/wsHub.ts';

await initDb();

const server = http.createServer(app);
wsHub.attach(server);

if (!config.disableAutoSim) {
  simulator.start('demo', config.simIntervalMs);
}

server.listen(config.port, () => {
  console.log(`Krikbuzz Live listening on http://localhost:${config.port}`);
});

async function shutdown() {
  simulator.stopAll();
  wsHub.close();
  server.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
