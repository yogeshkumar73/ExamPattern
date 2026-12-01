/**
 * Shared TypeScript interfaces for Multi-User Study Clash Rooms
 * Isolates per-user answers, scores, and room privacy state.
 */

export type ClashTeam = 'Team Alpha' | 'Team Beta' | 'Solo';
export type ClashMatchType = '1v1' | 'team' | 'open';
export type ClashExamFormat = 'mcqs' | 'written' | 'mixed';
export type ClashRoomStatus = 'waiting' | 'playing' | 'in_progress' | 'completed' | 'expired';

export interface ClashQuestion {
  id: string;
  question: string;
  type: 'mcq' | 'written';
  options?: string[];
  correctIndex?: number;
  correctOption?: number;
  modelAnswer?: string;
  keywords?: string[];
  explanation?: string;
  points: number;
}

export interface ClashParticipantAnswer {
  questionId: string;
  studentAnswer: string | number;
  isCorrect: boolean;
  score: number;
  similarity?: number;
  feedback?: string;
}

export interface ClashParticipant {
  userId: string;
  name: string;
  avatar?: string;
  team: ClashTeam;
  score: number;
  accuracy: number;
  speedSeconds: number;
  finished: boolean;
  isHost: boolean;
  acknowledgedResults?: boolean;
  joinedAt?: string | Date;
  answers: ClashParticipantAnswer[];
}

export interface ClashTeamScores {
  alpha: number;
  beta: number;
  'Team Alpha'?: number;
  'Team Beta'?: number;
}

export interface ClashWinnerSummary {
  userId: string;
  name: string;
  score: number;
}

export interface ClashRoomData {
  _id?: string;
  roomId: string;
  roomCode: string;
  isPrivate: boolean;
  hasPassword?: boolean;
  password?: string; // Only returned to the room host
  title: string;
  hostId: string;
  hostName: string;
  hostAvatar?: string;
  matchType: ClashMatchType;
  examFormat: ClashExamFormat;
  documentSource?: 'pdf' | 'text' | 'syllabus';
  documentName?: string;
  documentContent?: string;
  maxPlayers: number;
  questionCount: number;
  timeLimitSeconds: number;
  timeLimitMinutes: number;
  prizeCoins: number;
  prizeBadge: string;
  hostDebited?: boolean;
  prizeDistributed?: boolean;
  scoresAwarded?: boolean;
  status: ClashRoomStatus;
  questions: ClashQuestion[];
  participants: ClashParticipant[];
  teamScores: ClashTeamScores;
  winnerTeam?: string | null;
  winnerUser?: ClashWinnerSummary;
  createdAt?: string | Date;
  startedAt?: string | Date;
  expiresAt?: string | Date;
  completedAt?: string | Date;
}

export interface CreateClashRoomPayload {
  title: string;
  hostId: string;
  hostName: string;
  hostAvatar?: string;
  hostEmail?: string;
  matchType: ClashMatchType;
  examFormat: ClashExamFormat;
  isPrivate: boolean;
  password?: string;
  prizeCoins: number;
  prizeBadge: string;
  maxPlayers: number;
  questionCount: number;
  timeLimitMinutes?: number;
  timeLimitSeconds: number;
  documentSource: 'pdf' | 'text' | 'syllabus';
  documentName?: string;
  documentContent: string;
}

export type ClashRoomAction =
  | 'update_rules'
  | 'join'
  | 'change_team'
  | 'start'
  | 'submit_answer'
  | 'finish'
  | 'end_match'
  | 'ack_results';

export interface ClashRoomActionPayload {
  action: ClashRoomAction;
  roomId?: string;
  roomCode?: string;
  code?: string;
  userId: string;
  name?: string;
  userName?: string;
  avatar?: string;
  userAvatar?: string;
  password?: string;
  team?: ClashTeam;
  questionId?: string;
  answer?: string | number;
  studentAnswer?: string | number;
  timeTaken?: number;
  updates?: {
    title?: string;
    timeLimitSeconds?: number;
    maxPlayers?: number;
    isPrivate?: boolean;
    password?: string;
    matchType?: ClashMatchType;
  };
}
