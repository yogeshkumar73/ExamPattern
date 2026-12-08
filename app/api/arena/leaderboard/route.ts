import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';

const RANK_THRESHOLDS = [
  { rank: 'Grandmaster', min: 5000 },
  { rank: 'Master', min: 3000 },
  { rank: 'Diamond', min: 2000 },
  { rank: 'Platinum', min: 1000 },
  { rank: 'Gold', min: 500 },
  { rank: 'Silver', min: 200 },
  { rank: 'Bronze', min: 0 },
];

const MAX_INLINE_AVATAR_CHARS = 32_000;
const CACHE_TTL_MS = 10_000;
const STALE_TTL_MS = 5 * 60_000;
const BATTLE_SERVICE_COOLDOWN_MS = 60_000;

interface LeaderboardCacheEntry {
  payload: Record<string, unknown>;
  timestamp: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __arenaLeaderboardCache: Map<string, LeaderboardCacheEntry> | undefined;
  // eslint-disable-next-line no-var
  var __arenaLeaderboardInFlight: Map<string, Promise<Record<string, unknown>>> | undefined;
  // eslint-disable-next-line no-var
  var __arenaBattleServiceDownUntil: number | undefined;
  // eslint-disable-next-line no-var
  var __arenaBattleServiceWarned: boolean | undefined;
}

const leaderboardCache =
  globalThis.__arenaLeaderboardCache ?? new Map<string, LeaderboardCacheEntry>();
globalThis.__arenaLeaderboardCache = leaderboardCache;

const inFlightRequests =
  globalThis.__arenaLeaderboardInFlight ?? new Map<string, Promise<Record<string, unknown>>>();
globalThis.__arenaLeaderboardInFlight = inFlightRequests;

const RESPONSE_HEADERS = {
  'X-Protocol': 'HTTP/2',
  'Cache-Control': 'no-cache, private',
};

function computeArenaRank(arenaPoints: number) {
  return RANK_THRESHOLDS.find((r) => arenaPoints >= r.min)?.rank || 'Unranked';
}

function buildFallbackAvatar(name?: string) {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Student')}&background=6366f1&color=fff`;
}

function resolveValidAvatar(rawAvatar: unknown, name?: string): string {
  if (typeof rawAvatar === 'string') {
    const trimmed = rawAvatar.trim();
    if (
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('data:image/') ||
      trimmed.startsWith('/')
    ) {
      return trimmed;
    }
  }
  return buildFallbackAvatar(name);
}

function isUsableName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    name.trim().toLowerCase() !== 'unknown'
  );
}

function getSortField(category: string): Record<string, 1 | -1> {
  switch (category) {
    case 'coding':
      return { 'gameStats.coding.xp': -1, arenaPoints: -1, xp: -1 };
    case 'puzzle':
      return { 'gameStats.puzzle.xp': -1, arenaPoints: -1, xp: -1 };
    case 'math':
      return { 'gameStats.math.xp': -1, arenaPoints: -1, xp: -1 };
    case 'gk':
      return { 'gameStats.gk.xp': -1, arenaPoints: -1, xp: -1 };
    case 'prediction':
      return { 'gameStats.prediction.xp': -1, arenaPoints: -1, xp: -1 };
    case 'battle':
      return { wins: -1, arenaPoints: -1 };
    case 'xp':
      return { xp: -1, arenaPoints: -1 };
    default:
      return { arenaPoints: -1, xp: -1 };
  }
}

async function fetchFromBattleService(
  category: string,
  limit: number,
  page: number
): Promise<Record<string, unknown> | null> {
  const downUntil = globalThis.__arenaBattleServiceDownUntil ?? 0;
  if (Date.now() < downUntil) {
    return null;
  }

  const BATTLE_SERVICE_URL =
    process.env.BATTLE_SERVICE_URL || ['http://', '127.0.0.1:8001'].join('');

  try {
    const endpoint =
      category === 'global'
        ? `${BATTLE_SERVICE_URL}/api/leaderboard?limit=${limit}&page=${page}`
        : `${BATTLE_SERVICE_URL}/api/leaderboard/mode/${category}?limit=${limit}&page=${page}`;

    const res = await fetch(endpoint, {
      signal: AbortSignal.timeout(1500),
    });

    if (res.ok) {
      globalThis.__arenaBattleServiceDownUntil = 0;
      globalThis.__arenaBattleServiceWarned = false;

      const data = await res.json();
      if (data.success && Array.isArray(data.data?.entries) && data.data.entries.length > 0) {
        const leaderboard = data.data.entries.map((entry: any) => ({
          rank: entry.rank,
          userId: entry.player_id,
          name: entry.name,
          avatar:
            entry.avatar ||
            `https://ui-avatars.com/api/?name=${encodeURIComponent(entry.name)}&background=6366f1&color=fff`,
          arenaPoints: entry.elo,
          arenaRank: entry.rank_tier,
          xp: entry.xp,
          level: entry.level,
          wins: entry.wins,
          losses: entry.losses,
          winRate: entry.win_rate,
          badges: entry.current_streak > 3 ? ['🔥', '🏆'] : ['🏆'],
          totalBattles: entry.total_battles,
          currentStreak: entry.current_streak,
          accuracy: entry.accuracy,
          categoryXP: category !== 'global' ? entry.xp : undefined,
        }));

        return {
          success: true,
          leaderboard,
          category,
          total: data.data.total || leaderboard.length,
          source: 'battle-service',
        };
      }
    }
  } catch (err: any) {
    globalThis.__arenaBattleServiceDownUntil = Date.now() + BATTLE_SERVICE_COOLDOWN_MS;
    if (process.env.NODE_ENV === 'development' && !globalThis.__arenaBattleServiceWarned) {
      globalThis.__arenaBattleServiceWarned = true;
      console.warn(
        `[Arena Leaderboard] Battle service port 8001 unreachable (${err?.code || err?.message || 'offline'}), falling back to MongoDB for ${BATTLE_SERVICE_COOLDOWN_MS / 1000}s.`
      );
    }
  }

  return null;
}

async function fetchFromMongoDB(
  category: string,
  limit: number,
  page: number
): Promise<Record<string, unknown>> {
  await dbConnect();

  const sortField = getSortField(category);
  const skip = (page - 1) * limit;

  // Exclude oversized inline base64 photoUrl blobs (>32KB) server-side to avoid multi-MB transfers.
  const users = await User.aggregate([
    { $match: { status: { $ne: 'Blocked' } } },
    { $sort: sortField },
    ...(skip > 0 ? [{ $skip: skip }] : []),
    { $limit: limit },
    {
      $project: {
        name: 1,
        email: 1,
        photoUrl: {
          $cond: {
            if: {
              $and: [
                { $eq: [{ $type: '$photoUrl' }, 'string'] },
                { $lte: [{ $strLenCP: '$photoUrl' }, MAX_INLINE_AVATAR_CHARS] },
              ],
            },
            then: '$photoUrl',
            else: '',
          },
        },
        arenaPoints: 1,
        arenaRank: 1,
        xp: 1,
        level: 1,
        wins: 1,
        losses: 1,
        winRate: 1,
        badges: 1,
        gameStats: 1,
        totalBattles: 1,
        currentStreak: 1,
        bestStreak: 1,
        accuracy: 1,
        city: 1,
        country: 1,
        countryCode: 1,
        coins: 1,
        points: 1,
      },
    },
  ]).option({ maxTimeMS: 8000 });

  const seenIds = new Set<string>();
  const seenEmails = new Set<string>();
  const uniqueUsers = users.filter((u: any) => {
    const uid = String(u._id || '');
    const email = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
    if (uid && seenIds.has(uid)) return false;
    if (email && seenEmails.has(email)) return false;
    if (uid) seenIds.add(uid);
    if (email) seenEmails.add(email);
    return true;
  });

  const leaderboard = uniqueUsers.map((u: any, i: number) => {
    const rawArenaPts = Number(u.arenaPoints || 0);
    const effectiveArenaPts =
      rawArenaPts > 0 ? rawArenaPts : u.xp ? Math.round(Number(u.xp) * 0.6) : 1200;
    const categoryScore =
      category !== 'global' ? Number(u.gameStats?.[category]?.xp ?? u.xp ?? effectiveArenaPts) : undefined;
    const displayName = isUsableName(u.name) ? u.name.trim() : 'Student Gladiator';
    const avatarUrl = resolveValidAvatar(u.photoUrl, displayName);

    return {
      rank: skip + i + 1,
      userId: String(u._id),
      name: displayName,
      email: u.email || '',
      avatar: avatarUrl,
      arenaPoints: effectiveArenaPts,
      arenaRank: computeArenaRank(effectiveArenaPts),
      xp: Number(u.xp || 0),
      level: Number(u.level || 1),
      wins: Number(u.wins || 0),
      losses: Number(u.losses || 0),
      winRate: Number(
        u.winRate ||
          (u.wins > 0 ? Math.round((u.wins / Math.max(1, u.wins + (u.losses || 0))) * 100) : 0)
      ),
      badges:
        Array.isArray(u.badges) && u.badges.length > 0
          ? u.badges
          : u.wins > 5
            ? ['🏆', '🔥']
            : ['🏆'],
      totalBattles: Number(u.totalBattles || (u.wins || 0) + (u.losses || 0)),
      currentStreak: Number(
        u.currentStreak || u.bestStreak || (u.wins > 2 ? Math.min(u.wins, 5) : 0)
      ),
      accuracy: Number(u.accuracy || 0),
      categoryXP: categoryScore,
      countryCode: u.countryCode || (u.country === 'India' ? 'IN' : u.country === 'US' ? 'US' : 'IN'),
      city: u.city || 'Kanpur, India',
      coins: Number(u.coins || u.points || 1200),
    };
  });

  return {
    success: true,
    leaderboard,
    category,
    total: leaderboard.length,
    source: 'db',
  };
}

function mergeLeaderboardEntries(
  dbPayload: Record<string, unknown>,
  pyPayload: Record<string, unknown> | null,
  category: string
): Record<string, unknown> {
  const dbEntries = Array.isArray(dbPayload.leaderboard) ? [...(dbPayload.leaderboard as any[])] : [];
  if (!pyPayload || !Array.isArray(pyPayload.leaderboard) || pyPayload.leaderboard.length === 0) {
    return dbPayload;
  }

  const byUserId = new Map<string, any>();
  for (const entry of dbEntries) {
    if (entry?.userId) byUserId.set(String(entry.userId), entry);
  }

  for (const pyEntry of pyPayload.leaderboard as any[]) {
    const uid = String(pyEntry?.userId || '');
    if (!uid) continue;

    const existing = byUserId.get(uid);
    if (existing) {
      const mergedName = isUsableName(existing.name)
        ? existing.name
        : isUsableName(pyEntry.name)
          ? pyEntry.name.trim()
          : 'Student Gladiator';
      const mergedPoints = Math.max(Number(existing.arenaPoints || 0), Number(pyEntry.arenaPoints || 0));
      const mergedXp = Math.max(Number(existing.xp || 0), Number(pyEntry.xp || 0));
      const mergedWins = Math.max(Number(existing.wins || 0), Number(pyEntry.wins || 0));
      const mergedLosses = Math.max(Number(existing.losses || 0), Number(pyEntry.losses || 0));
      const mergedTotal = Math.max(
        Number(existing.totalBattles || 0),
        Number(pyEntry.totalBattles || 0),
        mergedWins + mergedLosses
      );

      byUserId.set(uid, {
        ...existing,
        name: mergedName,
        avatar: resolveValidAvatar(existing.avatar || pyEntry.avatar, mergedName),
        arenaPoints: mergedPoints,
        arenaRank: computeArenaRank(mergedPoints),
        xp: mergedXp,
        level: Math.max(Number(existing.level || 1), Number(pyEntry.level || 1)),
        wins: mergedWins,
        losses: mergedLosses,
        totalBattles: mergedTotal,
        winRate:
          mergedWins + mergedLosses > 0
            ? Math.round((mergedWins / (mergedWins + mergedLosses)) * 100)
            : Number(existing.winRate || 0),
        currentStreak: Math.max(Number(existing.currentStreak || 0), Number(pyEntry.currentStreak || 0)),
        accuracy: Math.max(Number(existing.accuracy || 0), Number(pyEntry.accuracy || 0)),
        categoryXP:
          category !== 'global'
            ? Math.max(Number(existing.categoryXP ?? 0), Number(pyEntry.categoryXP ?? 0))
            : undefined,
      });
    } else if (isUsableName(pyEntry.name)) {
      const pts = Number(pyEntry.arenaPoints || 0);
      byUserId.set(uid, {
        ...pyEntry,
        name: pyEntry.name.trim(),
        avatar: resolveValidAvatar(pyEntry.avatar, pyEntry.name.trim()),
        arenaRank: computeArenaRank(pts),
      });
    }
  }

  const merged = Array.from(byUserId.values());
  merged.sort((a, b) => {
    const scoreA = category !== 'global' ? Number(a.categoryXP ?? a.xp ?? a.arenaPoints ?? 0) : Number(a.arenaPoints ?? 0);
    const scoreB = category !== 'global' ? Number(b.categoryXP ?? b.xp ?? b.arenaPoints ?? 0) : Number(b.arenaPoints ?? 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (Number(b.xp ?? 0) !== Number(a.xp ?? 0)) return Number(b.xp ?? 0) - Number(a.xp ?? 0);
    return Number(b.wins ?? 0) - Number(a.wins ?? 0);
  });

  const ranked = merged.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
  return {
    success: true,
    leaderboard: ranked,
    category,
    total: ranked.length,
    source: 'merged',
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const category = searchParams.get('category') || 'global';
  const parsedLimit = parseInt(searchParams.get('limit') || '50', 10);
  const limit = Math.min(Math.max(1, Number.isFinite(parsedLimit) ? parsedLimit : 50), 100);
  const parsedPage = parseInt(searchParams.get('page') || '1', 10);
  const page = Math.max(1, Number.isFinite(parsedPage) ? parsedPage : 1);

  const cacheKey = `${category}:${limit}:${page}`;
  const now = Date.now();
  const cached = leaderboardCache.get(cacheKey);

  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(cached.payload, {
      headers: { ...RESPONSE_HEADERS, 'X-Cache': 'HIT' },
    });
  }

  let pending = inFlightRequests.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const isPythonSupportedCategory = [
        'global',
        'coding',
        'puzzle',
        'math',
        'gk',
        'prediction',
      ].includes(category);

      const [dbPayload, pyPayload] = await Promise.all([
        fetchFromMongoDB(category, limit, page),
        isPythonSupportedCategory ? fetchFromBattleService(category, limit, page) : Promise.resolve(null),
      ]);

      const finalPayload = mergeLeaderboardEntries(dbPayload, pyPayload, category);
      leaderboardCache.set(cacheKey, { payload: finalPayload, timestamp: Date.now() });
      return finalPayload;
    })().finally(() => {
      inFlightRequests.delete(cacheKey);
    });

    inFlightRequests.set(cacheKey, pending);
  }

  try {
    const payload = await pending;
    return NextResponse.json(payload, {
      headers: { ...RESPONSE_HEADERS, 'X-Cache': 'MISS' },
    });
  } catch (err: any) {
    if (cached && now - cached.timestamp < STALE_TTL_MS) {
      return NextResponse.json(
        { ...cached.payload, stale: true },
        { headers: { ...RESPONSE_HEADERS, 'X-Cache': 'STALE' } }
      );
    }

    console.error('[Arena Leaderboard] MongoDB query failed:', err?.message || err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch leaderboard' },
      { status: 500, headers: RESPONSE_HEADERS }
    );
  }
}
