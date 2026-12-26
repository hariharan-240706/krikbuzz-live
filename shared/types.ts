export type Role = 'fan' | 'admin';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export interface MatchSummary {
  id: string;
  title: string;
  status: string;
  teamA: string;
  teamB: string;
  cycle: number;
  currentInnings: number;
}

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export type Bucket = '0-5' | '6-10' | '11+';

export interface BallEvent {
  type: 'ball';
  id: number;
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBall: boolean;
  runs: number;
  batRuns: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketKind: string | null;
  batsman: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  commentary: string;
  createdAt: string;
}

export interface InningsScore {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: {
    total: number;
    wide: number;
    noball: number;
    bye: number;
    legbye: number;
  };
  completed: boolean;
}

export interface PredictTarget {
  innings: number;
  over: number;
}

export interface Scorecard {
  matchId: string;
  cycle: number;
  oversPerInnings: number;
  currentInnings: number;
  target: number | null;
  requiredRunRate: number | null;
  resultText: string | null;
  nextPredictTarget: PredictTarget | null;
  innings: InningsScore[];
  lastBall: BallEvent | null;
}

export interface PredictionRecord {
  id: number;
  matchId: string;
  userId: number;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: number;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  predictionsCount: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: number;
  userName: string;
  text: string;
  createdAt: string;
}

export type WsServerMessage =
  | BallEvent
  | { type: 'commentary'; matchId: string; seq: number; commentary: string }
  | { type: 'chat'; matchId: string; message: ChatMessage }
  | { type: 'leaderboard'; matchId: string; leaderboard: LeaderboardEntry[] };
