import type { LeaderboardEntry } from '../../../shared/types.ts';

interface LeaderboardProps {
  entries: LeaderboardEntry[];
  currentUserId: number | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function Leaderboard({
  entries,
  currentUserId,
  loading,
  error,
  onRetry,
}: LeaderboardProps) {
  return (
    <section className="card panel-card" aria-label="Prediction leaderboard">
      <div className="panel-head">
        <h2>Leaderboard</h2>
        <span className="muted">Live rankings</span>
      </div>

      {loading ? (
        <div className="state-box" aria-busy="true">
          <p className="muted">Loading leaderboard…</p>
        </div>
      ) : error ? (
        <div className="state-box">
          <p className="alert-error" role="alert">{error}</p>
          <button type="button" className="btn btn-sm btn-secondary" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="state-box">
          <p className="muted">No scored predictions yet. Be the first on the board!</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="lb-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Fan</th>
                <th scope="col">Pts</th>
                <th scope="col">Exact</th>
                <th scope="col">Picks</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, idx) => (
                <tr
                  key={entry.userId}
                  className={entry.userId === currentUserId ? 'lb-me' : undefined}
                >
                  <td>{idx + 1}</td>
                  <td>{entry.name}</td>
                  <td>
                    <strong>{entry.points}</strong>
                  </td>
                  <td>{entry.exactHits}</td>
                  <td>{entry.predictionsCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
