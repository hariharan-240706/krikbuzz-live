import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client.ts';

interface AskMatchProps {
  onAsk: (question: string) => Promise<{ answer: string; supported?: boolean; query?: string }>;
}

const SAMPLE_QUESTIONS = [
  'What is the current score?',
  'Who is the top batsman?',
  'Who is the top bowler?',
  'What is the run rate?',
  'How many boundaries?',
  'What happened in the last wicket?',
];

export function AskMatch({ onAsk }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    question: string;
    answer: string;
    supported?: boolean;
  } | null>(null);

  const runAsk = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setQuestion(trimmed);
    setLoading(true);
    setError(null);
    try {
      const res = await onAsk(trimmed);
      setResult({ question: trimmed, answer: res.answer, supported: res.supported });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to query match');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runAsk(question);
  };

  return (
    <section className="card panel-card" aria-label="Ask the match">
      <div className="panel-head">
        <h2>Ask the Match</h2>
        <span className="muted">Code-verified stats</span>
      </div>

      <div className="chip-row" aria-label="Suggested match questions">
        {SAMPLE_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            className="chip-btn"
            disabled={loading}
            onClick={() => void runAsk(q)}
          >
            {q}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="ask-form">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, run rate, top batsman, boundaries…"
          disabled={loading}
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !question.trim()}>
          {loading ? 'Checking…' : 'Ask'}
        </button>
      </form>

      {error && (
        <p className="alert-error" role="alert">
          {error}
        </p>
      )}

      {result ? (
        <div
          className={`ask-answer ${result.supported === false ? 'ask-refused' : ''}`}
          role="status"
          aria-live="polite"
        >
          <div className="ask-q">Q: {result.question}</div>
          <p className="ask-a">{result.answer}</p>
        </div>
      ) : (
        <p className="muted">Ask any live match stat question; off-topic queries are refused.</p>
      )}
    </section>
  );
}
