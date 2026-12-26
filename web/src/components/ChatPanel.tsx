import { useState, type FormEvent } from 'react';
import type { ChatMessage } from '../../../shared/types.ts';
import { ApiError } from '../api/client.ts';

interface ChatPanelProps {
  messages: ChatMessage[];
  isSignedIn: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSend: (text: string) => Promise<void>;
}

export function ChatPanel({
  messages,
  isSignedIn,
  loading,
  error,
  onRetry,
  onSend,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setSendError(null);
    setSending(true);
    try {
      await onSend(trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        setSendError(err.message);
      } else {
        setSendError('Could not send chat message');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card panel-card chat-card" aria-label="Fan chat">
      <div className="panel-head">
        <h2>Fan Chat</h2>
        <span className="muted">Max 5 msgs / 10s · Moderated</span>
      </div>

      {loading ? (
        <div className="state-box" aria-busy="true">
          <p className="muted">Loading fan chat…</p>
        </div>
      ) : error ? (
        <div className="state-box">
          <p className="alert-error" role="alert">{error}</p>
          <button type="button" className="btn btn-sm btn-secondary" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : (
        <div className="chat-log" role="log" aria-live="polite" aria-label="Chat messages">
          {messages.length === 0 ? (
            <p className="muted">No messages yet. Start the cheer!</p>
          ) : (
            messages.map((m) => (
              <div key={m.id} className="chat-msg">
                <span className="chat-author">{m.userName}</span>
                <span className="chat-text">{m.text}</span>
              </div>
            ))
          )}
        </div>
      )}

      {isSignedIn ? (
        <form onSubmit={handleSubmit} className="chat-form">
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            type="text"
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cheer for your team…"
            disabled={sending}
          />
          <button type="submit" className="btn btn-primary" disabled={sending || !text.trim()}>
            {sending ? 'Sending…' : 'Send'}
          </button>
        </form>
      ) : (
        <p className="muted chat-auth-note">Log in to join the live chat.</p>
      )}

      {sendError && (
        <p className="alert-error" role="alert">
          {sendError}
        </p>
      )}
    </section>
  );
}
