import { useState } from 'react';
import type { Bucket, PredictTarget, PredictionRecord } from '../../../shared/types.ts';
import { BUCKETS } from '../../../shared/scorecard.ts';
import { ApiError } from '../api/client.ts';

interface PredictionsPanelProps {
  nextTarget: PredictTarget | null;
  currentCycle: number;
  isSignedIn: boolean;
  myPredictions: PredictionRecord[];
  loading: boolean;
  error: string | null;
  onSubmit: (innings: number, over: number, bucket: Bucket) => Promise<void>;
}

const BUCKET_LABELS: Record<Bucket, string> = {
  '0-5': '0–5 runs',
  '6-10': '6–10 runs',
  '11+': '11+ runs',
};

export function PredictionsPanel({
  nextTarget,
  currentCycle,
  isSignedIn,
  myPredictions,
  loading,
  error,
  onSubmit,
}: PredictionsPanelProps) {
  const [selected, setSelected] = useState<Bucket>('6-10');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const alreadyPredictedForTarget =
    nextTarget !== null &&
    myPredictions.some(
      (p) =>
        p.cycle === currentCycle &&
        p.innings === nextTarget.innings &&
        p.over === nextTarget.over,
    );

  const handlePredict = async (bucket: Bucket) => {
    if (!nextTarget) return;
    setSelected(bucket);
    setFeedback(null);
    setBusy(true);
    try {
      await onSubmit(nextTarget.innings, nextTarget.over, bucket);
      setFeedback({
        kind: 'ok',
        text: `Locked "${bucket}" for Innings ${nextTarget.innings}, Over ${nextTarget.over}!`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to submit prediction',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card panel-card" aria-label="Over predictions">
      <div className="panel-head">
        <h2>Over Predictor</h2>
        <span className="muted">10 pts exact · 3 pts adjacent</span>
      </div>

      {loading ? (
        <div className="state-box" aria-busy="true">
          <p className="muted">Loading predictions…</p>
        </div>
      ) : error ? (
        <p className="alert-error" role="alert">{error}</p>
      ) : (
        <>
          <div className="predict-target-box">
            {nextTarget ? (
              <>
                <span className="predict-label">
                  Next Open Over: <strong>Innings {nextTarget.innings}, Over {nextTarget.over}</strong>
                </span>
                <span className="predict-hint">Locks automatically as soon as the over begins</span>
              </>
            ) : (
              <span className="predict-label">
                Final over in progress — next cycle opens on next ball
              </span>
            )}
          </div>

          {!isSignedIn ? (
            <p className="muted">Log in or sign up above to predict runs in the next over.</p>
          ) : (
            <div
              className="bucket-grid"
              role="group"
              aria-label={
                nextTarget
                  ? `Predict runs for Innings ${nextTarget.innings} Over ${nextTarget.over}`
                  : 'Over prediction options'
              }
            >
              {BUCKETS.map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  disabled={!nextTarget || alreadyPredictedForTarget || busy}
                  className={`bucket-btn ${selected === bucket ? 'selected' : ''}`}
                  onClick={() => void handlePredict(bucket)}
                >
                  <span className="bucket-title">{bucket}</span>
                  <span className="bucket-sub">{BUCKET_LABELS[bucket]}</span>
                </button>
              ))}
            </div>
          )}

          {alreadyPredictedForTarget && (
            <p className="alert-ok" role="status">
              Prediction locked for Innings {nextTarget?.innings}, Over {nextTarget?.over}.
            </p>
          )}

          {feedback && (
            <p
              className={feedback.kind === 'ok' ? 'alert-ok' : 'alert-error'}
              role={feedback.kind === 'err' ? 'alert' : 'status'}
            >
              {feedback.text}
            </p>
          )}

          <div className="my-preds">
            <h3>Your Picks (Cycle {currentCycle})</h3>
            {myPredictions.length === 0 ? (
              <p className="muted">No predictions submitted yet in this cycle.</p>
            ) : (
              <ul className="pred-history">
                {myPredictions.map((p) => (
                  <li key={p.id} className="pred-row">
                    <span>
                      Inn {p.innings} · Ov {p.over}: <strong>{p.bucket}</strong>
                    </span>
                    <span
                      className={`pts-pill ${
                        p.points === 10
                          ? 'pts-exact'
                          : p.points === 3
                            ? 'pts-adj'
                            : p.points === 0
                              ? 'pts-zero'
                              : 'pts-pending'
                      }`}
                    >
                      {p.points === null ? 'Pending' : `+${p.points} pts`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
