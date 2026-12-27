import type { BallEvent } from '../../../shared/types.ts';
import { config } from '../config.ts';

type LlmOverride = ((system: string, user: string) => Promise<string | null>) | null;
let llmOverride: LlmOverride = null;

let rateLimitedUntilMs = 0;
let lastCommentaryLlmAtMs = 0;
let activeCommentaryCalls = 0;
const MAX_CONCURRENT_COMMENTARY = 1;
const COMMENTARY_PACING_MS = 7_500;
const MIN_REMAINING_FOR_BACKGROUND = 10;
let remainingDailyRequests: number | null = null;

const metrics = {
  llmCalls: 0,
  llmSuccesses: 0,
  llmRateLimits: 0,
  llmErrors: 0,
  commentaryCacheHits: 0,
  commentaryPacedSkips: 0,
};

export function setLlmOverrideForTest(fn: LlmOverride): void {
  llmOverride = fn;
}

export function resetAiStateForTest(): void {
  rateLimitedUntilMs = 0;
  lastCommentaryLlmAtMs = 0;
  activeCommentaryCalls = 0;
  remainingDailyRequests = null;
  commentaryCache.clear();
  metrics.llmCalls = 0;
  metrics.llmSuccesses = 0;
  metrics.llmRateLimits = 0;
  metrics.llmErrors = 0;
  metrics.commentaryCacheHits = 0;
  metrics.commentaryPacedSkips = 0;
}

export function getAiMetrics() {
  return {
    provider: config.aiProvider,
    rateLimitedUntilMs,
    ...metrics,
  };
}

export function parseRetryAfterMs(headers: Headers): number {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(60_000, Math.max(5_000, Math.ceil(secs * 1000)));
    }
  }
  const resetReq = headers.get('x-ratelimit-reset-requests');
  if (resetReq) {
    const msMatch = resetReq.match(/^(\d+(?:\.\d+)?)ms$/i);
    if (msMatch) {
      return Math.min(60_000, Math.max(5_000, Math.ceil(Number(msMatch[1]))));
    }
    const secMatch = resetReq.match(/^(?:(\d+)m)?(\d+(?:\.\d+)?)s$/i);
    if (secMatch) {
      const mins = Number(secMatch[1] ?? 0);
      const secs = Number(secMatch[2] ?? 0);
      const totalMs = (mins * 60 + secs) * 1000;
      if (Number.isFinite(totalMs) && totalMs > 0) {
        return Math.min(60_000, Math.max(5_000, Math.ceil(totalMs)));
      }
    }
  }
  return 15_000;
}

export interface LlmCallResult {
  text: string | null;
  status: 'ok' | 'skipped' | 'error';
  reason: string;
}

function checkHttpResponseOk(res: Response, label: string): { ok: true } | { ok: false; reason: string } {
  const remHeader = res.headers.get('x-ratelimit-remaining-requests');
  if (remHeader !== null && Number.isFinite(Number(remHeader))) {
    remainingDailyRequests = Number(remHeader);
  }
  if (res.status === 429) {
    metrics.llmRateLimits += 1;
    rateLimitedUntilMs = Date.now() + parseRetryAfterMs(res.headers);
    return { ok: false, reason: 'llm_rate_limited' };
  }
  if (!res.ok) {
    metrics.llmErrors += 1;
    console.warn(`${label} API returned HTTP ${res.status}`);
    return { ok: false, reason: `llm_http_${res.status}` };
  }
  return { ok: true };
}

function cleanLlmText(raw: string | undefined): string | null {
  const text = (raw ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (text) metrics.llmSuccesses += 1;
  return text || null;
}

export async function callLlmDetailed(
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 4500,
): Promise<LlmCallResult> {
  if (llmOverride) {
    metrics.llmCalls += 1;
    try {
      const out = await llmOverride(systemPrompt, userPrompt);
      if (out) {
        metrics.llmSuccesses += 1;
        return { text: out, status: 'ok', reason: 'llm_ok' };
      }
      return { text: null, status: 'error', reason: 'llm_empty' };
    } catch {
      metrics.llmErrors += 1;
      return { text: null, status: 'error', reason: 'llm_error' };
    }
  }
  if (config.aiProvider === 'none') {
    return { text: null, status: 'skipped', reason: 'ai_provider_none' };
  }
  if (Date.now() < rateLimitedUntilMs) {
    return { text: null, status: 'skipped', reason: 'rate_limit_cooldown' };
  }

  metrics.llmCalls += 1;
  try {
    if (config.aiProvider === 'groq') {
      if (!config.groqApiKey) {
        return { text: null, status: 'skipped', reason: 'missing_groq_key' };
      }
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
      const check = checkHttpResponseOk(res, `Groq (${config.groqModel})`);
      if (!check.ok) return { text: null, status: 'error', reason: check.reason };
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = cleanLlmText(data.choices?.[0]?.message?.content);
      return text
        ? { text, status: 'ok', reason: 'llm_ok' }
        : { text: null, status: 'error', reason: 'llm_empty' };
    }

    if (config.aiProvider === 'gemini') {
      if (!config.geminiApiKey) {
        return { text: null, status: 'skipped', reason: 'missing_gemini_key' };
      }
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
      const check = checkHttpResponseOk(res, `Gemini (${config.geminiModel})`);
      if (!check.ok) return { text: null, status: 'error', reason: check.reason };
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = cleanLlmText(data.candidates?.[0]?.content?.parts?.[0]?.text);
      return text
        ? { text, status: 'ok', reason: 'llm_ok' }
        : { text: null, status: 'error', reason: 'llm_empty' };
    }
  } catch {
    metrics.llmErrors += 1;
    return { text: null, status: 'error', reason: 'llm_network_or_timeout' };
  }
  return { text: null, status: 'skipped', reason: 'unknown_provider' };
}

export async function callLlm(
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 4500,
): Promise<string | null> {
  const res = await callLlmDetailed(systemPrompt, userPrompt, timeoutMs);
  return res.text;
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
  const cacheKey = `${ball.batsman}|${ball.bowler}|${ball.runs}|${ball.batRuns}|${ball.extraType ?? ''}|${ball.isWicket}|${ball.wicketKind ?? ''}`;
  const cached = commentaryCache.get(cacheKey);
  if (cached) {
    metrics.commentaryCacheHits += 1;
    return cached;
  }

  const fallback = templateCommentary(ball);
  const now = Date.now();
  const bypassPacing = llmOverride !== null;
  if (
    activeCommentaryCalls >= MAX_CONCURRENT_COMMENTARY ||
    (!bypassPacing &&
      (now - lastCommentaryLlmAtMs < COMMENTARY_PACING_MS ||
        (remainingDailyRequests !== null && remainingDailyRequests <= MIN_REMAINING_FOR_BACKGROUND)))
  ) {
    metrics.commentaryPacedSkips += 1;
    return fallback;
  }
  if (!bypassPacing && config.aiProvider !== 'none' && now >= rateLimitedUntilMs) {
    lastCommentaryLlmAtMs = now;
  }

  const ballDataOnly = {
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

  activeCommentaryCalls += 1;
  let aiLine: string | null = null;
  try {
    aiLine = await callLlm(
      'You are a live cricket commentator. Write exactly ONE crisp, exciting commentary sentence (max 120 characters) using ONLY the provided ball JSON. Do not include over numbers, match totals, or any invented stats.',
      JSON.stringify(ballDataOnly),
      3500,
    );
  } finally {
    activeCommentaryCalls -= 1;
  }

  if (!aiLine) {
    // Never cache fallback text so subsequent balls still get AI commentary once rate limit/network recovers
    return fallback;
  }

  const line = aiLine.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').slice(0, 160);
  if (commentaryCache.size >= MAX_CACHE_SIZE) {
    const firstKey = commentaryCache.keys().next().value;
    if (firstKey !== undefined) commentaryCache.delete(firstKey);
  }
  commentaryCache.set(cacheKey, line);
  return line;
}
