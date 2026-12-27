import type { BallEvent, Scorecard } from '../../../shared/types.ts';
import { formatOvers } from '../../../shared/scorecard.ts';

interface ScoreboardProps {
  scorecard: Scorecard | null;
  cycleBalls: BallEvent[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

function teamInitials(team: string): string {
  const words = team.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return team.slice(0, 2).toUpperCase();
}

function ballChip(ball: BallEvent): { text: string; tone: string; label: string } {
  if (ball.isWicket) return { text: 'W', tone: 'wicket', label: 'Wicket' };
  if (ball.extraType === 'wide') return { text: 'WD', tone: 'extra', label: 'Wide' };
  if (ball.extraType === 'noball') return { text: 'NB', tone: 'extra', label: 'No ball' };
  if (ball.runs === 0) return { text: '•', tone: 'dot', label: 'Dot ball' };
  return { text: String(ball.runs), tone: 'gold', label: `${ball.runs} runs` };
}

export function Scoreboard({ scorecard, cycleBalls, loading, error, onRetry }: ScoreboardProps) {
  if (loading) {
    return (
      <section className="card scoreboard-card" aria-label="Live scorecard" aria-busy="true">
        <div className="skeleton-line wide" />
        <div className="skeleton-line mid" />
        <div className="skeleton-line wide" />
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
  const last = scorecard.lastBall;

  // Batter & bowler stats for the current cycle
  const batterBalls = cycleBalls.filter(
    (b) => b.innings === active.innings && b.batsman === last.batsman,
  );
  const batterRuns = batterBalls.reduce((s, b) => s + b.batRuns, 0);
  const batterFaced = batterBalls.filter((b) => b.extraType !== 'wide').length;

  const bowlerBalls = cycleBalls.filter(
    (b) => b.innings === active.innings && b.bowler === last.bowler,
  );
  const bowlerWickets = bowlerBalls.filter((b) => b.isWicket && b.wicketKind !== 'run out').length;
  const bowlerRuns = bowlerBalls.reduce(
    (s, b) => (b.extraType !== 'bye' && b.extraType !== 'legbye' ? s + b.runs : s),
    0,
  );
  const bowlerLegal = bowlerBalls.filter((b) => b.legalBall).length;

  // Target chase calculations (only shown in innings 2 when target exists)
  const maxLegalBalls = scorecard.oversPerInnings * 6;
  const runsNeeded =
    scorecard.target !== null ? Math.max(0, scorecard.target - active.runs) : 0;
  const ballsRemaining = Math.max(0, maxLegalBalls - active.legalBalls);

  const currentOverBalls = cycleBalls
    .filter((b) => b.innings === last.innings && b.over === last.over)
    .sort((a, b) => a.seq - b.seq);

  return (
    <div className="scoreboard-wrap">
      <div className="gold-glow" aria-hidden="true" />
      <section className="card scoreboard-card" aria-label="Live scorecard">
        <div className="score-top-row">
          <div className="team-identity">
            <span className="team-avatar" aria-hidden="true">
              {teamInitials(active.battingTeam)}
            </span>
            <span className="team-name">{active.battingTeam}</span>
          </div>

          <div className="score-badges">
            <span className="crr-pill num">CRR {active.runRate.toFixed(2)}</span>
            {scorecard.target === null && (
              <span className="innings-pill">Innings {active.innings}/2</span>
            )}
          </div>
        </div>

        <div className="score-hero" aria-live="polite">
          <span key={`${active.runs}-${active.wickets}-${last.seq}`} className="score-num num">
            {active.runs}/{active.wickets}
          </span>
          <span className="overs-inline num">({active.overs} ov)</span>
        </div>

        <div className="players-stat-row">
          <div className="player-stat-item">
            <span className="player-role">BAT</span>
            <span className="player-name">{last.batsman}</span>
            <span className="player-fig num">
              {batterRuns}({batterFaced})
            </span>
          </div>
          <div className="player-stat-item">
            <span className="player-role">BOWL</span>
            <span className="player-name">{last.bowler}</span>
            <span className="player-fig num">
              {bowlerWickets}/{bowlerRuns} ({formatOvers(bowlerLegal)})
            </span>
          </div>
        </div>

        {scorecard.target !== null && (
          <div className="chase-banner" role="status" aria-live="polite">
            {scorecard.resultText ? (
              <span>{scorecard.resultText}</span>
            ) : (
              <span>
                NEED <strong>{runsNeeded} RUNS</strong> from {ballsRemaining} ball
                {ballsRemaining === 1 ? '' : 's'}
              </span>
            )}
          </div>
        )}

        <div className="over-chips-row" aria-label={`Over ${last.over} deliveries`}>
          <span className="over-chips-label">Ov {last.over}</span>
          <div className="chips-strip">
            {currentOverBalls.map((b) => {
              const chip = ballChip(b);
              return (
                <span
                  key={b.seq}
                  className={`ball-mini-chip chip-${chip.tone} num`}
                  aria-label={chip.label}
                >
                  {chip.text}
                </span>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
