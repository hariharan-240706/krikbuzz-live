import type { BallEvent, WsServerMessage } from '../../../shared/types.ts';

export function mergeReplayAndLive(
  missedBalls: readonly BallEvent[],
  bufferedEvents: readonly WsServerMessage[],
  initialSince = 0,
): { messages: WsServerMessage[]; lastSentSeq: number } {
  let lastSentSeq = initialSince;
  const messages: WsServerMessage[] = [];

  const sortedMissed = missedBalls.slice().sort((a, b) => a.seq - b.seq);
  for (const ball of sortedMissed) {
    if (ball.seq > lastSentSeq) {
      messages.push(ball);
      lastSentSeq = ball.seq;
    }
  }

  for (const ev of bufferedEvents) {
    if (ev.type === 'ball') {
      if (ev.seq > lastSentSeq) {
        messages.push(ev);
        lastSentSeq = ev.seq;
      }
    } else {
      messages.push(ev);
    }
  }

  return { messages, lastSentSeq };
}
