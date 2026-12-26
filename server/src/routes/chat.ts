import { Router } from 'express';
import { requireRole } from '../auth.ts';
import { pool } from '../db/index.ts';
import { getMatch, getRecentChat, insertChatMessage } from '../db/matchesRepo.ts';
import { checkChatRateLimit } from '../rateLimit.ts';
import { moderateChatText } from '../services/moderation.ts';
import { wsHub } from '../services/wsHub.ts';

export const chatRouter = Router();

chatRouter.get('/:id/chat', async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }
  const messages = await getRecentChat(match.id, 50);
  res.json({ messages });
});

chatRouter.post('/:id/chat', requireRole('fan', 'admin'), async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }

  const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!rawText || rawText.length > 300) {
    res.status(400).json({ error: 'Message text is required (1-300 characters)' });
    return;
  }

  const userId = Number(res.locals.userId);
  const limit = checkChatRateLimit(userId);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
    return;
  }

  const mod = await moderateChatText(rawText);
  if (!mod.allowed) {
    res.status(422).json({ error: mod.reason ?? 'Message blocked by moderation' });
    return;
  }

  const { rows } = await pool.query<{ name: string }>('SELECT name FROM users WHERE id = $1', [userId]);
  const userName = rows[0]?.name ?? 'Fan';

  const message = await insertChatMessage(match.id, userId, userName, rawText);
  wsHub.broadcast(match.id, { type: 'chat', matchId: match.id, message });
  res.status(201).json({ message });
});
