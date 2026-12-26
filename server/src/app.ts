import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler } from 'express';
import { authRouter } from './auth.ts';
import { askRouter } from './routes/ask.ts';
import { chatRouter } from './routes/chat.ts';
import { matchesRouter } from './routes/matches.ts';
import { predictionsRouter } from './routes/predictions.ts';

export const app = express();
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/auth', authRouter);
app.use('/api/matches', matchesRouter);
app.use('/api/matches', predictionsRouter);
app.use('/api/matches', chatRouter);
app.use('/api/matches', askRouter);

// Serve built Vite SPA from the single server when available
const webDistDir = fileURLToPath(new URL('../../web/dist', import.meta.url));
const indexHtml = join(webDistDir, 'index.html');
if (existsSync(indexHtml)) {
  app.use(express.static(webDistDir));
  app.get(/^(?!\/api|\/ws).*/, (_req, res) => {
    res.sendFile(indexHtml);
  });
}

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error' : 'Bad request' });
};
app.use(onError);
