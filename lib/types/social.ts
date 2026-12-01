/**
 * Shared TypeScript interfaces for Multi-User Social, Unicast Chat,
 * Notifications, and Browser-IP Geolocation services.
 */

export type GeoResolutionSource =
  | 'browser-ip'
  | 'proxy-header'
  | 'geo-header'
  | 'local-dev'
  | 'fallback';

export interface GeoLocationResult {
  ip: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  locationFormatted: string;
  isLocationVerified: boolean;
  source?: GeoResolutionSource;
}

export interface UserLocationUpdatePayload {
  userId?: string;
  email?: string;
  browserIp?: string;
  ip?: string;
  city?: string;
  region?: string;
  country?: string;
  countryCode?: string;
}

export interface UserLocationResponse {
  success: boolean;
  protocol?: string;
  ip?: string;
  country: string;
  countryCode: string;
  city: string;
  region?: string;
  locationFormatted: string;
  isLocationVerified: boolean;
  flag?: string;
  autoUpdated?: boolean;
  source?: GeoResolutionSource;
}

export interface FriendUserSummary {
  _id: string;
  id?: string;
  name: string;
  photoUrl?: string;
  avatar?: string;
  arenaRank?: string;
  level?: number;
  isOnline?: boolean;
  status?: string;
  country?: string;
  countryCode?: string;
  city?: string;
  region?: string;
  locationFormatted?: string;
  isLocationVerified?: boolean;
  stream?: string;
  course?: string;
  branch?: string;
  wins?: number;
  losses?: number;
  xp?: number;
  arenaPoints?: number;
  elo?: number;
  badges?: string[];
  currentStreak?: number;
  accuracy?: number;
  bio?: string;
  gender?: string;
}

export interface DuelChallengeItem {
  _id: string;
  senderId: string;
  senderName?: string;
  senderPhotoUrl?: string;
  challengerName?: string;
  challengerPhotoUrl?: string;
  duelId: string;
  mode: string;
  difficulty: string;
  title?: string;
  message?: string;
  createdAt?: string;
}

export interface UnicastChatMessage {
  id: string;
  senderId: string;
  recipientId: string;
  senderName: string;
  senderAvatar?: string;
  recipientName: string;
  message: string;
  isRead?: boolean;
  timestamp: string;
}

export type FriendActionType =
  | 'request'
  | 'accept'
  | 'decline'
  | 'remove'
  | 'challenge'
  | 'duel'
  | 'accept_duel'
  | 'decline_duel';

export interface FriendActionPayload {
  action: FriendActionType;
  userId: string;
  friendId: string;
  userName?: string;
  userEmail?: string;
  friendName?: string;
  friendEmail?: string;
  mode?: string;
  difficulty?: string;
  duelId?: string;
  notificationId?: string;
}

export type NotificationCategory =
  | 'friend_request'
  | 'message'
  | 'direct_message'
  | 'study_invite'
  | 'battle_challenge'
  | 'achievement'
  | 'General'
  | 'system';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface NotificationRecord {
  _id: string;
  userId: string;
  recipientEmail?: string;
  recipientName?: string;
  senderId?: string;
  senderName?: string;
  senderPhotoUrl?: string;
  senderEmail?: string;
  title: string;
  message: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  actionUrl?: string;
  isRead: boolean;
  createdAt: string;
}
