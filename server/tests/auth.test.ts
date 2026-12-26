import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { app } from '../src/app.ts';
import { config } from '../src/config.ts';
import { initDb, pool } from '../src/db/index.ts';

let base = '';
let server: ReturnType<typeof app.listen>;
const email = `fan${Date.now()}@test.local`;

before(async () => {
  await initDb();
  server = app.listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  server?.close();
  await pool.query('DELETE FROM users WHERE email = $1', [email]);
  await pool.end();
});

const post = (path: string, body: object, token?: string) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });

test('health', async () => {
  assert.deepEqual(await (await fetch(`${base}/health`)).json(), { status: 'ok' });
});

test('signup is always a fan, duplicates rejected', async () => {
  const body = { email, password: 'password123', name: 'Fan', role: 'admin' };
  const res = await post('/auth/signup', body);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).user.role, 'fan');
  assert.equal((await post('/auth/signup', body)).status, 409);
});

test('simulate: 401 without token, 403 for fan, allowed for admin', async () => {
  const path = '/matches/demo/simulate';
  assert.equal((await post(path, {})).status, 401);
  const fan = await (await post('/auth/login', { email, password: 'password123' })).json();
  assert.equal((await post(path, {}, fan.token)).status, 403);
  const admin = await (await post('/auth/login', { email: config.adminEmail, password: config.adminPassword })).json();
  const adminRes = await post(path, {}, admin.token);
  assert.equal(adminRes.status, 200);
  const data = await adminRes.json();
  assert.equal(data.ball.type, 'ball');
  assert.equal(typeof data.ball.seq, 'number');
});
