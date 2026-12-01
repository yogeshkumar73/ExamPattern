/**
 * Shared Multi-User Interfaces for Simultaneous Live Tournaments,
 * Broadcast Invites, Real-Time Scoring, and Auto-Cleanup on Completion.
 */

export type TournamentStatus = 'open' | 'active' | 'finished';

export interface TournamentRules {
  timePerQuestion: number;
  pointsPerCorrect: number;
  penaltyPerWrong: number;
  allowBots: boolean;
  passingCutoff: number;
  customRules?: string;
}

export interface TournamentParticipantState {
  userId: string;
  name: string;
  avatar?: string;
  seed?: number;
  score: number;
  correctAnswers: number;
  answeredCount: number;
  accuracy: number;
  finished: boolean;
  finishedAt?: string | Date | null;
  joinedAt?: string | Date;
  eliminated?: boolean;
  place?: number | null;
}

export interface TournamentQuestionItem {
  _id?: string;
  title: string;
  description?: string;
  options?: string[];
  correctAnswer?: string;
  boilerplate?: string;
  tags?: string[];
  xpReward?: number;
  pointsReward?: number;
}

export interface TournamentRankingEntry {
  rank: number;
  place: number;
  userId: string;
  userName: string;
  userAvatar?: string;
  finalScore: number;
  correctAnswers: number;
  answeredCount: number;
  accuracy: number;
  finished: boolean;
  prizeCoins?: number;
  prizeXP?: number;
}

export interface TournamentRoomState {
  _id: string;
  name: string;
  mode: string;
  difficulty: string;
  status: TournamentStatus;
  maxParticipants: number;
  matchDuration: number;
  questionsPerMatch: number;
  rules?: TournamentRules;
  participants: TournamentParticipantState[];
  questions?: TournamentQuestionItem[];
  rankings?: TournamentRankingEntry[];
  currentRound?: number;
  winnerId?: string | null;
  winnerName?: string | null;
  runnerUpId?: string | null;
  runnerUpName?: string | null;
  prizeXP: number;
  prizePool?: number;
  firstPrizeCoins: number;
  firstPrizeBadge: string;
  secondPrizeCoins: number;
  secondPrizeBadge: string;
  createdBy: string;
  hostName?: string;
  inviteCode?: string;
  isPrivate?: boolean;
  hasPassword?: boolean;
  password?: string;
  startTime?: string | Date;
  scheduledStartTime?: string | Date | null;
  endTime?: string | Date;
  resultsSettled?: boolean;
}
