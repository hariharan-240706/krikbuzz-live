import type { Scorecard } from '../../../shared/types.ts';

interface ScoreboardProps {
  scorecard: Scorecard | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function Scoreboard({ scorecard, loading, error, onRetry }: ScoreboardProps) {
  if (loading) {
    return (
      <section className="card scoreboard-card" aria-label="Live scorecard" aria-busy="true">
        <div className="skeleton-line wide" />
        <div className="skeleton-line mid" />
      </section>
    );
  }

  if (error) {
    return (
      <section className="card scoreboard-card state-box" aria-label="Live scorecard">
        <p className="alert-error" role="alert">{error}</p>
        <button type="button" className="btn btn-sm btn-secondary" onClick={onRetry}>
          Retry
        </button>
      </section>
    );
  }

  if (!scorecard || !scorecard.lastBall) {
    return (
      <section className="card scoreboard-card state-box" aria-label="Live scorecard">
        <p className="muted">Waiting for the first delivery of the match…</p>
      </section>
    );
  }

  const active =
    scorecard.innings.find((i) => i.innings === scorecard.currentInnings) ??
    scorecard.innings[0];
  const firstInnings = scorecard.innings[0];
  const last = scorecard.lastBall;

  return (
    <section className="card scoreboard-card" aria-label="Live scorecard">
      <div className="score-top-row">
        <div className="score-meta">
          <span className="badge badge-cycle">Cycle {scorecard.cycle}</span>
          <span className="badge badge-inn">
            Innings {active.innings}/{2}
          </span>
          <span className="muted">{active.battingTeam} batting</span>
        </div>
        {scorecard.target !== null && (
          <div className="target-pill">
            Target <strong>{scorecard.target}</strong>
          </div>
        )}
      </div>

      <div className="score-main" aria-live="polite">
        <div className="score-primary">
          <span className="team-big">{active.battingTeam}</span>
          <div className="runs-wickets">
            <span className="score-num">
              {active.runs}/{active.wickets}
            </span>
            <span className="overs-num">({active.overs} ov)</span>
          </div>
        </div>

        <div className="score-stats">
          <div className="stat-box">
            <span className="stat-label">CRR</span>
            <span className="stat-val">{active.runRate.toFixed(2)}</span>
          </div>
          {scorecard.requiredRunRate !== null && !scorecard.resultText && (
            <div className="stat-box">
              <span className="stat-label">RRR</span>
              <span className="stat-val">{scorecard.requiredRunRate.toFixed(2)}</span>
            </div>
          )}
          <div className="stat-box">
            <span className="stat-label">4s / 6s</span>
            <span className="stat-val">
              {active.fours}/{active.sixes}
            </span>
          </div>
          <div className="stat-box">
            <span className="stat-label">Extras</span>
            <span className="stat-val">{active.extras.total}</span>
          </div>
        </div>
      </div>

      <div className="score-footer">
        <div className="creases">
          <span>
            Batter: <strong>{last.batsman}</strong>
          </span>
          <span>
            Bowler: <strong>{last.bowler}</strong>
          </span>
        </div>
        {scorecard.currentInnings === 2 && firstInnings && (
          <span className="muted">
            {firstInnings.battingTeam}: {firstInnings.runs}/{firstInnings.wickets} ({firstInnings.overs})
          </span>
        )}
      </div>

      {scorecard.resultText && (
        <div className="result-banner" role="status" aria-live="polite">
          {scorecard.resultText} — Next match cycle begins automatically
        </div>
      )}
    </section>
  );
}
