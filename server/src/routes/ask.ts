import { Router } from 'express';
import { DEFAULT_OVERS_PER_INNINGS } from '../../../shared/scorecard.ts';
import { getLatestCycleBalls, getMatch } from '../db/matchesRepo.ts';
import { executeMatchQuery, resolveMatchQuery } from '../services/askEngine.ts';

export const askRouter = Router();

askRouter.post('/:id/ask', async (req, res) => {
  const matchId = String(req.params.id);
  const match = await getMatch(matchId);
  if (!match) {
    res.status(404).json({ error: 'Match not found' });
    return;
  }

  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 300) {
    res.status(400).json({ error: 'question is required (1-300 characters)' });
    return;
  }

  const { query, player } = await resolveMatchQuery(question, match);
  const balls = await getLatestCycleBalls(match.id);
  const result = executeMatchQuery(query, balls, match, DEFAULT_OVERS_PER_INNINGS, player);
  res.json({ answer: result.answer });
});
