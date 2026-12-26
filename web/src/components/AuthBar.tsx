import { useState, type FormEvent } from 'react';
import type { MatchSummary } from '../../../shared/types.ts';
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
}: AuthBarProps) {
  const [modalMode, setModalMode] = useState<'login' | 'signup' | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openModal = (mode: 'login' | 'signup') => {
    setError(null);
    setModalMode(mode);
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
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel =
    wsStatus === 'connected' ? 'LIVE' : wsStatus === 'connecting' ? 'CONNECTING' : 'RECONNECTING';

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">KB</div>
          <div>
            <h1 className="brand-title">Krikbuzz Live</h1>
            <div className="brand-sub">
              <span
                className={`ws-pill ws-${wsStatus}`}
                role="status"
                aria-live="polite"
              >
                <span className="ws-dot" aria-hidden="true" />
                {statusLabel}
              </span>
              {matches.length > 0 && (
                <label className="sr-only" htmlFor="match-select">
                  Select match
                </label>
              )}
              {matches.length > 1 ? (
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
              ) : (
                <span className="match-label">{matches[0]?.title ?? 'Chennai Kings vs Mumbai Stars'}</span>
              )}
            </div>
          </div>
        </div>

        <div className="auth-actions">
          {session?.user.role === 'admin' && (
            <div className="admin-controls" role="group" aria-label="Simulator controls">
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                disabled={simBusy}
                onClick={() => void onSimAction('start')}
              >
                Start Sim
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                disabled={simBusy}
                onClick={() => void onSimAction('stop')}
              >
                Pause
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={simBusy}
                onClick={() => void onSimAction('step')}
              >
                +1 Ball
              </button>
            </div>
          )}

          {session ? (
            <div className="user-pill">
              <span className="user-name">{session.user.name}</span>
              <span className={`role-tag role-${session.user.role}`}>{session.user.role}</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onSessionChange(null)}
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="guest-btns">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => openModal('login')}>
                Log in
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openModal('signup')}>
                Sign up
              </button>
            </div>
          )}
        </div>
      </div>

      {modalMode && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-dialog-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setModalMode(null);
          }}
        >
          <div className="modal-card">
            <div className="modal-head">
              <h2 id="auth-dialog-title">
                {modalMode === 'signup' ? 'Create Fan Account' : 'Log in to Krikbuzz Live'}
              </h2>
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Close dialog"
                onClick={() => setModalMode(null)}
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

              <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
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
