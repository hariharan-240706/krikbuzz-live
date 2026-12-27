import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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

interface TabDef {
  id: TabId;
  label: string;
  icon: ReactNode;
}

const TABS: TabDef[] = [
  {
    id: 'feed',
    label: 'Ball Feed',
    icon: (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 7.5c2 3 2 6 0 9M15.5 7.5c-2 3-2 6 0 9" />
      </svg>
    ),
  },
  {
    id: 'predict',
    label: 'Predict',
    icon: (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="12" cy="12" r="1" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'leaderboard',
    label: 'Ranks',
    icon: (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z" />
        <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
      </svg>
    ),
  },
  {
    id: 'chat',
    label: 'Chat',
    icon: (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z" />
      </svg>
    ),
  },
  {
    id: 'ask',
    label: 'Ask AI',
    icon: (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" />
      </svg>
    ),
  },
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

  const currentCycle = scorecard?.cycle ?? activeMatch?.cycle ?? 1;
  const currentInnings = scorecard?.currentInnings ?? activeMatch?.currentInnings ?? 1;

  const cycleBalls = useMemo(
    () => balls.filter((b) => b.cycle === currentCycle),
    [balls, currentCycle],
  );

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
      const maxSeq = list.reduce((m, b) => Math.max(m, b.seq), 0);
      lastSeqRef.current = maxSeq;
      setBalls(list.length > 300 ? list.slice(list.length - 300) : list);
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

  const refreshMyPredictions = useCallback(
    async (matchId: string, token: string | null) => {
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
    },
    [handleSessionChange],
  );

  useEffect(() => {
    void loadInitialMatchData(activeMatchId);
  }, [activeMatchId, loadInitialMatchData]);

  useEffect(() => {
    void refreshMyPredictions(activeMatchId, session?.token ?? null);
  }, [activeMatchId, session?.token, currentCycle, refreshMyPredictions]);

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
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIdx].id;
      setActiveTab(targetTab);
      document.getElementById(`tab-${targetTab}`)?.focus();
    }
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to live match
      </a>

      <div className="mobile-frame">
        <AuthBar
          session={session}
          onSessionChange={handleSessionChange}
          wsStatus={wsStatus}
          matches={matches}
          activeMatchId={activeMatchId}
          onMatchChange={setActiveMatchId}
          onSimAction={handleSimAction}
          simBusy={simBusy}
          scorecard={scorecard}
        />

        <main id="main-content" className="container">
          <Scoreboard
            scorecard={scorecard}
            cycleBalls={cycleBalls}
            loading={ballsLoading}
            error={ballsError}
            onRetry={() => void loadInitialMatchData(activeMatchId)}
          />

          <div
            id={`panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
            className="tab-panel"
          >
            {activeTab === 'feed' && (
              <BallFeed
                balls={balls}
                currentCycle={currentCycle}
                currentInnings={currentInnings}
                loading={ballsLoading}
                error={ballsError}
                onRetry={() => void loadInitialMatchData(activeMatchId)}
              />
            )}

            {activeTab === 'predict' && (
              <PredictionsPanel
                nextTarget={scorecard ? scorecard.nextPredictTarget : { innings: 1, over: 1 }}
                currentCycle={currentCycle}
                isSignedIn={Boolean(session)}
                myPredictions={myPredictions}
                loading={predsLoading}
                error={predsError}
                onSubmit={handlePredictSubmit}
              />
            )}

            {activeTab === 'leaderboard' && (
              <Leaderboard
                entries={leaderboard}
                currentUserId={session?.user.id ?? null}
                loading={lbLoading}
                error={lbError}
                onRetry={() => void loadInitialMatchData(activeMatchId)}
              />
            )}

            {activeTab === 'chat' && (
              <ChatPanel
                messages={chatMessages}
                isSignedIn={Boolean(session)}
                loading={chatLoading}
                error={chatError}
                onRetry={() => void loadInitialMatchData(activeMatchId)}
                onSend={handleChatSend}
              />
            )}

            {activeTab === 'ask' && (
              <AskMatch onAsk={(q) => api.askMatch(activeMatchId, q)} />
            )}
          </div>
        </main>
      </div>

      <nav
        className="bottom-tab-bar"
        role="tablist"
        aria-label="Match navigation"
        onKeyDown={handleTabKeyDown}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            tabIndex={activeTab === t.id ? 0 : -1}
            aria-selected={activeTab === t.id}
            aria-controls={`panel-${t.id}`}
            aria-label={t.label}
            className={`bottom-tab-btn ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.icon}
            <span className="bottom-tab-label">{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
