import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type {
  BallEvent,
  Bucket,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  PredictionRecord,
  WsServerMessage,
} from '../../shared/types.ts';
import { computeScorecard, DEFAULT_OVERS_PER_INNINGS } from '../../shared/scorecard.ts';
import {
  api,
  ApiError,
  createMatchSocket,
  loadSession,
  saveSession,
  type AuthSession,
  type WsStatus,
} from './api/client.ts';
import { AskMatch } from './components/AskMatch.tsx';
import { AuthBar } from './components/AuthBar.tsx';
import { BallFeed } from './components/BallFeed.tsx';
import { ChatPanel } from './components/ChatPanel.tsx';
import { Leaderboard } from './components/Leaderboard.tsx';
import { PredictionsPanel } from './components/PredictionsPanel.tsx';
import { Scoreboard } from './components/Scoreboard.tsx';

type TabId = 'feed' | 'predict' | 'leaderboard' | 'chat' | 'ask';
const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'feed', label: 'Ball Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'leaderboard', label: 'Ranks' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export function App() {
  const [session, setSession] = useState<AuthSession | null>(() => loadSession());
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [activeMatchId, setActiveMatchId] = useState<string>('demo');

  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [ballsLoading, setBallsLoading] = useState(true);
  const [ballsError, setBallsError] = useState<string | null>(null);

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lbLoading, setLbLoading] = useState(true);
  const [lbError, setLbError] = useState<string | null>(null);

  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [predsLoading, setPredsLoading] = useState(false);
  const [predsError, setPredsError] = useState<string | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(true);
  const [chatError, setChatError] = useState<string | null>(null);

  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [activeTab, setActiveTab] = useState<TabId>('feed');
  const [simBusy, setSimBusy] = useState(false);

  const lastSeqRef = useRef<number>(0);

  const handleSessionChange = useCallback((next: AuthSession | null) => {
    saveSession(next);
    setSession(next);
  }, []);

  const activeMatch = useMemo(
    () => matches.find((m) => m.id === activeMatchId),
    [matches, activeMatchId],
  );

  const scorecard = useMemo(() => {
    if (ballsLoading && balls.length === 0) return null;
    return computeScorecard(
      activeMatchId,
      balls,
      activeMatch?.teamA ?? 'Chennai Kings',
      activeMatch?.teamB ?? 'Mumbai Stars',
      DEFAULT_OVERS_PER_INNINGS,
    );
  }, [activeMatchId, balls, ballsLoading, activeMatch]);

  const loadInitialMatchData = useCallback(async (matchId: string) => {
    setBallsLoading(true);
    setBallsError(null);
    setLbLoading(true);
    setLbError(null);
    setChatLoading(true);
    setChatError(null);
    lastSeqRef.current = 0;

    try {
      const mRes = await api.getMatches();
      setMatches(mRes.matches);
    } catch {
      // non-fatal if matches fallback already known
    }

    const [ballsRes, lbRes, chatRes] = await Promise.allSettled([
      api.getBalls(matchId, 0),
      api.getLeaderboard(matchId),
      api.getChat(matchId),
    ]);

    if (ballsRes.status === 'fulfilled') {
      const list = ballsRes.value.balls;
      setBalls(list);
      const maxSeq = list.reduce((m, b) => Math.max(m, b.seq), 0);
      lastSeqRef.current = maxSeq;
    } else {
      setBallsError(
        ballsRes.reason instanceof ApiError
          ? ballsRes.reason.message
          : 'Failed to load match balls',
      );
    }
    setBallsLoading(false);

    if (lbRes.status === 'fulfilled') {
      setLeaderboard(lbRes.value.leaderboard);
    } else {
      setLbError(
        lbRes.reason instanceof ApiError
          ? lbRes.reason.message
          : 'Failed to load leaderboard',
      );
    }
    setLbLoading(false);

    if (chatRes.status === 'fulfilled') {
      setChatMessages(chatRes.value.messages);
    } else {
      setChatError(
        chatRes.reason instanceof ApiError
          ? chatRes.reason.message
          : 'Failed to load chat',
      );
    }
    setChatLoading(false);
  }, []);

  const refreshMyPredictions = useCallback(async (matchId: string, token: string | null) => {
    if (!token) {
      setMyPredictions([]);
      setPredsError(null);
      return;
    }
    setPredsLoading(true);
    setPredsError(null);
    try {
      const res = await api.getMyPredictions(matchId, token);
      setMyPredictions(res.predictions);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleSessionChange(null);
      } else {
        setPredsError(err instanceof ApiError ? err.message : 'Failed to load predictions');
      }
    } finally {
      setPredsLoading(false);
    }
  }, [handleSessionChange]);

  useEffect(() => {
    void loadInitialMatchData(activeMatchId);
  }, [activeMatchId, loadInitialMatchData]);

  useEffect(() => {
    void refreshMyPredictions(activeMatchId, session?.token ?? null);
  }, [activeMatchId, session?.token, refreshMyPredictions]);

  useEffect(() => {
    const disconnect = createMatchSocket(
      activeMatchId,
      () => lastSeqRef.current,
      setWsStatus,
      (msg: WsServerMessage) => {
        if (msg.type === 'ball') {
          if (msg.seq > lastSeqRef.current) {
            lastSeqRef.current = msg.seq;
          }
          setBalls((prev) => {
            if (prev.some((b) => b.seq === msg.seq)) return prev;
            const next = [...prev, msg];
            // Keep memory bounded while retaining latest cycles
            return next.length > 300 ? next.slice(next.length - 300) : next;
          });
          setBallsLoading(false);
          setBallsError(null);
        } else if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b)),
          );
        } else if (msg.type === 'chat') {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev.slice(-49), msg.message];
          });
        } else if (msg.type === 'leaderboard') {
          setLeaderboard(msg.leaderboard);
          if (session?.token) {
            void api
              .getMyPredictions(activeMatchId, session.token)
              .then((res) => setMyPredictions(res.predictions))
              .catch(() => undefined);
          }
        }
      },
    );
    return disconnect;
  }, [activeMatchId, session?.token]);

  const handlePredictSubmit = async (innings: number, over: number, bucket: Bucket) => {
    if (!session) throw new ApiError(401, 'Please log in to submit predictions');
    const res = await api.submitPrediction(activeMatchId, { innings, over, bucket }, session.token);
    setMyPredictions((prev) => [res.prediction, ...prev]);
  };

  const handleChatSend = async (text: string) => {
    if (!session) throw new ApiError(401, 'Please log in to send chat messages');
    const res = await api.postChat(activeMatchId, text, session.token);
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === res.message.id)) return prev;
      return [...prev.slice(-49), res.message];
    });
  };

  const handleSimAction = async (action: 'step' | 'start' | 'stop') => {
    if (!session) return;
    setSimBusy(true);
    try {
      await api.simulate(activeMatchId, action, session.token);
    } finally {
      setSimBusy(false);
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = TABS.findIndex((t) => t.id === activeTab);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveTab(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    }
  };

  const currentCycle = scorecard?.cycle ?? activeMatch?.cycle ?? 1;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to live match
      </a>

      <AuthBar
        session={session}
        onSessionChange={handleSessionChange}
        wsStatus={wsStatus}
        matches={matches}
        activeMatchId={activeMatchId}
        onMatchChange={setActiveMatchId}
        onSimAction={handleSimAction}
        simBusy={simBusy}
      />

      <main id="main-content" className="container">
        <Scoreboard
          scorecard={scorecard}
          loading={ballsLoading}
          error={ballsError}
          onRetry={() => void loadInitialMatchData(activeMatchId)}
        />

        <nav
          className="mobile-tabs"
          role="tablist"
          aria-label="Match sections"
          onKeyDown={handleTabKeyDown}
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={activeTab === t.id}
              aria-controls={`panel-${t.id}`}
              className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="dashboard-grid">
          <div
            id="panel-feed"
            role="tabpanel"
            aria-labelledby="tab-feed"
            className={`grid-col ${activeTab === 'feed' ? 'tab-visible' : 'tab-hidden-mobile'}`}
          >
            <BallFeed
              balls={balls}
              currentCycle={currentCycle}
              loading={ballsLoading}
              error={ballsError}
              onRetry={() => void loadInitialMatchData(activeMatchId)}
            />
          </div>

          <div className="grid-col side-stack">
            <div
              id="panel-predict"
              role="tabpanel"
              aria-labelledby="tab-predict"
              className={activeTab === 'predict' ? 'tab-visible' : 'tab-hidden-mobile'}
            >
              <PredictionsPanel
                nextTarget={scorecard?.nextPredictTarget ?? { innings: 1, over: 1 }}
                currentCycle={currentCycle}
                isSignedIn={Boolean(session)}
                myPredictions={myPredictions}
                loading={predsLoading}
                error={predsError}
                onSubmit={handlePredictSubmit}
              />
            </div>

            <div
              id="panel-leaderboard"
              role="tabpanel"
              aria-labelledby="tab-leaderboard"
              className={activeTab === 'leaderboard' ? 'tab-visible' : 'tab-hidden-mobile'}
            >
              <Leaderboard
                entries={leaderboard}
                currentUserId={session?.user.id ?? null}
                loading={lbLoading}
                error={lbError}
                onRetry={() => void loadInitialMatchData(activeMatchId)}
              />
            </div>
          </div>

          <div className="grid-col side-stack">
            <div
              id="panel-chat"
              role="tabpanel"
              aria-labelledby="tab-chat"
              className={activeTab === 'chat' ? 'tab-visible' : 'tab-hidden-mobile'}
            >
              <ChatPanel
                messages={chatMessages}
                isSignedIn={Boolean(session)}
                loading={chatLoading}
                error={chatError}
                onRetry={() => void loadInitialMatchData(activeMatchId)}
                onSend={handleChatSend}
              />
            </div>

            <div
              id="panel-ask"
              role="tabpanel"
              aria-labelledby="tab-ask"
              className={activeTab === 'ask' ? 'tab-visible' : 'tab-hidden-mobile'}
            >
              <AskMatch onAsk={(q) => api.askMatch(activeMatchId, q)} />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
