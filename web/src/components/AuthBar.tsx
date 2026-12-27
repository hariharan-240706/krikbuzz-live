import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MatchSummary, Scorecard } from '../../../shared/types.ts';
import { api, ApiError, type AuthSession, type WsStatus } from '../api/client.ts';

interface AuthBarProps {
  session: AuthSession | null;
  onSessionChange: (next: AuthSession | null) => void;
  wsStatus: WsStatus;
  matches: MatchSummary[];
  activeMatchId: string;
  onMatchChange: (id: string) => void;
  onSimAction: (action: 'step' | 'start' | 'stop') => Promise<void>;
  simBusy: boolean;
  scorecard: Scorecard | null;
}

export function AuthBar({
  session,
  onSessionChange,
  wsStatus,
  matches,
  activeMatchId,
  onMatchChange,
  onSimAction,
  simBusy,
  scorecard,
}: AuthBarProps) {
  const [modalMode, setModalMode] = useState<'login' | 'signup' | null>(null);
  const [showScorecardDrawer, setShowScorecardDrawer] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const modalCardRef = useRef<HTMLDivElement | null>(null);

  const openModal = (mode: 'login' | 'signup', trigger?: HTMLButtonElement | null) => {
    if (trigger) openerRef.current = trigger;
    setError(null);
    setModalMode(mode);
  };

  const closeModal = () => {
    setModalMode(null);
    window.requestAnimationFrame(() => openerRef.current?.focus());
  };

  useEffect(() => {
    if (!modalMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalMode]);

  const handleModalKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !modalCardRef.current) return;
    const focusables = modalCardRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const next =
        modalMode === 'signup'
          ? await api.signup(email, password, name)
          : await api.login(email, password);
      onSessionChange(next);
      setModalMode(null);
      setPassword('');
      window.requestAnimationFrame(() => openerRef.current?.focus());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel =
    wsStatus === 'connected' ? 'LIVE' : wsStatus === 'connecting' ? 'SYNC' : 'RETRY';

  const activeTitle =
    matches.find((m) => m.id === activeMatchId)?.title ?? 'Chennai Kings vs Mumbai Stars';

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="header-top-line">
          <div className="brand-left">
            <span className="brand-kicker">Krikbuzz Live</span>
            <span className={`ws-pill ws-${wsStatus}`} role="status" aria-live="polite">
              <span className="ws-dot" aria-hidden="true" />
              {statusLabel}
            </span>
          </div>

          <div className="auth-actions">
            <button
              type="button"
              className={`btn btn-xs scorecard-pill ${showScorecardDrawer ? 'active' : ''}`}
              aria-expanded={showScorecardDrawer}
              onClick={() => setShowScorecardDrawer((v) => !v)}
            >
              Scorecard
            </button>

            {session ? (
              <div className="user-pill">
                <span className="user-name">{session.user.name}</span>
                <span className={`role-tag role-${session.user.role}`}>{session.user.role}</span>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => onSessionChange(null)}
                >
                  Sign out
                </button>
              </div>
            ) : (
              <div className="guest-btns">
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={(e) => openModal('login', e.currentTarget)}
                >
                  Log in
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-gold"
                  onClick={(e) => openModal('signup', e.currentTarget)}
                >
                  Sign up
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="header-match-line">
          {matches.length > 1 ? (
            <>
              <label className="sr-only" htmlFor="match-select">
                Select match
              </label>
              <select
                id="match-select"
                className="match-select"
                value={activeMatchId}
                onChange={(e) => onMatchChange(e.target.value)}
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <h1 className="match-title">{activeTitle}</h1>
          )}

          {session?.user.role === 'admin' && (
            <div className="admin-controls" role="group" aria-label="Simulator controls">
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={simBusy}
                onClick={() => void onSimAction('start')}
              >
                Start
              </button>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={simBusy}
                onClick={() => void onSimAction('stop')}
              >
                Pause
              </button>
              <button
                type="button"
                className="btn btn-xs btn-gold"
                disabled={simBusy}
                onClick={() => void onSimAction('step')}
              >
                +1 Ball
              </button>
            </div>
          )}
        </div>

        {showScorecardDrawer && (
          <div className="mini-scorecard-drawer" role="region" aria-label="Full match scorecard summary">
            {scorecard && scorecard.innings.length > 0 ? (
              scorecard.innings.map((inn) => (
                <div key={inn.innings} className="mini-inn-row">
                  <span className="mini-inn-team">
                    Inn {inn.innings} · {inn.battingTeam}
                  </span>
                  <span className="mini-inn-score num">
                    {inn.runs}/{inn.wickets} ({inn.overs} ov · RR {inn.runRate.toFixed(2)})
                  </span>
                </div>
              ))
            ) : (
              <p className="muted">No scorecard data yet.</p>
            )}
          </div>
        )}
      </div>

      {modalMode && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-dialog-title"
          onKeyDown={handleModalKeyDown}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className="modal-card" ref={modalCardRef}>
            <div className="modal-head">
              <h2 id="auth-dialog-title">
                {modalMode === 'signup' ? 'Create Fan Account' : 'Log in to Krikbuzz Live'}
              </h2>
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Close dialog"
                onClick={closeModal}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="auth-form">
              {modalMode === 'signup' && (
                <div className="field">
                  <label htmlFor="auth-name">Display name</label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. DhoniFan07"
                    autoFocus
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="fan@example.com"
                  autoFocus={modalMode === 'login'}
                />
              </div>
              <div className="field">
                <label htmlFor="auth-password">Password (8+ characters)</label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  maxLength={72}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>

              {error && (
                <p className="alert-error" role="alert">
                  {error}
                </p>
              )}

              <button type="submit" className="btn btn-gold btn-block" disabled={submitting}>
                {submitting
                  ? 'Please wait…'
                  : modalMode === 'signup'
                    ? 'Sign up as Fan'
                    : 'Log in'}
              </button>
            </form>

            <p className="modal-switch">
              {modalMode === 'signup' ? (
                <>
                  Already have an account?{' '}
                  <button type="button" className="link-btn" onClick={() => openModal('login')}>
                    Log in
                  </button>
                </>
              ) : (
                <>
                  New fan?{' '}
                  <button type="button" className="link-btn" onClick={() => openModal('signup')}>
                    Create an account
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
      )}
    </header>
  );
}
