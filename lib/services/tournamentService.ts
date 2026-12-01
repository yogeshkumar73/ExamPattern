import mongoose from 'mongoose';
import Tournament from '@/models/Tournament';
import User from '@/models/User';
import Notification from '@/models/Notification';
import { getStaticQuestions, type ArenaCategory, type ArenaDifficulty } from '@/lib/data/arenaQuestionBank';
import type { TournamentQuestionItem, TournamentRankingEntry } from '@/lib/types/tournament';

export function isBotOrGuestId(userId?: string | null): boolean {
  if (!userId || typeof userId !== 'string') return true;
  const lower = userId.trim().toLowerCase();
  return !lower || lower.startsWith('bot-') || lower === 'guest' || lower === 'anonymous';
}

export function generateTournamentQuestions(
  mode: string,
  difficulty: string,
  count: number
): TournamentQuestionItem[] {
  const normalizedMode = ((mode || 'math').toLowerCase() === 'custom'
    ? 'mixed'
    : (mode || 'math').toLowerCase()) as ArenaCategory;
  const validModes: ArenaCategory[] = ['coding', 'puzzle', 'math', 'gk', 'prediction', 'color', 'mixed'];
  const safeMode: ArenaCategory = validModes.includes(normalizedMode) ? normalizedMode : 'math';

  const validDiffs: ArenaDifficulty[] = ['beginner', 'intermediate', 'advanced', 'expert', 'master', 'grandmaster'];
  const rawDiff = (difficulty || 'intermediate').toLowerCase() as ArenaDifficulty;
  const safeDiff: ArenaDifficulty = validDiffs.includes(rawDiff) ? rawDiff : 'intermediate';

  const limit = Math.max(3, Math.min(25, Number(count) || 10));
  const rawQuestions = getStaticQuestions(safeMode, safeDiff, limit);

  return rawQuestions.map((q, idx) => ({
    _id: `trn-q-${safeMode}-${idx}-${Date.now().toString(36)}`,
    title: q.title,
    description: q.description,
    options: Array.isArray(q.options) ? q.options : [],
    correctAnswer: q.correctAnswer,
    boilerplate: (q as any).boilerplate || '',
    tags: Array.isArray((q as any).tags) ? (q as any).tags : [],
    xpReward: q.xpReward || 50,
    pointsReward: q.pointsReward || 100,
  }));
}

export function sortParticipantsForStandings(participants: any[]) {
  return [...(participants || [])].sort((a, b) => {
    const scoreDiff = (Number(b.score) || 0) - (Number(a.score) || 0);
    if (scoreDiff !== 0) return scoreDiff;
    const correctDiff = (Number(b.correctAnswers) || 0) - (Number(a.correctAnswers) || 0);
    if (correctDiff !== 0) return correctDiff;
    const aTime = a.finishedAt ? new Date(a.finishedAt).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.finishedAt ? new Date(b.finishedAt).getTime() : Number.MAX_SAFE_INTEGER;
    return aTime - bTime;
  });
}

export function buildTournamentRankings(
  tournament: any,
  submittedRankings?: any[]
): TournamentRankingEntry[] {
  const submittedMap = new Map<string, any>();
  if (Array.isArray(submittedRankings)) {
    for (const r of submittedRankings) {
      if (r?.userId) submittedMap.set(String(r.userId), r);
    }
  }

  const mergedParticipants = (tournament?.participants || []).map((p: any) => {
    const sub = submittedMap.get(String(p.userId));
    const finalScore = sub ? Math.max(Number(p.score) || 0, Number(sub.score ?? sub.finalScore) || 0) : (Number(p.score) || 0);
    return {
      userId: String(p.userId),
      name: sub?.userName || p.name || 'Student',
      avatar: sub?.userAvatar || p.avatar || '',
      score: finalScore,
      correctAnswers: sub?.correctAnswers ?? p.correctAnswers ?? 0,
      answeredCount: sub?.answeredCount ?? p.answeredCount ?? 0,
      accuracy: sub?.accuracy ?? p.accuracy ?? 0,
      finished: sub?.finished ?? p.finished ?? true,
      finishedAt: p.finishedAt || null,
    };
  });

  // Include any submitted entry missing from participants list
  for (const [uid, sub] of submittedMap.entries()) {
    if (!mergedParticipants.some((p: any) => p.userId === uid)) {
      mergedParticipants.push({
        userId: uid,
        name: sub.userName || 'Student',
        avatar: sub.userAvatar || '',
        score: Number(sub.score ?? sub.finalScore) || 0,
        correctAnswers: Number(sub.correctAnswers) || 0,
        answeredCount: Number(sub.answeredCount) || 0,
        accuracy: Number(sub.accuracy) || 0,
        finished: true,
        finishedAt: new Date(),
      });
    }
  }

  const sorted = sortParticipantsForStandings(mergedParticipants);
  const firstCoins = Number(tournament?.firstPrizeCoins) || 200;
  const secondCoins = Number(tournament?.secondPrizeCoins) || 100;
  const baseXP = Number(tournament?.prizeXP || tournament?.prizePool) || 1000;
  const xpMultipliers = [1, 0.6, 0.3];

  return sorted.map((p: any, idx: number) => {
    const prizeXP = idx < 3 ? Math.floor(baseXP * xpMultipliers[idx]) : Math.floor(baseXP * 0.1);
    const prizeCoins = idx === 0 ? firstCoins : idx === 1 ? secondCoins : Math.floor(prizeXP / 10);
    return {
      rank: idx + 1,
      place: idx + 1,
      userId: p.userId,
      userName: p.name,
      userAvatar: p.avatar,
      finalScore: Number(p.score) || 0,
      correctAnswers: Number(p.correctAnswers) || 0,
      answeredCount: Number(p.answeredCount) || 0,
      accuracy: Number(p.accuracy) || 0,
      finished: Boolean(p.finished),
      prizeCoins,
      prizeXP,
    };
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function cleanupTournamentNotifications(
  tournamentId: string,
  inviteCode?: string | null
): Promise<void> {
  try {
    const orFilters: any[] = [{ actionUrl: { $regex: escapeRegex(String(tournamentId)) } }];
    if (inviteCode && inviteCode.trim()) {
      orFilters.push({ actionUrl: { $regex: escapeRegex(inviteCode.trim()) } });
      orFilters.push({ message: { $regex: escapeRegex(inviteCode.trim()) } });
    }
    await Notification.deleteMany({ $or: orFilters });
  } catch (err) {
    console.warn('Failed to clean up tournament notifications:', err);
  }
}

export async function settleAndRemoveTournamentRoom(
  tournamentId: string,
  submittedRankings?: any[]
): Promise<{
  notFound?: boolean;
  alreadySettled?: boolean;
  roomRemoved: boolean;
  tournament: any;
  rankings: TournamentRankingEntry[];
}> {
  // Atomically claim settlement once to prevent duplicate awards when simultaneous players finish
  const claimed = await Tournament.findOneAndUpdate(
    { _id: tournamentId, resultsSettled: { $ne: true } },
    { $set: { resultsSettled: true, status: 'finished', endTime: new Date() } },
    { new: true }
  );

  if (!claimed) {
    const existing = await Tournament.findById(tournamentId).lean();
    if (!existing) {
      return { notFound: true, roomRemoved: true, tournament: null, rankings: [] };
    }
    const rankings = buildTournamentRankings(existing, submittedRankings);
    return { alreadySettled: true, roomRemoved: false, tournament: existing, rankings };
  }

  const rankings = buildTournamentRankings(claimed, submittedRankings);
  const firstBadge = claimed.firstPrizeBadge || '👑 Tournament Grand Champion';
  const secondBadge = claimed.secondPrizeBadge || '🥈 Elite Runner-Up';

  // Award XP, coins, badges, and tournament history to top finishers (real users only)
  for (let i = 0; i < rankings.length; i++) {
    const entry = rankings[i];
    if (isBotOrGuestId(entry.userId) || !mongoose.isValidObjectId(entry.userId)) continue;
    try {
      const user = await User.findById(entry.userId);
      if (!user) continue;

      const earnedXP = entry.prizeXP || 50;
      const earnedCoins = entry.prizeCoins || 0;

      user.xp = (user.xp || 0) + earnedXP;
      user.coins = (user.coins || 0) + earnedCoins;

      if (i === 0) {
        if (!user.badges) user.badges = [];
        if (!user.badges.includes(firstBadge)) user.badges.push(firstBadge);
        if (!user.badges.includes('👑')) user.badges.push('👑');
        user.wins = (user.wins || 0) + 1;
        user.arenaPoints = (user.arenaPoints || 0) + 50;
      } else if (i === 1) {
        if (!user.badges) user.badges = [];
        if (!user.badges.includes(secondBadge)) user.badges.push(secondBadge);
        if (!user.badges.includes('🥈')) user.badges.push('🥈');
        user.arenaPoints = (user.arenaPoints || 0) + 25;
      } else if (i === 2) {
        if (!user.badges) user.badges = [];
        if (!user.badges.includes('🥉')) user.badges.push('🥉');
      }

      if (!user.battleHistory) user.battleHistory = [];
      user.battleHistory.push({
        battleId: String(tournamentId),
        mode: claimed.mode,
        difficulty: claimed.difficulty,
        result: i === 0 ? 'win' : i === 1 ? 'draw' : 'loss',
        xpGained: earnedXP,
        pointsGained: i === 0 ? 50 : i === 1 ? 25 : 10,
        opponentName: `Tournament: ${claimed.name}`,
        score: entry.finalScore || 0,
        accuracy: entry.accuracy || 0,
        timestamp: new Date(),
      });

      await user.save();
    } catch (userErr) {
      console.warn(`Failed to award tournament rewards to user ${entry.userId}:`, userErr);
    }
  }

  const snapshot: any = claimed.toObject ? claimed.toObject() : { ...claimed };
  snapshot.status = 'finished';
  snapshot.isDestroyed = true;
  snapshot.rankings = rankings;
  snapshot.winnerId = rankings[0]?.userId || null;
  snapshot.winnerName = rankings[0]?.userName || null;
  snapshot.runnerUpId = rankings[1]?.userId || null;
  snapshot.runnerUpName = rankings[1]?.userName || null;
  delete snapshot.password;

  // Automatically remove the completed tournament room and its broadcast notifications
  await Promise.all([
    Tournament.deleteOne({ _id: tournamentId }).catch(() => {}),
    cleanupTournamentNotifications(String(tournamentId), claimed.inviteCode),
  ]);

  return {
    roomRemoved: true,
    tournament: snapshot,
    rankings,
  };
}
