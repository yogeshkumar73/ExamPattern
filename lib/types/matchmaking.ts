/**
 * Shared Multi-User Interfaces for 1v1 Spin Matchmaking,
 * Live Real-User Battles, and Random Bot Fallback.
 */

export type MatchmakingStatus =
  | 'searching'
  | 'matched_user'
  | 'matched_bot'
  | 'cancelled'
  | 'expired';

export interface MatchOpponentInfo {
  userId: string;
  name: string;
  avatar: string;
  arenaRank: string;
  level: number;
  isBot: boolean;
}

export type MatchmakingAction = 'enqueue' | 'poll' | 'cancel';

export interface MatchmakingRequestPayload {
  action: MatchmakingAction;
  userId: string;
  name?: string;
  avatar?: string;
  rank?: string;
  level?: number;
  mode: string;
  difficulty: string;
  queueId?: string;
}

export interface MatchmakingResponse {
  success: boolean;
  status: MatchmakingStatus;
  queueId?: string;
  duelId?: string | null;
  opponent?: MatchOpponentInfo | null;
  isBotMatch?: boolean;
  mode?: string;
  difficulty?: string;
  elapsedSeconds?: number;
  waitLimitSeconds?: number;
  message?: string;
}

export interface LiveMatchSummary {
  roomId: string;
  mode: string;
  difficulty: string;
  status: 'active' | 'waiting';
  p1Name: string;
  p2Name: string;
  p1Score: number;
  p2Score: number;
  progress: number;
}
