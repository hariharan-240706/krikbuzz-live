import type { BallEvent } from '../../../shared/types.ts';

interface BallFeedProps {
  balls: BallEvent[];
  currentCycle: number;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

function ballBadge(ball: BallEvent): { text: string; tone: string } {
  if (ball.isWicket) return { text: 'W', tone: 'wicket' };
  if (ball.extraType === 'wide') return { text: 'WD', tone: 'extra' };
  if (ball.extraType === 'noball') return { text: 'NB', tone: 'extra' };
  if (ball.batRuns === 6) return { text: '6', tone: 'six' };
  if (ball.batRuns === 4) return { text: '4', tone: 'four' };
  if (ball.runs === 0) return { text: '•', tone: 'dot' };
  return { text: String(ball.runs), tone: 'run' };
}

export function BallFeed({ balls, currentCycle, loading, error, onRetry }: BallFeedProps) {
  const cycleBalls = balls
    .filter((b) => b.cycle === currentCycle)
    .slice()
    .sort((a, b) => b.seq - a.seq);

  return (
    <section className="card panel-card" aria-label="Ball-by-ball commentary">
      <div className="panel-head">
        <h2>Live Ball Feed</h2>
        <span className="muted">{cycleBalls.length} deliveries (Cycle {currentCycle})</span>
      </div>

      {loading ? (
        <div className="state-box" aria-busy="true">
          <p className="muted">Loading ball feed…</p>
        </div>
      ) : error ? (
        <div className="state-box">
          <p className="alert-error" role="alert">{error}</p>
          <button type="button" className="btn btn-sm btn-secondary" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : cycleBalls.length === 0 ? (
        <div className="state-box">
          <p className="muted">No deliveries recorded yet. Feed will update live every 2.5s.</p>
        </div>
      ) : (
        <ol className="ball-list" aria-live="polite">
          {cycleBalls.map((ball) => {
            const badge = ballBadge(ball);
            return (
              <li key={ball.seq} className="ball-item">
                <div className="ball-left">
                  <span className={`ball-chip tone-${badge.tone}`} aria-label={`Outcome ${badge.text}`}>
                    {badge.text}
                  </span>
                  <span className="ball-over">
                    {ball.over - 1}.{ball.ballInOver}
                  </span>
                </div>
                <div className="ball-body">
                  <div className="ball-players">
                    <strong>{ball.bowler}</strong> to <strong>{ball.batsman}</strong>
                    <span className="ball-seq">#{ball.seq}</span>
                  </div>
                  <p className="ball-comm">{ball.commentary}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
