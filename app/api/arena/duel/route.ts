import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/mongodb";
import Battle from "@/models/Battle";

// Fast in-memory duel store with 20-minute expiry (synced with MongoDB Battle for multi-instance serverless)
interface DuelParticipant {
  userId: string;
  name: string;
  avatar: string;
  score: number;
  answered: number;
  correct: number;
  status: "waiting" | "ready" | "playing" | "finished";
  updatedAt: number;
}

interface DuelRoom {
  duelId: string;
  mode: string;
  difficulty: string;
  status: "waiting" | "playing" | "finished" | "expired";
  participants: Record<string, DuelParticipant>;
  createdAt: number;
  updatedAt: number;
  round: number;
}

const SAFE_AVATAR_MAX_CHARS = 32_000;

function sanitizeAvatar(url: unknown): string {
  if (typeof url !== "string") return "";
  return url.length <= SAFE_AVATAR_MAX_CHARS ? url : "";
}

const activeDuels = new Map<string, DuelRoom>();

function isRealUserId(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  const s = id.trim().toLowerCase();
  if (!s) return false;
  return !(s === "guest" || s === "anonymous" || s.startsWith("bot-") || s.startsWith("rival-"));
}

function toDbBattleStatus(status: DuelRoom["status"]): "waiting" | "active" | "finished" | "cancelled" {
  if (status === "playing") return "active";
  if (status === "finished") return "finished";
  if (status === "expired") return "cancelled";
  return "waiting";
}

function cleanExpiredDuels() {
  const now = Date.now();
  for (const [id, room] of activeDuels.entries()) {
    if (now - room.updatedAt > 20 * 60 * 1000) {
      activeDuels.delete(id);
    }
  }
}

async function loadDuelFromDb(duelId: string): Promise<DuelRoom | null> {
  try {
    await dbConnect();
    const battle = (await Battle.findOne({ roomId: duelId }).maxTimeMS(5000).lean()) as any;
    if (!battle) return null;

    const parts: Record<string, DuelParticipant> = {};
    (battle.participants || []).forEach((p: any) => {
      if (!isRealUserId(p.userId)) return;
      parts[p.userId] = {
        userId: p.userId,
        name: p.name || "Student",
        avatar: sanitizeAvatar(p.avatar),
        score: Number(p.score) || 0,
        answered: Number(p.totalAnswers) || 0,
        correct: Number(p.correctAnswers) || 0,
        status: p.finished ? "finished" : battle.status === "waiting" ? "waiting" : "playing",
        updatedAt: Date.now(),
      };
    });

    const mappedStatus: DuelRoom["status"] =
      battle.status === "finished"
        ? "finished"
        : battle.status === "cancelled"
        ? "expired"
        : battle.status === "waiting"
        ? "waiting"
        : "playing";

    const room: DuelRoom = {
      duelId,
      mode: battle.mode || "math",
      difficulty: battle.difficulty || "intermediate",
      status: mappedStatus,
      participants: parts,
      createdAt: battle.createdAt ? new Date(battle.createdAt).getTime() : Date.now(),
      updatedAt: Date.now(),
      round: 1,
    };
    activeDuels.set(duelId, room);
    return room;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const duelId = searchParams.get("duelId");
  const userId = searchParams.get("userId");

  if (!duelId) {
    return NextResponse.json({ error: "duelId required" }, { status: 400 });
  }

  cleanExpiredDuels();

  // Always prefer fresh DB state if available so serverless instances stay synchronized
  let room = (await loadDuelFromDb(duelId)) || activeDuels.get(duelId) || null;

  if (!room) {
    return NextResponse.json({
      success: true,
      exists: false,
      message: "Duel room initializing",
    });
  }

  const now = Date.now();
  const timeElapsed = now - room.createdAt;
  if (room.status === "waiting" && timeElapsed > 60 * 1000) {
    room.status = "expired";
  }

  const allParts = Object.values(room.participants);
  const myParticipant = userId ? room.participants[userId] : null;
  const opponent = allParts.find((p) => p.userId !== userId) || null;

  return NextResponse.json({
    success: true,
    exists: true,
    duelId: room.duelId,
    mode: room.mode,
    difficulty: room.difficulty,
    status: room.status,
    round: room.round,
    me: myParticipant,
    opponent,
    allParticipants: allParts,
    remainingSeconds: Math.max(0, Math.ceil((60000 - timeElapsed) / 1000)),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, duelId, userId, name, avatar, score, answered, correct, status, mode, difficulty } = body;

    if (!duelId || !userId) {
      return NextResponse.json({ error: "duelId and userId required" }, { status: 400 });
    }

    if (!isRealUserId(userId)) {
      return NextResponse.json({ error: "Only real users can participate in live 1v1 duels." }, { status: 401 });
    }

    cleanExpiredDuels();

    const now = Date.now();
    let room = activeDuels.get(duelId) || (await loadDuelFromDb(duelId));

    if (action === "create") {
      const safeAvatar = sanitizeAvatar(avatar);
      room = {
        duelId,
        mode: mode || "math",
        difficulty: difficulty || "intermediate",
        status: "waiting",
        participants: {
          [userId]: {
            userId,
            name: name || "Student",
            avatar: safeAvatar,
            score: 0,
            answered: 0,
            correct: 0,
            status: "waiting",
            updatedAt: now,
          },
        },
        createdAt: now,
        updatedAt: now,
        round: 1,
      };
      activeDuels.set(duelId, room);

      try {
        await dbConnect();
        await Battle.findOneAndUpdate(
          { roomId: duelId },
          {
            $set: {
              roomId: duelId,
              type: "1v1",
              mode: room.mode,
              difficulty: room.difficulty,
              status: "waiting",
              participants: [
                {
                  userId,
                  name: name || "Student",
                  avatar: safeAvatar,
                  score: 0,
                  correctAnswers: 0,
                  totalAnswers: 0,
                  finished: false,
                },
              ],
            },
          },
          { upsert: true }
        );
      } catch (_) {}

      return NextResponse.json({
        success: true,
        duelId: room.duelId,
        mode: room.mode,
        difficulty: room.difficulty,
        status: room.status,
        expiresInSeconds: 60,
      });
    }

    if (action === "cancel" || action === "expire") {
      if (room) {
        room.status = "expired";
        room.updatedAt = now;
      }
      try {
        await dbConnect();
        const Notification = (await import("@/models/Notification")).default;
        await Promise.all([
          Battle.findOneAndUpdate({ roomId: duelId }, { $set: { status: "cancelled", endTime: new Date() } }),
          Notification.deleteMany({ actionUrl: { $regex: duelId } }),
        ]);
      } catch (_) {}

      return NextResponse.json({
        success: true,
        message: "Duel expired or cancelled",
        duelId,
        status: "expired",
      });
    }

    if (!room) {
      room = {
        duelId,
        mode: mode || "math",
        difficulty: difficulty || "intermediate",
        status: "playing",
        participants: {},
        createdAt: now,
        updatedAt: now,
        round: 1,
      };
      activeDuels.set(duelId, room);
    }

    if (action === "join" || action === "sync") {
      if (action === "join" && room.status === "expired") {
        return NextResponse.json(
          { success: false, expired: true, error: "This duel challenge has expired." },
          { status: 410 }
        );
      }

      const existing = room.participants[userId];
      const safeAvatar = sanitizeAvatar(avatar) || existing?.avatar || "";
      const nextParticipant: DuelParticipant = {
        userId,
        name: name || existing?.name || "Student",
        avatar: safeAvatar,
        score: typeof score === "number" ? score : existing?.score || 0,
        answered: typeof answered === "number" ? answered : existing?.answered || 0,
        correct: typeof correct === "number" ? correct : existing?.correct || 0,
        status: status || existing?.status || "playing",
        updatedAt: now,
      };

      room.participants[userId] = nextParticipant;
      room.updatedAt = now;

      if (mode && !room.mode) room.mode = mode;
      if (difficulty && !room.difficulty) room.difficulty = difficulty;

      const allParts = Object.values(room.participants);
      if (allParts.length >= 2 && room.status === "waiting") {
        room.status = "playing";
      }
      const allFinished = allParts.length >= 2 && allParts.every((p) => p.status === "finished");
      if (allFinished) {
        room.status = "finished";
      }

      // Persist ONLY this user's required duel progress fields atomically to MongoDB Battle
      const participantUpdateFields: Record<string, any> = {
        "participants.$[p].score": nextParticipant.score,
        "participants.$[p].totalAnswers": nextParticipant.answered,
        "participants.$[p].correctAnswers": nextParticipant.correct,
        "participants.$[p].finished": nextParticipant.status === "finished",
        status: toDbBattleStatus(room.status),
        ...(room.status === "finished" ? { endTime: new Date() } : {}),
      };
      if (action === "join") {
        participantUpdateFields["participants.$[p].name"] = nextParticipant.name;
        participantUpdateFields["participants.$[p].avatar"] = nextParticipant.avatar;
      }

      try {
        await dbConnect();
        const updatedDb = (await Battle.findOneAndUpdate(
          { roomId: duelId, "participants.userId": userId },
          { $set: participantUpdateFields },
          { arrayFilters: [{ "p.userId": userId }], new: true }
        )
          .maxTimeMS(5000)
          .lean()) as any;

        if (!updatedDb) {
          await Battle.findOneAndUpdate(
            { roomId: duelId },
            {
              $setOnInsert: {
                roomId: duelId,
                type: "1v1",
                mode: room.mode || "math",
                difficulty: room.difficulty || "intermediate",
              },
              $set: {
                status: toDbBattleStatus(room.status),
                ...(room.status === "finished" ? { endTime: new Date() } : {}),
              },
              $push: {
                participants: {
                  userId: nextParticipant.userId,
                  name: nextParticipant.name,
                  avatar: nextParticipant.avatar,
                  score: nextParticipant.score,
                  correctAnswers: nextParticipant.correct,
                  totalAnswers: nextParticipant.answered,
                  finished: nextParticipant.status === "finished",
                },
              },
            },
            { upsert: true }
          );
        } else if (Array.isArray(updatedDb.participants)) {
          // Hydrate latest opponent stats from DB so serverless instances share live progress
          for (const dbP of updatedDb.participants) {
            if (!isRealUserId(dbP.userId) || dbP.userId === userId) continue;
            room.participants[dbP.userId] = {
              userId: dbP.userId,
              name: dbP.name || "Opponent",
              avatar: sanitizeAvatar(dbP.avatar),
              score: Number(dbP.score) || 0,
              answered: Number(dbP.totalAnswers) || 0,
              correct: Number(dbP.correctAnswers) || 0,
              status: dbP.finished ? "finished" : "playing",
              updatedAt: now,
            };
          }
          const refreshedParts = Object.values(room.participants);
          if (refreshedParts.length >= 2 && refreshedParts.every((p) => p.status === "finished")) {
            room.status = "finished";
            await Battle.updateOne({ roomId: duelId }, { $set: { status: "finished", endTime: new Date() } }).catch(() => {});
          }
        }
      } catch (_) {}

      const finalParts = Object.values(room.participants);
      const opponent = finalParts.find((p) => p.userId !== userId) || null;

      return NextResponse.json({
        success: true,
        duelId: room.duelId,
        mode: room.mode,
        difficulty: room.difficulty,
        status: room.status,
        round: room.round,
        opponent,
        allParticipants: finalParts,
      });
    }

    if (action === "rematch") {
      room.round += 1;
      room.status = "playing";
      for (const uid of Object.keys(room.participants)) {
        room.participants[uid].score = 0;
        room.participants[uid].answered = 0;
        room.participants[uid].correct = 0;
        room.participants[uid].status = "playing";
        room.participants[uid].updatedAt = now;
      }
      room.updatedAt = now;

      try {
        await dbConnect();
        await Battle.updateOne(
          { roomId: duelId },
          {
            $set: {
              status: "active",
              endTime: null,
              "participants.$[].score": 0,
              "participants.$[].correctAnswers": 0,
              "participants.$[].totalAnswers": 0,
              "participants.$[].finished": false,
            },
          }
        );
      } catch (_) {}

      return NextResponse.json({
        success: true,
        message: "Rematch initiated",
        duelId,
        round: room.round,
      });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
