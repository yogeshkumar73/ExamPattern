import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Battle from '@/models/Battle';
import User from '@/models/User';
import CustomArenaRoom from '@/models/CustomArenaRoom';
import type {
  MatchmakingRequestPayload,
  MatchmakingResponse,
  MatchOpponentInfo,
  LiveMatchSummary,
} from '@/lib/types/matchmaking';

export const dynamic = 'force-dynamic';

const SPIN_WAIT_LIMIT_SECONDS = 10;
const STALE_QUEUE_TTL_MS = 30_000;
const STALE_ACTIVE_BATTLE_MS = 30 * 60 * 1000;

const RANDOM_BOT_POOL: Array<{ name: string; title: string; color: string }> = [
  { name: 'Apex Striker [Bot]', title: 'Silver', color: '6366f1' },
  { name: 'Quantum Rival [Bot]', title: 'Gold', color: '8b5cf6' },
  { name: 'Cipher Blade [Bot]', title: 'Platinum', color: '06b6d4' },
  { name: 'Nova Pulse [Bot]', title: 'Silver', color: 'ec4899' },
  { name: 'Vector Prime [Bot]', title: 'Gold', color: '10b981' },
];

function isRealUserId(id?: string | null): boolean {
  if (!id || typeof id !== 'string') return false;
  const s = id.trim().toLowerCase();
  if (!s) return false;
  return !(
    s === 'guest' ||
    s === 'anonymous' ||
    s === 'host-student' ||
    s === 'system' ||
    s.startsWith('bot-') ||
    s.startsWith('rival-')
  );
}

function createRandomBotOpponent(rank?: string, level?: number): MatchOpponentInfo {
  const picked = RANDOM_BOT_POOL[Math.floor(Math.random() * RANDOM_BOT_POOL.length)];
  return {
    userId: `bot-random-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: picked.name,
    avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(picked.name)}&background=${picked.color}&color=fff`,
    arenaRank: rank && rank !== 'Unranked' ? rank : picked.title,
    level: Math.max(1, level || Math.floor(Math.random() * 4) + 2),
    isBot: true,
  };
}

// GET /api/arena/matchmake?live=1&hash=...
// Returns ONLY real live matches and real online user count (never bot/fake matches)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const knownHash = searchParams.get('hash') || '';

    await dbConnect();

    const activeCutoff = new Date(Date.now() - STALE_ACTIVE_BATTLE_MS);
    const waitingCutoff = new Date(Date.now() - STALE_QUEUE_TTL_MS);

    // Clean stale unstarted waiting queues & stale unclosed battles
    await Promise.all([
      Battle.deleteMany({ type: '1v1', status: 'waiting', createdAt: { $lt: waitingCutoff } }).catch(() => {}),
      Battle.updateMany(
        { status: 'active', createdAt: { $lt: activeCutoff } },
        { $set: { status: 'finished', endTime: new Date() } }
      ).catch(() => {}),
    ]);

    const [activeBattles, activeCustomRooms, onlineUsersCount] = await Promise.all([
      Battle.find({
        status: 'active',
        createdAt: { $gte: activeCutoff },
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      CustomArenaRoom.find({
        status: { $in: ['playing', 'in_progress', 'waiting'] },
        hostId: { $not: /^(bot-|guest$|anonymous$|host-student$)/i },
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .select('roomId roomCode title examFormat status participants')
        .lean(),
      User.countDocuments({ $or: [{ isOnline: true }, { status: 'Active' }] }),
    ]);

    const liveMatches: LiveMatchSummary[] = [];
    const seenMatchRoomIds = new Set<string>();

    for (const b of activeBattles as any[]) {
      if (!b.roomId || seenMatchRoomIds.has(String(b.roomId))) continue;
      const realParts = (b.participants || []).filter((p: any) => isRealUserId(p.userId));
      if (realParts.length < 2) continue;
      seenMatchRoomIds.add(String(b.roomId));
      const p1 = realParts[0];
      const p2 = realParts[1];
      const totalAns = (Number(p1.totalAnswers) || 0) + (Number(p2.totalAnswers) || 0);
      liveMatches.push({
        roomId: b.roomId,
        mode: b.mode || 'math',
        difficulty: b.difficulty || 'intermediate',
        status: 'active',
        p1Name: p1.name || 'Player 1',
        p2Name: p2.name || 'Player 2',
        p1Score: Number(p1.score) || 0,
        p2Score: Number(p2.score) || 0,
        progress: Math.min(95, Math.max(15, totalAns * 5)),
      });
    }

    for (const r of activeCustomRooms as any[]) {
      if (!r.roomId || seenMatchRoomIds.has(String(r.roomId))) continue;
      const realParts = (r.participants || []).filter((p: any) => isRealUserId(p.userId));
      if (realParts.length === 0) continue;
      seenMatchRoomIds.add(String(r.roomId));
      liveMatches.push({
        roomId: r.roomId,
        mode: r.examFormat || 'clash',
        difficulty: 'clash',
        status: r.status === 'waiting' ? 'waiting' : 'active',
        p1Name: realParts[0]?.name || 'Host',
        p2Name: realParts[1]?.name || (r.status === 'waiting' ? 'Waiting...' : 'Open Clash'),
        p1Score: Number(realParts[0]?.score) || 0,
        p2Score: Number(realParts[1]?.score) || 0,
        progress: r.status === 'waiting' ? 10 : 55,
      });
    }

    const stateHash = `${onlineUsersCount}:${liveMatches
      .map((m) => `${m.roomId}:${m.p1Score}:${m.p2Score}:${m.status}`)
      .join(',')}`;

    if (knownHash && knownHash === stateHash) {
      return NextResponse.json(
        { success: true, unchanged: true, hash: stateHash },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        onlineCount: onlineUsersCount,
        liveMatches,
        hash: stateHash,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json({
      success: true,
      onlineCount: 0,
      liveMatches: [],
      error: err?.message,
    });
  }
}

// POST /api/arena/matchmake - 1v1 Spin-to-Connect Real User Queue (with Random Bot fallback only if no real user exists)
export async function POST(req: NextRequest) {
  try {
    const body: MatchmakingRequestPayload = await req.json();
    const { action, userId, name, avatar, rank, level, mode, difficulty, queueId } = body;

    if (!isRealUserId(userId)) {
      return NextResponse.json(
        { success: false, message: 'Sign in with a real user account to enter 1v1 matchmaking.' },
        { status: 401 }
      );
    }

    const safeMode = mode || 'math';
    const safeDifficulty = difficulty || 'intermediate';

    try {
      await dbConnect();
    } catch {
      // If DB is offline, gracefully match with random bot on poll timeout or immediately
      if (action === 'cancel') {
        return NextResponse.json({ success: true, status: 'cancelled' } satisfies MatchmakingResponse);
      }
      if (action === 'enqueue') {
        return NextResponse.json({
          success: true,
          status: 'searching',
          queueId: `offline-${Date.now()}`,
          waitLimitSeconds: 3,
          elapsedSeconds: 0,
        } satisfies MatchmakingResponse);
      }
      return NextResponse.json({
        success: true,
        status: 'matched_bot',
        duelId: null,
        opponent: createRandomBotOpponent(rank, level),
        isBotMatch: true,
        mode: safeMode,
        difficulty: safeDifficulty,
      } satisfies MatchmakingResponse);
    }

    const staleCutoff = new Date(Date.now() - STALE_QUEUE_TTL_MS);

    if (action === 'cancel') {
      if (queueId) {
        await Battle.deleteOne({
          roomId: queueId,
          status: 'waiting',
          'participants.userId': userId,
        }).catch(() => {});
      } else {
        await Battle.deleteMany({
          type: '1v1',
          status: 'waiting',
          'participants.userId': userId,
        }).catch(() => {});
      }
      return NextResponse.json({ success: true, status: 'cancelled' } satisfies MatchmakingResponse);
    }

    if (action === 'enqueue') {
      // Purge expired waiting tickets and any previous unstarted ticket from this user
      await Promise.all([
        Battle.deleteMany({ type: '1v1', status: 'waiting', createdAt: { $lt: staleCutoff } }),
        Battle.deleteMany({ type: '1v1', status: 'waiting', 'participants.userId': userId }),
      ]);

      // 1. Atomically claim an existing waiting REAL user playing the same mode & difficulty
      const matched = await Battle.findOneAndUpdate(
        {
          type: '1v1',
          mode: safeMode,
          difficulty: safeDifficulty,
          status: 'waiting',
          'participants.userId': { $ne: userId },
          createdAt: { $gte: staleCutoff },
        },
        {
          $push: {
            participants: {
              userId,
              name: name || 'Student',
              avatar: avatar || '',
              score: 0,
              correctAnswers: 0,
              totalAnswers: 0,
              finished: false,
            },
          },
          $set: {
            status: 'active',
            startTime: new Date(),
          },
        },
        { sort: { createdAt: 1 }, new: true }
      ).lean() as any;

      if (matched && Array.isArray(matched.participants)) {
        const oppPart = matched.participants.find((p: any) => p.userId !== userId && isRealUserId(p.userId));
        if (oppPart) {
          let oppRank = 'Silver';
          let oppLevel = 1;
          try {
            const oppDoc = (await User.findById(oppPart.userId).select('arenaRank level').lean()) as any;
            if (oppDoc) {
              oppRank = oppDoc.arenaRank || 'Silver';
              oppLevel = oppDoc.level || 1;
            }
          } catch {}

          return NextResponse.json({
            success: true,
            status: 'matched_user',
            queueId: matched.roomId,
            duelId: matched.roomId,
            isBotMatch: false,
            mode: matched.mode,
            difficulty: matched.difficulty,
            opponent: {
              userId: oppPart.userId,
              name: oppPart.name || 'Student',
              avatar: oppPart.avatar || '',
              arenaRank: oppRank,
              level: oppLevel,
              isBot: false,
            },
          } satisfies MatchmakingResponse);
        }
      }

      // 2. No waiting real user yet -> place this user in the spin queue
      const newQueueId = `duel-q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await Battle.create({
        roomId: newQueueId,
        type: '1v1',
        mode: safeMode,
        difficulty: safeDifficulty,
        status: 'waiting',
        participants: [
          {
            userId,
            name: name || 'Student',
            avatar: avatar || '',
            score: 0,
            correctAnswers: 0,
            totalAnswers: 0,
            finished: false,
          },
        ],
        createdAt: new Date(),
      });

      return NextResponse.json({
        success: true,
        status: 'searching',
        queueId: newQueueId,
        elapsedSeconds: 0,
        waitLimitSeconds: SPIN_WAIT_LIMIT_SECONDS,
        mode: safeMode,
        difficulty: safeDifficulty,
      } satisfies MatchmakingResponse);
    }

    if (action === 'poll') {
      if (!queueId) {
        return NextResponse.json({ success: false, message: 'queueId required' }, { status: 400 });
      }

      const ticket = (await Battle.findOne({ roomId: queueId }).lean()) as any;
      if (!ticket) {
        return NextResponse.json({
          success: true,
          status: 'matched_bot',
          duelId: null,
          opponent: createRandomBotOpponent(rank, level),
          isBotMatch: true,
          mode: safeMode,
          difficulty: safeDifficulty,
        } satisfies MatchmakingResponse);
      }

      // Check if another real user claimed this ticket!
      if (ticket.status === 'active' && Array.isArray(ticket.participants) && ticket.participants.length >= 2) {
        const oppPart = ticket.participants.find((p: any) => p.userId !== userId && isRealUserId(p.userId));
        if (oppPart) {
          let oppRank = 'Silver';
          let oppLevel = 1;
          try {
            const oppDoc = (await User.findById(oppPart.userId).select('arenaRank level').lean()) as any;
            if (oppDoc) {
              oppRank = oppDoc.arenaRank || 'Silver';
              oppLevel = oppDoc.level || 1;
            }
          } catch {}

          return NextResponse.json({
            success: true,
            status: 'matched_user',
            queueId: ticket.roomId,
            duelId: ticket.roomId,
            isBotMatch: false,
            mode: ticket.mode,
            difficulty: ticket.difficulty,
            opponent: {
              userId: oppPart.userId,
              name: oppPart.name || 'Student',
              avatar: oppPart.avatar || '',
              arenaRank: oppRank,
              level: oppLevel,
              isBot: false,
            },
          } satisfies MatchmakingResponse);
        }
      }

      const elapsedSeconds = Math.floor((Date.now() - new Date(ticket.createdAt).getTime()) / 1000);

      // If no real user joined within the spin wait window, atomically remove waiting ticket & fall back to random bot
      if (elapsedSeconds >= SPIN_WAIT_LIMIT_SECONDS) {
        const removed = await Battle.findOneAndDelete({
          roomId: queueId,
          status: 'waiting',
        }).lean() as any;

        // Edge case: another user claimed it at the exact same millisecond
        if (!removed) {
          const latest = (await Battle.findOne({ roomId: queueId }).lean()) as any;
          if (latest && latest.status === 'active' && latest.participants?.length >= 2) {
            const oppPart = latest.participants.find((p: any) => p.userId !== userId && isRealUserId(p.userId));
            if (oppPart) {
              return NextResponse.json({
                success: true,
                status: 'matched_user',
                queueId: latest.roomId,
                duelId: latest.roomId,
                isBotMatch: false,
                mode: latest.mode,
                difficulty: latest.difficulty,
                opponent: {
                  userId: oppPart.userId,
                  name: oppPart.name || 'Student',
                  avatar: oppPart.avatar || '',
                  arenaRank: 'Silver',
                  level: 1,
                  isBot: false,
                },
              } satisfies MatchmakingResponse);
            }
          }
        }

        return NextResponse.json({
          success: true,
          status: 'matched_bot',
          duelId: null,
          opponent: createRandomBotOpponent(rank, level),
          isBotMatch: true,
          mode: safeMode,
          difficulty: safeDifficulty,
        } satisfies MatchmakingResponse);
      }

      return NextResponse.json({
        success: true,
        status: 'searching',
        queueId: ticket.roomId,
        elapsedSeconds,
        waitLimitSeconds: SPIN_WAIT_LIMIT_SECONDS,
        mode: ticket.mode,
        difficulty: ticket.difficulty,
      } satisfies MatchmakingResponse);
    }

    return NextResponse.json({ success: false, message: 'Invalid action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message }, { status: 500 });
  }
}
