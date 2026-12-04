import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/mongodb";
import Arena3DMatch from "@/models/Arena3DMatch";
import Arena3DRoom from "@/models/Arena3DRoom";
import User from "@/models/User";
import { CHARACTERS_3D } from "@/lib/arena-3d/types";

export const dynamic = "force-dynamic";

const ALLOWED_CHARS = new Set(CHARACTERS_3D.map((c) => c.id));
const ALLOWED_MODES = new Set(["public", "private", "offline"]);

function getMemoryMatches(): any[] {
  const g = globalThis as any;
  if (!Array.isArray(g.__auraArena3DMatchesMemory)) {
    g.__auraArena3DMatchesMemory = [];
  }
  return g.__auraArena3DMatchesMemory;
}

function cleanStr(val: unknown, maxLen = 64, fallback = ""): string {
  if (typeof val !== "string") return fallback;
  return val.replace(/[<>]/g, "").trim().slice(0, maxLen) || fallback;
}

function clampNum(val: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = cleanStr(searchParams.get("userId"), 128);

    // Live public rooms from full-duplex store and Socket.IO 3D service
    const liveStoreRooms: Map<string, any> | undefined = (globalThis as any).__auraArena3DLiveStore?.rooms;
    const socketRoomsMap: Map<string, any> | undefined = (globalThis as any).__auraArena3DRooms;
    const combinedRooms = new Map<string, any>();

    for (const source of [liveStoreRooms, socketRoomsMap]) {
      if (!source) continue;
      for (const r of source.values()) {
        if (!r.isPrivate && (r.status === "waiting" || r.status === "active")) {
          combinedRooms.set(r.roomId, {
            roomId: r.roomId,
            roomCode: r.roomCode,
            hostName: r.hostName || "Host",
            status: r.status,
            playerCount: Array.isArray(r.players) ? r.players.length : 0,
            maxPlayers: r.rules?.maxPlayers || 4,
            teamMode: r.rules?.teamMode || "ffa",
            difficulty: r.rules?.difficulty || "intermediate",
            matchDurationSeconds: r.rules?.matchDurationSeconds || 180,
            spectatorCount: r.spectators?.size || 0,
            inviteLink: r.inviteLink || "",
          });
        }
      }
    }
    const liveRooms = Array.from(combinedRooms.values());

    let history: any[] = [];
    let leaderboard: any[] = [];
    const userStats = {
      matchesPlayed: 0,
      wins: 0,
      draws: 0,
      totalKills: 0,
      totalDamage: 0,
      winRate: 0,
    };

    try {
      await dbConnect();

      const dbLiveRooms = await Arena3DRoom.find({
        isPrivate: false,
        status: { $in: ["waiting", "countdown", "active"] },
        expiresAt: { $gt: new Date() },
      })
        .sort({ createdAt: -1 })
        .limit(15)
        .lean()
        .catch(() => []);

      for (const r of dbLiveRooms as any[]) {
        if (!r?.roomId || combinedRooms.has(r.roomId)) continue;
        const playerCount = Array.isArray(r.players) ? r.players.length : Number(r.playerCount) || 0;
        if (playerCount <= 0) continue;
        combinedRooms.set(r.roomId, {
          roomId: r.roomId,
          roomCode: r.roomCode,
          hostName: r.hostName || "Host",
          status: r.status,
          playerCount,
          maxPlayers: r.rules?.maxPlayers || 4,
          teamMode: r.rules?.teamMode || "ffa",
          difficulty: r.rules?.difficulty || "intermediate",
          matchDurationSeconds: r.rules?.matchDurationSeconds || 180,
          spectatorCount: Array.isArray(r.spectators) ? r.spectators.length : 0,
          inviteLink: r.inviteLink || "",
        });
      }

      if (userId) {
        history = await Arena3DMatch.find({ "participants.userId": userId })
          .sort({ createdAt: -1 })
          .limit(15)
          .lean();
      }

      leaderboard = await Arena3DMatch.aggregate([
        { $unwind: "$participants" },
        { $match: { "participants.isBot": { $ne: true } } },
        {
          $group: {
            _id: "$participants.userId",
            name: { $first: "$participants.name" },
            characterId: { $first: "$participants.characterId" },
            matches: { $sum: 1 },
            kills: { $sum: "$participants.kills" },
            damageDealt: { $sum: "$participants.damageDealt" },
            wins: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$participants.placement", 1] }, { $ne: ["$isDraw", true] }] },
                  1,
                  0,
                ],
              },
            },
          },
        },
        { $sort: { wins: -1, kills: -1, damageDealt: -1 } },
        { $limit: 10 },
      ]);
    } catch (dbErr) {
      console.warn("[Arena 3D API] DB read fallback:", (dbErr as Error)?.message || dbErr);
      const mem = getMemoryMatches();
      if (userId) {
        history = mem.filter((m) => m.participants?.some((p: any) => p.userId === userId)).slice(0, 15);
      }
    }

    if (userId && history.length > 0) {
      for (const match of history) {
        const me = (match.participants || []).find((p: any) => p.userId === userId);
        if (me) {
          userStats.matchesPlayed += 1;
          userStats.totalKills += Number(me.kills) || 0;
          userStats.totalDamage += Number(me.damageDealt) || 0;
          if (match.isDraw) {
            userStats.draws += 1;
          } else if (match.winnerId === me.playerId || (me.placement === 1 && !match.isDraw)) {
            userStats.wins += 1;
          }
        }
      }
      if (userStats.matchesPlayed > 0) {
        userStats.winRate = Math.round((userStats.wins / userStats.matchesPlayed) * 100);
      }
    }

    return NextResponse.json({
      success: true,
      liveRooms,
      history,
      leaderboard,
      userStats,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load 3D Arena telemetry" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON payload" }, { status: 400 });
    }

    const roomId = cleanStr(body?.roomId, 120);
    const roomCode = cleanStr(body?.roomCode, 24);
    const mode = ALLOWED_MODES.has(body?.mode) ? body.mode : "offline";
    const winnerId = body?.winnerId ? cleanStr(body.winnerId, 120) : null;
    const winnerName = body?.winnerName ? cleanStr(body.winnerName, 60) : null;
    const isDraw = Boolean(body?.isDraw);
    const reason = cleanStr(body?.reason, 40, "last_standing");
    const durationSeconds = clampNum(body?.durationSeconds, 0, 3600, 0);
    const rawRankings = Array.isArray(body?.rankings) ? body.rankings.slice(0, 8) : [];

    if (!roomId || rawRankings.length === 0) {
      return NextResponse.json({ success: false, error: "roomId and rankings are required" }, { status: 400 });
    }

    const sanitizedParticipants = rawRankings.map((r: any, idx: number) => ({
      playerId: cleanStr(r?.playerId, 120, `p_${idx}`),
      userId: cleanStr(r?.userId, 120, `u_${idx}`),
      name: cleanStr(r?.name, 40, "Fighter"),
      avatar: cleanStr(r?.avatar, 300, ""),
      characterId: ALLOWED_CHARS.has(r?.characterId) ? r.characterId : "cyber-striker",
      isBot: Boolean(r?.isBot),
      kills: clampNum(r?.kills, 0, 30, 0),
      damageDealt: clampNum(r?.damageDealt, 0, 5000, 0),
      hpRemaining: clampNum(r?.hpRemaining, 0, 300, 0),
      eliminated: Boolean(r?.eliminated),
      placement: clampNum(r?.placement, 1, 8, idx + 1),
      xpGained: clampNum(r?.xpGained, 0, 600, 0),
      coinsGained: clampNum(r?.coinsGained, 0, 300, 0),
    }));

    const matchRecord = {
      roomId,
      roomCode,
      mode,
      status: isDraw ? "draw" : "finished",
      winnerId,
      winnerName,
      isDraw,
      reason,
      durationSeconds,
      participants: sanitizedParticipants,
      createdAt: new Date().toISOString(),
    };

    const mem = getMemoryMatches();
    if (!mem.some((m) => m.roomId === roomId)) {
      mem.unshift(matchRecord);
      if (mem.length > 50) mem.pop();
    }

    let persistedDb = false;
    try {
      await dbConnect();
      const existing = await Arena3DMatch.findOne({ roomId }).lean();
      if (!existing) {
        await Arena3DMatch.create(matchRecord);

        for (const r of sanitizedParticipants) {
          if (r.isBot || !r.userId) continue;
          try {
            let user: any = null;
            if (mongoose.Types.ObjectId.isValid(r.userId)) {
              user = await User.findById(r.userId).catch(() => null);
            }
            if (!user) {
              user = await User.findOne({
                $or: [{ customId: r.userId }, { email: r.userId }],
              }).catch(() => null);
            }
            if (user) {
              user.xp = (user.xp || 0) + r.xpGained;
              user.coins = (user.coins || 0) + r.coinsGained;
              user.arenaPoints = (user.arenaPoints || 0) + (r.placement === 1 && !isDraw ? 25 : 8);
              user.totalBattles = (user.totalBattles || 0) + 1;
              if (isDraw) {
                user.draws = (user.draws || 0) + 1;
              } else if (r.placement === 1) {
                user.wins = (user.wins || 0) + 1;
                user.currentStreak = (user.currentStreak || 0) + 1;
                user.bestStreak = Math.max(user.bestStreak || 0, user.currentStreak);
              } else {
                user.losses = (user.losses || 0) + 1;
                user.currentStreak = 0;
              }
              const totalDecided = (user.wins || 0) + (user.losses || 0);
              user.winRate = totalDecided > 0 ? Math.round(((user.wins || 0) / totalDecided) * 100) : 0;
              user.level = Math.max(1, Math.floor(Math.sqrt(user.xp / 100)) + 1);
              await user.save();
            }
          } catch {}
        }
      }
      persistedDb = true;
    } catch (dbErr) {
      console.warn("[Arena 3D API] DB save fallback to memory:", (dbErr as Error)?.message || dbErr);
    }

    return NextResponse.json({ success: true, saved: true, storage: persistedDb ? "mongodb" : "memory" });
  } catch (err: any) {
    console.warn("[Arena 3D API] Save match exception isolated:", err?.message || err);
    return NextResponse.json({ success: false, error: err?.message || "Failed to save match" }, { status: 500 });
  }
}
