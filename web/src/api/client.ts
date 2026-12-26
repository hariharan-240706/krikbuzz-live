import type {
  Bucket,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  PredictionRecord,
  User,
  WsServerMessage,
} from '../../../shared/types.ts';

export interface AuthSession {
  token: string;
  user: User;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const STORAGE_KEY = 'krikbuzz_auth';

export function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed?.token && parsed?.user?.email) return parsed;
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession | null): void {
  try {
    if (!session) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    const msg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return request<AuthSession>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return request<AuthSession>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  getMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },
  getBalls(matchId: string, since = 0) {
    return request<{ balls: import('../../../shared/types.ts').BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token,
    );
  },
  submitPrediction(
    matchId: string,
    body: { innings: number; over: number; bucket: Bucket },
    token: string,
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
    );
  },
  postChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token,
    );
  },
  askMatch(matchId: string, question: string) {
    return request<{ answer: string; supported?: boolean; query?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
    );
  },
  simulate(
    matchId: string,
    action: 'step' | 'start' | 'stop',
    token: string,
  ) {
    return request<{ running: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify({ action }) },
      token,
    );
  },
};

export type WsStatus = 'connecting' | 'connected' | 'reconnecting';

export function createMatchSocket(
  matchId: string,
  getSinceSeq: () => number,
  onStatus: (status: WsStatus) => void,
  onMessage: (msg: WsServerMessage) => void,
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const connect = () => {
    if (closed) return;
    onStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const since = Math.max(0, getSinceSeq());
    const url = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      if (closed) return;
      attempt = 0;
      onStatus('connected');
    };

    ws.onmessage = (ev) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(String(ev.data)) as WsServerMessage;
        onMessage(parsed);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (closed) return;
      onStatus('reconnecting');
      const delay = Math.min(8000, 1000 * 2 ** Math.min(attempt, 3));
      attempt += 1;
      retryTimer = window.setTimeout(connect, delay);
    };

    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    ws?.close();
  };
}
