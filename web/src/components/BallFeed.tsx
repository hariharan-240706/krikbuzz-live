import type { BallEvent } from '../../../shared/types.ts';

interface BallFeedProps {
  balls: BallEvent[];
  currentCycle: number;
  currentInnings: number;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

function ballChip(ball: BallEvent): { text: string; tone: string } {
  if (ball.isWicket) return { text: 'W', tone: 'wicket' };
  if (ball.extraType === 'wide') return { text: 'WD', tone: 'extra' };
  if (ball.extraType === 'noball') return { text: 'NB', tone: 'extra' };
  if (ball.runs === 0) return { text: '•', tone: 'dot' };
  return { text: String(ball.runs), tone: 'gold' };
}

function bowlerInitials(name: string): string {
  const parts = name.replace(/\./g, ' ').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function BallFeed({
  balls,
  currentCycle,
  currentInnings,
  loading,
  error,
  onRetry,
}: BallFeedProps) {
  const cycleBalls = balls.filter((b) => b.cycle === currentCycle);
  const inningsBalls = cycleBalls.filter((b) => b.innings === currentInnings);

  // Build Runs per over data for the current innings
  const overMap = new Map<number, { over: number; runs: number; hasWicket: boolean; bowler: string }>();
  for (const b of inningsBalls) {
    const cur = overMap.get(b.over) ?? {
      over: b.over,
      runs: 0,
      hasWicket: false,
      bowler: b.bowler,
    };
    cur.runs += b.runs;
    if (b.isWicket) cur.hasWicket = true;
    overMap.set(b.over, cur);
  }
  const overBars = [...overMap.values()].sort((a, b) => a.over - b.over);
  const maxOverRuns = Math.max(12, ...overBars.map((o) => o.runs));

  // Latest 4 balls for Ball by ball card
  const latestFour = cycleBalls
    .slice()
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 4);

  return (
    <div className="feed-stack">
      <section className="card panel-card" aria-label="Runs per over">
        <div className="panel-head">
          <h2>Runs per over</h2>
          <span className="muted">Innings {currentInnings}</span>
        </div>

        {loading ? (
          <div className="bars-skeleton" aria-busy="true">
            <div className="skeleton-line wide" />
            <div className="skeleton-line mid" />
          </div>
        ) : overBars.length === 0 ? (
          <p className="empty-copy">No overs yet</p>
        ) : (
          <div className="over-chart" role="list" aria-label="Runs scored each over">
            {overBars.map((o) => {
              const heightPct = Math.max(12, Math.round((o.runs / maxOverRuns) * 100));
              return (
                <div
                  key={o.over}
                  className="over-bar-col"
                  role="listitem"
                  aria-label={`Over ${o.over}: ${o.runs} runs${o.hasWicket ? ', wicket' : ''}, bowler ${o.bowler}`}
                >
                  <span className="over-bar-val num">{o.runs}</span>
                  <div className="over-bar-track">
                    <div
                      className={`over-bar-fill ${o.hasWicket ? 'bar-wicket' : 'bar-amber'}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="over-bar-lbl num">Ov {o.over}</span>
                  <span className="over-bar-bowler">{bowlerInitials(o.bowler)}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card panel-card" aria-label="Ball by ball commentary">
        <div className="panel-head">
          <h2>Ball by ball</h2>
          <span className="muted">Latest 4 balls</span>
        </div>

        {loading ? (
          <div className="feed-skeletons" aria-busy="true">
            <div className="skeleton-line wide" />
            <div className="skeleton-line wide" />
            <div className="skeleton-line mid" />
          </div>
        ) : error ? (
          <div className="state-box">
            <p className="alert-error" role="alert">{error}</p>
            <button type="button" className="btn btn-sm btn-secondary" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : latestFour.length === 0 ? (
          <p className="empty-copy">No deliveries recorded yet.</p>
        ) : (
          <ol className="ball-list" aria-live="polite">
            {latestFour.map((ball, idx) => {
              const chip = ballChip(ball);
              return (
                <li key={ball.seq} className={`ball-row ${idx === 0 ? 'ball-row-latest' : ''}`}>
                  <span className="ball-over-col num">
                    {ball.over - 1}.{ball.ballInOver}
                  </span>
                  <span
                    className={`ball-mini-chip chip-${chip.tone} num`}
                    aria-label={`${chip.text} runs`}
                  >
                    {chip.text}
                  </span>
                  <p className="ball-comm">{ball.commentary}</p>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
