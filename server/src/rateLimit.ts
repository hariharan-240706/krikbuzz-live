const WINDOW_MS = 10_000;
const MAX_MESSAGES = 5;

const userTimestamps = new Map<number, number[]>();

export function checkChatRateLimit(
  userId: number,
  now = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const recent = (userTimestamps.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_MESSAGES) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    userTimestamps.set(userId, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  userTimestamps.set(userId, recent);
  return { allowed: true };
}

export function resetChatRateLimits(): void {
  userTimestamps.clear();
}
