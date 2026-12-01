import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/mongodb";
import CustomArenaRoom from "@/models/CustomArenaRoom";
import { failureLogger } from "@/lib/services/failure-logger";
import type {
  ClashRoomActionPayload,
  ClashRoomData,
  ClashTeam,
  ClashParticipant,
} from "@/lib/types/custom-room";

export const dynamic = "force-dynamic";

// In-memory fallback if MongoDB is in offline mode
const memoryRooms = new Map<string, any>();

const AUTO_REMOVE_GRACE_MS = 45_000; // 45s grace for multi-user players to view final results before hard purge
const STALE_WAITING_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours for unstarted abandoned lobbies

function isRealUserId(id?: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  const trimmed = id.trim().toLowerCase();
  if (!trimmed) return false;
  if (
    trimmed === "guest" ||
    trimmed === "anonymous" ||
    trimmed === "host-student" ||
    trimmed === "system" ||
    trimmed === "ai-bot" ||
    trimmed.startsWith("bot-") ||
    trimmed.includes("bot_")
  ) {
    return false;
  }
  return true;
}

function normalizeTeam(raw?: string | null, matchType?: string): ClashTeam {
  if (raw === "alpha" || raw === "Team Alpha") return "Team Alpha";
  if (raw === "beta" || raw === "Team Beta") return "Team Beta";
  if (matchType === "team") return "Team Alpha";
  return "Solo";
}

function computeTeamScores(participants: any[] = []) {
  const alphaScore = participants
    .filter((p: any) => p.team === "Team Alpha" || p.team === "alpha")
    .reduce((sum: number, p: any) => sum + (Number(p.score) || 0), 0);
  const betaScore = participants
    .filter((p: any) => p.team === "Team Beta" || p.team === "beta")
    .reduce((sum: number, p: any) => sum + (Number(p.score) || 0), 0);

  return {
    alpha: alphaScore,
    beta: betaScore,
    "Team Alpha": alphaScore,
    "Team Beta": betaScore,
  };
}

function sanitizeRoomForClient(room: any, viewerUserId?: string | null, isListSummary = false): ClashRoomData {
  const plain = typeof room?.toObject === "function" ? room.toObject() : { ...room };
  const isViewerHost = Boolean(viewerUserId && plain.hostId === viewerUserId);
  const isCompleted = plain.status === "completed";

  // Strip question answers before match completes (and strip full questions in browse summaries to save bandwidth)
  const sanitizedQuestions = isListSummary
    ? (plain.questions || []).map((q: any) => ({ id: q.id, type: q.type, points: q.points || 10, question: "" }))
    : (plain.questions || []).map((q: any) => {
        if (isCompleted) return q;
        const { correctIndex, correctOption, modelAnswer, keywords, explanation, ...safeQ } = q;
        return safeQ;
      });

  // Isolate per-user answers: other players only see public standings (score/accuracy/team/finished), not each other's raw answers
  const sanitizedParticipants: ClashParticipant[] = (plain.participants || []).map((p: any) => ({
    userId: p.userId,
    name: p.name,
    avatar: p.avatar || "",
    team: normalizeTeam(p.team, plain.matchType),
    score: Number(p.score) || 0,
    accuracy: Number(p.accuracy) || 0,
    speedSeconds: Number(p.speedSeconds) || 0,
    finished: Boolean(p.finished),
    isHost: p.userId === plain.hostId || Boolean(p.isHost),
    acknowledgedResults: Boolean(p.acknowledgedResults),
    joinedAt: p.joinedAt,
    answers: viewerUserId && p.userId === viewerUserId ? (p.answers || []) : [],
  }));

  const rawTeamScores = computeTeamScores(sanitizedParticipants);

  return {
    _id: plain._id ? String(plain._id) : undefined,
    roomId: plain.roomId,
    roomCode: plain.roomCode,
    isPrivate: Boolean(plain.isPrivate),
    hasPassword: Boolean(plain.password),
    ...(isViewerHost ? { password: plain.password || "" } : {}),
    title: plain.title,
    hostId: plain.hostId,
    hostName: plain.hostName,
    hostAvatar: plain.hostAvatar || "",
    matchType: plain.matchType || "open",
    examFormat: plain.examFormat || "mcqs",
    documentSource: plain.documentSource || "text",
    documentName: plain.documentName || "Study Notes",
    ...(isListSummary ? {} : { documentContent: plain.documentContent || "" }),
    maxPlayers: Number(plain.maxPlayers) || 4,
    questionCount: Number(plain.questionCount) || sanitizedQuestions.length,
    timeLimitSeconds: Number(plain.timeLimitSeconds) || 600,
    timeLimitMinutes: Math.max(1, Math.round((Number(plain.timeLimitSeconds) || 600) / 60)),
    prizeCoins: Number(plain.prizeCoins) || 0,
    prizeBadge: plain.prizeBadge || "Clash Champion",
    hostDebited: Boolean(plain.hostDebited),
    prizeDistributed: Boolean(plain.prizeDistributed),
    scoresAwarded: Boolean(plain.scoresAwarded),
    status: plain.status || "waiting",
    questions: sanitizedQuestions,
    participants: sanitizedParticipants,
    teamScores: rawTeamScores,
    winnerTeam: plain.winnerTeam || null,
    winnerUser: plain.winnerUser,
    createdAt: plain.createdAt,
    startedAt: plain.startedAt,
    expiresAt: plain.expiresAt,
    completedAt: plain.completedAt,
  };
}

function computeTextSimilarity(studentAnswer: string, modelAnswer: string, keywords: string[] = []): { score: number; similarity: number; isCorrect: boolean; feedback: string } {
  if (!studentAnswer || !studentAnswer.trim()) {
    return { score: 0, similarity: 0, isCorrect: false, feedback: "No answer provided." };
  }
  const cleanStudent = studentAnswer.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const cleanModel = modelAnswer.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

  const studentSet = new Set(cleanStudent);
  const modelSet = new Set(cleanModel);

  let matchCount = 0;
  for (const word of studentSet) {
    if (modelSet.has(word)) matchCount++;
  }

  const keywordMatches = (keywords || []).filter((kw) =>
    studentAnswer.toLowerCase().includes(kw.toLowerCase())
  );

  const overlapRatio = matchCount / Math.max(1, modelSet.size);
  const keywordRatio = keywords.length > 0 ? keywordMatches.length / keywords.length : overlapRatio;
  const similarity = Math.min(1, Math.round((overlapRatio * 0.5 + keywordRatio * 0.5) * 100) / 100);

  const isCorrect = similarity >= 0.5;
  const score = Math.round(similarity * 10);
  let feedback = "Good explanation matching core concepts.";
  if (similarity < 0.3) feedback = "Answer missing key principles from source document.";
  else if (similarity < 0.6) feedback = "Partially correct with partial keyword coverage.";

  return { score, similarity, isCorrect, feedback };
}

function cleanDocumentText(content: string): string {
  if (!content) return "";
  let text = content;
  if (text.includes("%PDF") || text.includes("/Filter") || text.includes("endstream")) {
    text = text
      .replace(/%PDF-[\s\S]*?stream/g, " ")
      .replace(/endstream[\s\S]*?stream/g, " ")
      .replace(/xref[\s\S]*?%%EOF/g, " ")
      .replace(/[^\x20-\x7E\t\r\n]/g, " ");
  }
  return text.replace(/\s+/g, " ").trim();
}

function generateLocalQuestions(content: string, count: number, format: string) {
  const cleaned = cleanDocumentText(content);
  const sentences = cleaned
    .split(/[.\n;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);

  const defaults = [
    "Machine learning algorithms utilize gradient descent to optimize parameter weights across dimensional hyperplanes.",
    "Database normalization prevents redundant anomalies and ensures referential integrity across relation tables.",
    "Dynamic programming decomposes complex recursive problems into overlapping subproblems with memoization.",
    "Newton's third law states that for every action force, there is an equal and opposite reaction force.",
    "Object-oriented encapsulation bundles state and operations within objects to prevent unauthorized direct state mutation.",
  ];

  const pool = sentences.length >= count ? sentences : [...sentences, ...defaults];
  const list = [];
  const permutations = [
    [0, 1, 2, 3],
    [1, 0, 3, 2],
    [2, 3, 0, 1],
    [3, 2, 1, 0],
  ];

  for (let i = 0; i < count; i++) {
    const raw = pool[i % pool.length];
    const words = raw.split(/\s+/).filter((w) => w.length > 3 && /^[a-zA-Z]+$/.test(w));
    const key = words[0] || "Architecture Component";
    const isWritten = format === "written" || (format === "mixed" && i % 2 === 1);

    if (isWritten) {
      list.push({
        id: `cq-${i + 1}-${Date.now().toString(36)}`,
        question: `Explain the fundamental concept and architecture of: "${raw.slice(0, 80)}..."`,
        type: "written",
        modelAnswer: raw,
        keywords: words.slice(0, 5),
        explanation: `Model answer from document: ${raw}`,
        points: 10,
      });
    } else {
      const correctOption = raw;
      const altSentence = pool[(i + 1) % pool.length];
      const distractor1 =
        pool.length > 1
          ? `Requires substituting ${key} with: ${altSentence.slice(0, 65)}.`
          : `Directly conflicts with ${key} causing exponential divergence under load.`;
      const distractor2 = `Applies strictly in static non-deterministic environments with zero network latency.`;
      const distractor3 = `A deprecated legacy standard superseded by autonomous decentralized pipelines.`;

      const rawOptions = [correctOption, distractor1, distractor2, distractor3];
      const perm = permutations[i % permutations.length];
      const shuffledOptions = perm.map((idx) => rawOptions[idx]);
      const correctIdx = perm.indexOf(0);

      list.push({
        id: `cq-${i + 1}-${Date.now().toString(36)}`,
        question: `According to the uploaded material, which statement accurately describes ${key}?`,
        type: "mcq",
        options: shuffledOptions,
        correctIndex: correctIdx,
        correctOption: correctIdx,
        explanation: `Document reference: ${raw}`,
        points: 10,
      });
    }
  }
  return list;
}

/**
 * Isolated per-user score & prize awarding.
 * Must only be called after atomically locking `scoresAwarded: true` on the room.
 */
async function awardParticipantScoresAndPrize(room: any) {
  if (!room) return;
  try {
    const User = (await import("@/models/User")).default;
    const { createNotification } = await import("@/lib/services/notificationService");

    const participants = (room.participants || []).filter((p: any) => isRealUserId(p.userId));
    if (participants.length === 0) return;

    const sorted = [...participants].sort((a: any, b: any) => {
      const diff = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (diff !== 0) return diff;
      return (Number(b.accuracy) || 0) - (Number(a.accuracy) || 0);
    });

    const topParticipant = sorted[0];
    const coinsToAward = Number(room.prizeCoins || 0);
    const badge = room.prizeBadge || "Clash Champion";

    // Award EVERY real participant their own isolated earned score
    for (const part of sorted) {
      let userDoc = null;
      if (mongoose.isValidObjectId(part.userId)) {
        userDoc = await User.findById(part.userId);
      }
      if (!userDoc) {
        userDoc = await User.findOne({ customId: part.userId });
      }
      if (!userDoc) continue;

      const earnedScore = Math.max(0, Number(part.score) || 0);
      const isWinner = part.userId === topParticipant?.userId;
      const correctCount = Array.isArray(part.answers)
        ? part.answers.filter((a: any) => a.isCorrect).length
        : 0;
      const attemptedCount = Array.isArray(part.answers) ? part.answers.length : 0;

      userDoc.xp = (userDoc.xp || 0) + earnedScore;
      userDoc.points = (userDoc.points || 0) + earnedScore;
      userDoc.arenaPoints = (userDoc.arenaPoints || 0) + earnedScore;
      userDoc.totalBattles = (userDoc.totalBattles || 0) + 1;
      userDoc.totalCorrect = (userDoc.totalCorrect || 0) + correctCount;
      userDoc.totalAttempted = (userDoc.totalAttempted || 0) + attemptedCount;

      if (isWinner) {
        userDoc.wins = (userDoc.wins || 0) + 1;
        if (coinsToAward > 0) {
          userDoc.coins = (userDoc.coins || 0) + coinsToAward;
          userDoc.points = (userDoc.points || 0) + coinsToAward;
        }
        if (!Array.isArray(userDoc.badges)) userDoc.badges = [];
        if (badge && !userDoc.badges.includes(badge)) {
          userDoc.badges.push(badge);
        }
      } else {
        userDoc.losses = (userDoc.losses || 0) + 1;
      }

      if (!Array.isArray(userDoc.battleHistory)) userDoc.battleHistory = [];
      userDoc.battleHistory.unshift({
        mode: "study-clash",
        difficulty: room.examFormat || "mcqs",
        result: isWinner ? "win" : "loss",
        opponentName: room.title || "Study Clash",
        xpGained: earnedScore,
        score: earnedScore,
        roomId: room.roomId,
        playedAt: new Date(),
      });
      if (userDoc.battleHistory.length > 50) {
        userDoc.battleHistory = userDoc.battleHistory.slice(0, 50);
      }

      await userDoc.save();

      if (isWinner && coinsToAward > 0) {
        await createNotification({
          userId: String(userDoc._id),
          recipientEmail: userDoc.email,
          senderId: room.hostId || "arena",
          senderName: room.hostName || "Study Clash",
          title: `🏆 Clash Champion! Won ${coinsToAward} Coins & "${badge}" Badge`,
          message: `Congratulations ${part.name}! You scored Rank #1 with ${earnedScore} pts in "${room.title}"! ${coinsToAward} Prize Coins + ${earnedScore} Score XP have been credited to your account.`,
          category: "achievement",
          priority: "high",
          actionUrl: "/?step=arena",
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn("Failed to award clash scores/prize:", err);
  }
}

async function finalizeAndMaybeRemoveRoom(room: any, forceDeleteIfSingle = true) {
  const now = new Date();
  const participants = (room.participants || []).filter((p: any) => isRealUserId(p.userId));
  const teamScores = computeTeamScores(participants);
  const alphaScore = teamScores.alpha;
  const betaScore = teamScores.beta;
  const winnerTeam = alphaScore >= betaScore ? "Team Alpha" : "Team Beta";
  const topUser = [...participants].sort((a: any, b: any) => (b.score || 0) - (a.score || 0))[0];
  const winnerUser = topUser
    ? { userId: topUser.userId, name: topUser.name, score: topUser.score || 0 }
    : undefined;

  const autoDeleteAt = new Date(now.getTime() + AUTO_REMOVE_GRACE_MS);
  let finalizedRoom: any = room;

  try {
    // Atomically lock completion + score/prize distribution so concurrent players never double-credit
    const locked = await CustomArenaRoom.findOneAndUpdate(
      { roomId: room.roomId, scoresAwarded: { $ne: true } },
      {
        $set: {
          status: "completed",
          completedAt: now,
          autoDeleteAt,
          teamScores,
          winnerTeam,
          ...(winnerUser ? { winnerUser } : {}),
          scoresAwarded: true,
          prizeDistributed: true,
        },
      },
      { new: true }
    );

    if (locked) {
      finalizedRoom = locked;
      await awardParticipantScoresAndPrize(locked);
    } else {
      const existing = await CustomArenaRoom.findOne({ roomId: room.roomId }).lean();
      if (existing) finalizedRoom = existing;
    }

    // Automatically remove immediately when single-player or all participants finished/acknowledged
    if (forceDeleteIfSingle && participants.length <= 1) {
      await CustomArenaRoom.deleteOne({ roomId: room.roomId }).catch(() => {});
      memoryRooms.delete(room.roomId);
      return finalizedRoom;
    }
  } catch (_) {
    // Offline fallback
    if (!room.scoresAwarded) {
      room.status = "completed";
      room.completedAt = now;
      room.autoDeleteAt = autoDeleteAt;
      room.teamScores = teamScores;
      room.winnerTeam = winnerTeam;
      if (winnerUser) room.winnerUser = winnerUser;
      room.scoresAwarded = true;
      room.prizeDistributed = true;
    }
    finalizedRoom = room;
    if (forceDeleteIfSingle && participants.length <= 1) {
      memoryRooms.delete(room.roomId);
      return finalizedRoom;
    }
  }

  memoryRooms.set(room.roomId, finalizedRoom);
  return finalizedRoom;
}

/**
 * Purge completed, expired, and legacy bot rooms automatically so live room lists stay clean.
 */
async function purgeExpiredAndCompletedRooms() {
  const now = new Date();
  const staleWaitingCutoff = new Date(now.getTime() - STALE_WAITING_TTL_MS);
  const completedGraceCutoff = new Date(now.getTime() - AUTO_REMOVE_GRACE_MS);

  // Clean in-memory rooms
  for (const [id, r] of memoryRooms.entries()) {
    const isBotRoom = !isRealUserId(r.hostId);
    const isCompletedPastGrace =
      r.status === "completed" &&
      ((r.autoDeleteAt && new Date(r.autoDeleteAt) <= now) ||
        (r.completedAt && new Date(r.completedAt) <= completedGraceCutoff));
    const isExpired =
      r.status === "expired" ||
      (r.status === "playing" && r.expiresAt && new Date(r.expiresAt).getTime() + AUTO_REMOVE_GRACE_MS < now.getTime()) ||
      (r.status === "waiting" && r.createdAt && new Date(r.createdAt) < staleWaitingCutoff);

    if (isBotRoom || isCompletedPastGrace || isExpired) {
      memoryRooms.delete(id);
    }
  }

  try {
    await CustomArenaRoom.deleteMany({
      $or: [
        { hostId: { $regex: /^(bot-|guest$|anonymous$|host-student$)/i } },
        { status: "expired" },
        { status: "completed", autoDeleteAt: { $lte: now } },
        { status: "completed", completedAt: { $lte: completedGraceCutoff } },
        { status: "completed", completedAt: { $exists: false } },
        { status: "waiting", createdAt: { $lt: staleWaitingCutoff } },
        { status: "playing", expiresAt: { $lt: completedGraceCutoff } },
      ],
    }).catch(() => {});
  } catch (_) {}
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const roomId = searchParams.get("roomId");
    const roomCode = searchParams.get("roomCode");
    const type = searchParams.get("type"); // 'public' | 'user'
    const viewerUserId = searchParams.get("userId");

    try {
      await dbConnect();
      await purgeExpiredAndCompletedRooms();
    } catch (_) {}

    // Find specific room
    if (roomId || roomCode) {
      let room: any = null;
      try {
        room = await CustomArenaRoom.findOne(roomId ? { roomId } : { roomCode });
      } catch (_) {}

      if (!room && roomId) {
        room = memoryRooms.get(roomId);
      }
      if (!room && roomCode) {
        room = Array.from(memoryRooms.values()).find((r) => r.roomCode === roomCode);
      }

      if (!room) {
        return NextResponse.json({ success: false, message: "Room not found or already completed." }, { status: 404 });
      }

      // Auto-complete if playing timer expired
      if (
        (room.status === "playing" || room.status === "in_progress") &&
        room.expiresAt &&
        new Date(room.expiresAt).getTime() <= Date.now()
      ) {
        room = await finalizeAndMaybeRemoveRoom(room, false);
      }

      return NextResponse.json({
        success: true,
        room: sanitizeRoomForClient(room, viewerUserId, false),
      });
    }

    // List ONLY live active rooms (waiting / playing) created by real users — NEVER completed or bot rooms
    const filter: Record<string, any> = {
      status: { $in: ["waiting", "playing", "in_progress"] },
      hostId: { $not: /^(bot-|guest$|anonymous$|host-student$)/i },
    };
    if (type === "public") {
      filter.isPrivate = false;
    }

    let liveRooms: any[] = [];
    try {
      liveRooms = await CustomArenaRoom.find(filter).sort({ createdAt: -1 }).limit(30).lean();
    } catch (_) {}

    if (liveRooms.length === 0) {
      liveRooms = Array.from(memoryRooms.values()).filter(
        (r) =>
          isRealUserId(r.hostId) &&
          (r.status === "waiting" || r.status === "playing" || r.status === "in_progress") &&
          (type !== "public" || !r.isPrivate)
      );
    }

    const sanitizedList = liveRooms.map((r) => sanitizeRoomForClient(r, viewerUserId, true));
    return NextResponse.json({ success: true, rooms: sanitizedList });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const title = String(body.title || "Custom Study Clash").trim().slice(0, 100);
    const hostId = String(body.hostId || body.userId || "").trim();
    const hostName = String(body.hostName || body.userName || "Host Student").trim().slice(0, 60);
    const hostAvatar = String(body.hostAvatar || body.userAvatar || "");
    const isPrivate = Boolean(body.isPrivate ?? false);
    const password = String(body.password || "").trim();
    const matchType = body.matchType || "open";
    const examFormat = body.examFormat || "mcqs";
    const documentSource = body.documentSource || body.documentType || "text";
    const documentName = String(body.documentName || "Study Material").slice(0, 120);
    const documentContent = String(body.documentContent || "");
    const maxPlayers = Number(body.maxPlayers || 4);
    const questionCount = Number(body.questionCount || 5);
    const timeLimitSeconds = body.timeLimitSeconds || (body.timeLimitMinutes ? Number(body.timeLimitMinutes) * 60 : 600);

    // Enforce real user only (no bot / guest / anonymous rooms)
    if (!isRealUserId(hostId)) {
      return NextResponse.json(
        { success: false, message: "Only real logged-in users can create a Study Clash room." },
        { status: 401 }
      );
    }

    if (isPrivate && !password) {
      return NextResponse.json(
        { success: false, message: "Private rooms require a squad password." },
        { status: 400 }
      );
    }

    const roomId = `room-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const roomCode = `CLASH-${Math.floor(1000 + Math.random() * 9000)}`;
    const qCount = Math.max(2, Math.min(20, questionCount || 5));
    const format = examFormat || "mcqs";
    const docText = documentContent.trim() || "Core academic principles of problem solving and analytical thinking.";

    let questions: any[] = [];
    try {
      const pyRes = await fetch("http://localhost:8001/api/custom-exam/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentText: docText,
          questionCount: qCount,
          examFormat: format,
          subject: title || "Custom Clash",
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (pyRes.ok) {
        const pyData = await pyRes.json();
        if (Array.isArray(pyData.questions) && pyData.questions.length > 0) {
          questions = pyData.questions;
        }
      }
    } catch (_) {}

    if (questions.length === 0) {
      questions = generateLocalQuestions(docText, qCount, format);
    }

    const initialParticipant: ClashParticipant = {
      userId: hostId,
      name: hostName,
      avatar: hostAvatar,
      team: matchType === "team" ? "Team Alpha" : "Solo",
      score: 0,
      answers: [],
      accuracy: 0,
      speedSeconds: 0,
      finished: false,
      isHost: true,
      acknowledgedResults: false,
      joinedAt: new Date(),
    };

    const prizeCoins = Math.max(0, Number(body.prizeCoins ?? 100));
    const prizeBadge = String(body.prizeBadge || "Clash Champion").slice(0, 60);
    let hostDebited = false;

    try {
      await dbConnect();
      const User = (await import("@/models/User")).default;

      let hostUser = null;
      if (mongoose.isValidObjectId(hostId)) {
        hostUser = await User.findById(hostId);
      }
      if (!hostUser && (body.hostEmail || body.email)) {
        hostUser = await User.findOne({ email: body.hostEmail || body.email });
      }
      if (!hostUser) {
        hostUser = await User.findOne({ customId: hostId });
      }

      if (hostUser && prizeCoins > 0) {
        if ((hostUser.coins || 0) >= prizeCoins) {
          hostUser.coins -= prizeCoins;
        } else {
          const remainder = prizeCoins - (hostUser.coins || 0);
          hostUser.coins = 0;
          hostUser.points = Math.max(0, (hostUser.points || 0) - remainder);
        }
        await hostUser.save();
        hostDebited = true;
      }
    } catch (userDebitErr) {
      console.warn("Could not debit host user coins:", userDebitErr);
    }

    const roomData = {
      roomId,
      roomCode,
      password: isPrivate ? password : "",
      isPrivate,
      title: title || "Custom Study Clash",
      hostId,
      hostName,
      hostAvatar,
      matchType: matchType || "open",
      examFormat: format,
      documentSource: documentSource || "text",
      documentName: documentName || "Study Notes",
      documentContent: docText,
      maxPlayers: Math.max(2, Math.min(30, maxPlayers || 4)),
      questionCount: questions.length,
      timeLimitSeconds: Math.max(60, timeLimitSeconds || 300),
      prizeCoins,
      prizeBadge,
      hostDebited,
      prizeDistributed: false,
      scoresAwarded: false,
      status: "waiting",
      questions,
      participants: [initialParticipant],
      teamScores: { alpha: 0, beta: 0, "Team Alpha": 0, "Team Beta": 0 },
      createdAt: new Date(),
    };

    // If room is public, notify other real users
    if (!isPrivate) {
      try {
        const { createNotification } = await import("@/lib/services/notificationService");
        const User = (await import("@/models/User")).default;
        const otherUsers = await User.find({
          _id: mongoose.isValidObjectId(hostId) ? { $ne: hostId } : { $exists: true },
          email: { $ne: body.hostEmail || body.email || "" },
        })
          .limit(20)
          .select("_id email name")
          .lean();

        for (const u of otherUsers) {
          createNotification({
            userId: String(u._id),
            recipientEmail: u.email,
            senderId: hostId,
            senderName: hostName,
            title: `📢 Live Study Clash Room: ${title}`,
            message: `${hostName} opened a public practice clash on "${title}"! Code: ${roomCode}. Join live now without password! Prize Pool: ${prizeCoins} Coins + "${prizeBadge}" Badge!`,
            category: "battle_challenge",
            priority: "high",
            actionUrl: `/?step=arena&tab=clash&roomCode=${roomCode}&isPublic=true`,
          }).catch(() => {});
        }
      } catch (broadcastErr) {
        console.warn("Public clash broadcast error:", broadcastErr);
      }
    }

    try {
      await dbConnect();
      const created = await CustomArenaRoom.create(roomData);
      return NextResponse.json({
        success: true,
        room: sanitizeRoomForClient(created, hostId, false),
      });
    } catch (dbErr) {
      memoryRooms.set(roomId, roomData);
      return NextResponse.json({
        success: true,
        room: sanitizeRoomForClient(roomData, hostId, false),
        mode: "offline",
      });
    }
  } catch (err: any) {
    failureLogger.recordFailure({
      endpoint: "/api/arena/custom-room",
      method: "POST",
      statusCode: 500,
      errorMessage: err.message || "Failed to create custom clash room",
      latencyMs: 75,
      service: "rag-custom-exam",
    });
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body: ClashRoomActionPayload = await req.json();
    const action = body.action;
    const roomId = body.roomId;
    const userId = String(body.userId || "").trim();
    const name = String(body.name || body.userName || "Student").trim().slice(0, 60);
    const avatar = String(body.avatar || body.userAvatar || "");
    const password = String(body.password || "");
    const team = body.team;
    const updates = body.updates;
    const questionId = body.questionId;
    const studentAnswer = body.studentAnswer !== undefined ? body.studentAnswer : body.answer;
    const timeTaken = body.timeTaken;
    const roomCode = body.roomCode || body.code;

    if (!roomId && !roomCode) {
      return NextResponse.json({ success: false, message: "roomId or roomCode required." }, { status: 400 });
    }

    if (!isRealUserId(userId)) {
      return NextResponse.json(
        { success: false, message: "Valid logged-in userId is required." },
        { status: 401 }
      );
    }

    let dbAvailable = false;
    try {
      await dbConnect();
      dbAvailable = true;
    } catch (_) {}

    const searchFilter = roomId ? { roomId } : { roomCode };
    let room: any = null;
    if (dbAvailable) {
      try {
        room = await CustomArenaRoom.findOne(searchFilter).lean();
      } catch (_) {}
    }

    if (!room) {
      room = roomId
        ? memoryRooms.get(roomId)
        : Array.from(memoryRooms.values()).find((r) => r.roomCode === roomCode);
    }

    if (!room) {
      return NextResponse.json({ success: false, message: "Room not found." }, { status: 404 });
    }

    const effectiveRoomId = room.roomId;

    // 1. UPDATE RULES & TIMING (Host Only)
    if (action === "update_rules") {
      if (room.hostId !== userId) {
        return NextResponse.json({ success: false, message: "Only the host can modify match rules and timing." }, { status: 403 });
      }

      const patch: Record<string, any> = {};
      if (updates) {
        if (updates.title) patch.title = updates.title;
        if (updates.timeLimitSeconds) patch.timeLimitSeconds = Number(updates.timeLimitSeconds);
        if (updates.maxPlayers) patch.maxPlayers = Number(updates.maxPlayers);
        if (updates.isPrivate !== undefined) patch.isPrivate = Boolean(updates.isPrivate);
        if (updates.password !== undefined) patch.password = String(updates.password);
        if (updates.matchType) patch.matchType = updates.matchType;
      }

      if (dbAvailable) {
        const updated = await CustomArenaRoom.findOneAndUpdate(
          { roomId: effectiveRoomId },
          { $set: patch },
          { new: true }
        ).lean();
        if (updated) room = updated;
      } else {
        Object.assign(room, patch);
        memoryRooms.set(effectiveRoomId, room);
      }

      return NextResponse.json({
        success: true,
        message: "Rules updated successfully.",
        room: sanitizeRoomForClient(room, userId, false),
      });
    }

    // 2. JOIN ROOM (Atomic multi-user safe, password check for private rooms)
    if (action === "join") {
      if (room.status === "completed" || room.status === "expired") {
        return NextResponse.json({ success: false, message: "This competition has already finished." }, { status: 400 });
      }

      const alreadyJoined = (room.participants || []).some((p: any) => p.userId === userId);

      if (!alreadyJoined && room.isPrivate && room.password && room.password !== password) {
        return NextResponse.json({ success: false, message: "Incorrect squad password." }, { status: 401 });
      }

      if (!alreadyJoined) {
        if ((room.participants || []).length >= room.maxPlayers) {
          return NextResponse.json({ success: false, message: "Room is already full." }, { status: 400 });
        }

        const assignedTeam: ClashTeam = team
          ? normalizeTeam(team, room.matchType)
          : room.matchType === "team"
          ? room.participants.length % 2 === 0
            ? "Team Alpha"
            : "Team Beta"
          : "Solo";

        const newParticipant: ClashParticipant = {
          userId,
          name: name || "Student",
          avatar,
          team: assignedTeam,
          score: 0,
          answers: [],
          accuracy: 0,
          speedSeconds: 0,
          finished: false,
          isHost: room.hostId === userId,
          acknowledgedResults: false,
          joinedAt: new Date(),
        };

        if (dbAvailable) {
          const updated = await CustomArenaRoom.findOneAndUpdate(
            {
              roomId: effectiveRoomId,
              status: { $in: ["waiting", "playing", "in_progress"] },
              "participants.userId": { $ne: userId },
              $expr: { $lt: [{ $size: "$participants" }, "$maxPlayers"] },
            },
            { $push: { participants: newParticipant } },
            { new: true }
          ).lean();

          if (!updated) {
            // Either someone joined concurrently or room filled up; re-fetch to check
            const latest = await CustomArenaRoom.findOne({ roomId: effectiveRoomId }).lean();
            if (latest && (latest.participants || []).some((p: any) => p.userId === userId)) {
              room = latest;
            } else {
              return NextResponse.json({ success: false, message: "Room is full or no longer accepting players." }, { status: 400 });
            }
          } else {
            room = updated;
          }
        } else {
          room.participants.push(newParticipant);
          memoryRooms.set(effectiveRoomId, room);
        }
      }

      return NextResponse.json({
        success: true,
        message: "Joined room successfully.",
        room: sanitizeRoomForClient(room, userId, false),
      });
    }

    // 3. CHANGE TEAM (Atomic per-user update)
    if (action === "change_team") {
      const normalized = normalizeTeam(team, "team");
      if (dbAvailable) {
        const updated = await CustomArenaRoom.findOneAndUpdate(
          { roomId: effectiveRoomId },
          { $set: { "participants.$[p].team": normalized } },
          { arrayFilters: [{ "p.userId": userId }], new: true }
        ).lean();
        if (updated) room = updated;
      } else {
        const p = room.participants.find((item: any) => item.userId === userId);
        if (p) p.team = normalized;
        memoryRooms.set(effectiveRoomId, room);
      }
      return NextResponse.json({ success: true, room: sanitizeRoomForClient(room, userId, false) });
    }

    // 4. START MATCH (Host Only)
    if (action === "start") {
      if (room.hostId !== userId) {
        return NextResponse.json({ success: false, message: "Only the host can start the clash." }, { status: 403 });
      }

      const startedAt = new Date();
      const expiresAt = new Date(startedAt.getTime() + (Number(room.timeLimitSeconds) || 600) * 1000);

      if (dbAvailable) {
        const updated = await CustomArenaRoom.findOneAndUpdate(
          { roomId: effectiveRoomId },
          { $set: { status: "playing", startedAt, expiresAt } },
          { new: true }
        ).lean();
        if (updated) room = updated;
      } else {
        room.status = "playing";
        room.startedAt = startedAt;
        room.expiresAt = expiresAt;
        memoryRooms.set(effectiveRoomId, room);
      }

      return NextResponse.json({
        success: true,
        message: "Match started!",
        room: sanitizeRoomForClient(room, userId, false),
      });
    }

    // 5. SUBMIT ANSWER (Strictly isolated atomic per-user score update)
    if (action === "submit_answer") {
      if (room.status === "completed") {
        return NextResponse.json({
          success: true,
          evaluation: { isCorrect: false, score: 0, similarity: 0, feedback: "Competition already completed." },
          room: sanitizeRoomForClient(room, userId, false),
        });
      }

      const participant = (room.participants || []).find((item: any) => item.userId === userId);
      if (!participant) {
        return NextResponse.json({ success: false, message: "Participant not found in this room." }, { status: 404 });
      }

      const q = (room.questions || []).find((item: any) => item.id === questionId);
      if (!q) {
        return NextResponse.json({ success: false, message: "Question not found." }, { status: 404 });
      }

      let isCorrect = false;
      let pointsEarned = 0;
      let similarityScore = 0;
      let feedback = "";

      if (q.type === "mcq") {
        const correctTarget = q.correctIndex !== undefined ? q.correctIndex : q.correctOption;
        isCorrect = studentAnswer !== "" && Number(studentAnswer) === Number(correctTarget);
        pointsEarned = isCorrect ? (q.points || 10) : 0;
        feedback = isCorrect
          ? "Correct answer!"
          : `Incorrect. Correct option was #${(Number(correctTarget) || 0) + 1}.`;
        similarityScore = isCorrect ? 1.0 : 0.0;
      } else {
        try {
          const pyRes = await fetch("http://localhost:8001/api/custom-exam/evaluate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              studentAnswer: String(studentAnswer || ""),
              modelAnswer: q.modelAnswer || "",
              keywords: q.keywords || [],
              maxPoints: q.points || 10,
            }),
            signal: AbortSignal.timeout(3000),
          });
          if (pyRes.ok) {
            const pyData = await pyRes.json();
            pointsEarned = pyData.score || 0;
            similarityScore = pyData.similarity || 0;
            isCorrect = pyData.isCorrect ?? pyData.percentage >= 60;
            feedback = pyData.feedback || "Evaluated by Python ML Engine.";
          } else {
            throw new Error("Python eval non-200");
          }
        } catch (_) {
          const localEval = computeTextSimilarity(String(studentAnswer || ""), q.modelAnswer || "", q.keywords || []);
          pointsEarned = localEval.score;
          similarityScore = localEval.similarity;
          isCorrect = localEval.isCorrect;
          feedback = localEval.feedback;
        }
      }

      // Compute ONLY this user's isolated updated answers, score, accuracy, and finished flag
      const prevAnswers = Array.isArray(participant.answers) ? [...participant.answers] : [];
      const existingIdx = prevAnswers.findIndex((a: any) => a.questionId === questionId);
      const answerEntry = {
        questionId,
        studentAnswer,
        isCorrect,
        score: pointsEarned,
        similarity: similarityScore,
        feedback,
      };
      if (existingIdx >= 0) {
        prevAnswers[existingIdx] = answerEntry;
      } else {
        prevAnswers.push(answerEntry);
      }

      const totalScore = prevAnswers.reduce((acc: number, curr: any) => acc + (Number(curr.score) || 0), 0);
      const correctCount = prevAnswers.filter((a: any) => a.isCorrect).length;
      const accuracy = Math.round((correctCount / Math.max(1, prevAnswers.length)) * 100);
      const isUserFinished = prevAnswers.length >= (room.questions || []).length;

      if (dbAvailable) {
        // Atomic positional update on ONLY this user's slot — zero interference with concurrent players
        const updated = await CustomArenaRoom.findOneAndUpdate(
          { roomId: effectiveRoomId },
          {
            $set: {
              "participants.$[p].answers": prevAnswers,
              "participants.$[p].score": totalScore,
              "participants.$[p].accuracy": accuracy,
              "participants.$[p].finished": isUserFinished,
              ...(timeTaken ? { "participants.$[p].speedSeconds": Number(timeTaken) } : {}),
            },
          },
          { arrayFilters: [{ "p.userId": userId }], new: true }
        ).lean();

        if (updated) {
          room = updated;
          const updatedTeamScores = computeTeamScores(room.participants || []);
          await CustomArenaRoom.updateOne(
            { roomId: effectiveRoomId },
            { $set: { teamScores: updatedTeamScores } }
          ).catch(() => {});
          room.teamScores = updatedTeamScores;
        }
      } else {
        participant.answers = prevAnswers;
        participant.score = totalScore;
        participant.accuracy = accuracy;
        participant.finished = isUserFinished;
        if (timeTaken) participant.speedSeconds = Number(timeTaken);
        room.teamScores = computeTeamScores(room.participants || []);
        memoryRooms.set(effectiveRoomId, room);
      }

      const allFinished =
        (room.participants || []).length > 0 &&
        (room.participants || []).every((part: any) => Boolean(part.finished));

      if (allFinished) {
        room = await finalizeAndMaybeRemoveRoom(room, true);
      }

      return NextResponse.json({
        success: true,
        evaluation: { isCorrect, score: pointsEarned, similarity: similarityScore, feedback },
        participant: (room.participants || []).find((p: any) => p.userId === userId),
        room: sanitizeRoomForClient(room, userId, false),
      });
    }

    // 6. FINISH / END MATCH
    if (action === "finish" || action === "end_match") {
      if (dbAvailable) {
        const updated = await CustomArenaRoom.findOneAndUpdate(
          { roomId: effectiveRoomId },
          { $set: { "participants.$[p].finished": true } },
          { arrayFilters: [{ "p.userId": userId }], new: true }
        ).lean();
        if (updated) room = updated;
      } else {
        const p = (room.participants || []).find((item: any) => item.userId === userId);
        if (p) p.finished = true;
        memoryRooms.set(effectiveRoomId, room);
      }

      const allFinished =
        (room.participants || []).length > 0 &&
        (room.participants || []).every((part: any) => Boolean(part.finished));
      const isExpired = Boolean(room.expiresAt && new Date(room.expiresAt).getTime() <= Date.now());
      const isHostEnding = action === "end_match" && room.hostId === userId;

      if (allFinished || isExpired || isHostEnding || (room.participants || []).length <= 1) {
        room = await finalizeAndMaybeRemoveRoom(room, true);
      }

      return NextResponse.json({
        success: true,
        room: sanitizeRoomForClient(room, userId, false),
      });
    }

    // 7. ACKNOWLEDGE RESULTS & CLEAN UP COMPLETED ROOM
    if (action === "ack_results") {
      if (dbAvailable) {
        const updated = await CustomArenaRoom.findOneAndUpdate(
          { roomId: effectiveRoomId },
          { $set: { "participants.$[p].acknowledgedResults": true } },
          { arrayFilters: [{ "p.userId": userId }], new: true }
        ).lean();
        if (updated && updated.status === "completed") {
          const allAcked = (updated.participants || []).every((p: any) => p.acknowledgedResults);
          if (allAcked || updated.hostId === userId) {
            await CustomArenaRoom.deleteOne({ roomId: effectiveRoomId }).catch(() => {});
            memoryRooms.delete(effectiveRoomId);
          }
        }
      } else {
        const p = (room.participants || []).find((item: any) => item.userId === userId);
        if (p) p.acknowledgedResults = true;
        if (room.status === "completed") {
          const allAcked = (room.participants || []).every((part: any) => part.acknowledgedResults);
          if (allAcked || room.hostId === userId) {
            memoryRooms.delete(effectiveRoomId);
          }
        }
      }

      return NextResponse.json({ success: true, removed: true });
    }

    return NextResponse.json({ success: false, message: "Unknown action." }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const roomId = searchParams.get("roomId");
    const userId = searchParams.get("userId");

    if (!roomId || !userId) {
      return NextResponse.json({ success: false, message: "roomId and userId required." }, { status: 400 });
    }

    try {
      await dbConnect();
      const room = await CustomArenaRoom.findOne({ roomId });
      if (room && room.hostId !== userId) {
        return NextResponse.json({ success: false, message: "Only the host can delete the room." }, { status: 403 });
      }

      // Refund host if room was canceled before match completed/distributed
      if (room && room.hostDebited && !room.prizeDistributed && (room.prizeCoins || 0) > 0) {
        const User = (await import("@/models/User")).default;
        let hostUser = null;
        if (mongoose.isValidObjectId(room.hostId)) {
          hostUser = await User.findById(room.hostId);
        }
        if (hostUser) {
          hostUser.coins = (hostUser.coins || 0) + Number(room.prizeCoins);
          await hostUser.save();
        }
      }

      await CustomArenaRoom.deleteOne({ roomId });
    } catch (_) {}

    memoryRooms.delete(roomId);
    return NextResponse.json({ success: true, message: "Room deleted successfully." });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
