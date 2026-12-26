import { Router } from 'express';
import { requireRole } from '../auth.ts';
import { getBallsSince, getMatch, listMatches } from '../db/matchesRepo.ts';
import { simulator } from '../services/simulator.ts';

export const matchesRouter = Router();

matchesRouter.get('/', async (_req, res) => {
  const matches = await listMatches();
  res.json({ matches });
});

matchesRouter.get('/:id/balls', async (req, res) => {
  const match = await getMatch(req.params.id);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }
  const sinceRaw = req.query.since;
  const parsedSince = sinceRaw !== undefined ? Number(sinceRaw) : 0;
  if (sinceRaw !== undefined && (!Number.isFinite(parsedSince) || parsedSince < 0)) {
    res.status(400).json({ error: 'since must be a non-negative integer' });
    return;
  }
  const since = Math.floor(parsedSince);
  const balls = await getBallsSince(match.id, since);
  res.json({ balls });
});

matchesRouter.post('/:id/simulate', requireRole('admin'), async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }

  const action = typeof req.body?.action === 'string' ? req.body.action : 'step';
  if (action === 'start') {
    const intervalMs = Number(req.body?.intervalMs ?? 2500);
    simulator.start(matchId, Number.isFinite(intervalMs) && intervalMs >= 200 ? intervalMs : 2500);
    res.json({ running: true, matchId });
    return;
  }
  if (action === 'stop') {
    simulator.stop(matchId);
    res.json({ running: false, matchId });
    return;
  }

  const ball = await simulator.step(matchId);
  res.json({ ball, running: simulator.isRunning(matchId) });
});
