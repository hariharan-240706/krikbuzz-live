import type { BallEvent } from '../../../shared/types.ts';
import { config } from '../config.ts';

type LlmOverride = ((system: string, user: string) => Promise<string | null>) | null;
let llmOverride: LlmOverride = null;

export function setLlmOverrideForTest(fn: LlmOverride): void {
  llmOverride = fn;
}

export async function callLlm(
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 4500,
): Promise<string | null> {
  if (llmOverride) {
    return llmOverride(systemPrompt, userPrompt);
  }
  if (config.aiProvider === 'none') return null;

  try {
    if (config.aiProvider === 'groq') {
      if (!config.groqApiKey) return null;
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.groqApiKey}`,
        },
        body: JSON.stringify({
          model: config.groqModel,
          temperature: 0.2,
          max_tokens: 140,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() || null;
    }

    if (config.aiProvider === 'gemini') {
      if (!config.geminiApiKey) return null;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.geminiModel,
      )}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 140 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }
  } catch {
    return null;
  }
  return null;
}

export function templateCommentary(ball: BallEvent): string {
  const label = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    const how = ball.wicketKind ?? 'out';
    return `${label} ${ball.bowler} to ${ball.batsman}: WICKET (${how})! Big breakthrough for ${ball.bowlingTeam}.`;
  }
  if (ball.extraType === 'wide') {
    return `${label} ${ball.bowler} drifts down leg, wide called (${ball.runs} run${ball.runs === 1 ? '' : 's'}).`;
  }
  if (ball.extraType === 'noball') {
    return `${label} ${ball.bowler} oversteps — NO BALL! ${ball.runs} added to ${ball.battingTeam}.`;
  }
  if (ball.batRuns === 6) {
    return `${label} ${ball.bowler} to ${ball.batsman}: SIX! Launched high into the stands!`;
  }
  if (ball.batRuns === 4) {
    return `${label} ${ball.bowler} to ${ball.batsman}: FOUR! Cracked cleanly to the boundary.`;
  }
  if (ball.runs === 0) {
    return `${label} ${ball.bowler} to ${ball.batsman}: Dot ball, tight line keeps the batter quiet.`;
  }
  return `${label} ${ball.bowler} to ${ball.batsman}: ${ball.runs} run${ball.runs === 1 ? '' : 's'} worked into the gap.`;
}

const commentaryCache = new Map<string, string>();
const MAX_CACHE_SIZE = 500;

export async function generateBallCommentary(ball: BallEvent): Promise<string> {
  const cacheKey = `${ball.batsman}|${ball.bowler}|${ball.runs}|${ball.batRuns}|${ball.extraType ?? ''}|${ball.isWicket}|${ball.wicketKind ?? ''}|${ball.over}.${ball.ballInOver}`;
  const cached = commentaryCache.get(cacheKey);
  if (cached) return cached;

  const fallback = templateCommentary(ball);
  const ballDataOnly = {
    over: ball.over,
    ballInOver: ball.ballInOver,
    batsman: ball.batsman,
    bowler: ball.bowler,
    battingTeam: ball.battingTeam,
    bowlingTeam: ball.bowlingTeam,
    runs: ball.runs,
    batRuns: ball.batRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketKind: ball.wicketKind,
  };

  const aiLine = await callLlm(
    'You are a live cricket commentator. Write exactly ONE concise, exciting commentary line (max 120 characters) using ONLY the provided ball JSON. Never invent match totals, series history, or facts not in the JSON.',
    JSON.stringify(ballDataOnly),
    3500,
  );

  const line = aiLine
    ? aiLine.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').slice(0, 160)
    : fallback;

  if (commentaryCache.size >= MAX_CACHE_SIZE) {
    const firstKey = commentaryCache.keys().next().value;
    if (firstKey !== undefined) commentaryCache.delete(firstKey);
  }
  commentaryCache.set(cacheKey, line);
  return line;
}
