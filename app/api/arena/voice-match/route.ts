import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/mongodb";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type VoiceMatchMode = "random" | "1v1";

interface QueueEntry {
  userId: string;
  peerId: string;
  name: string;
  avatar: string;
  rank: string;
  mode: VoiceMatchMode;
  excludeUserId?: string;
  enqueuedAt: number;
  lastSeen: number;
}

interface MatchedParticipant {
  userId: string;
  peerId: string;
  name: string;
  avatar: string;
  rank: string;
}

interface MatchedTicket {
  matchId: string;
  roomId: string;
  mode: VoiceMatchMode;
  users: [MatchedParticipant, MatchedParticipant];
  userIds?: string[];
  peerIds?: string[];
  createdAt: number;
}

interface VoiceMatchStore {
  queues: Record<VoiceMatchMode, QueueEntry[]>;
  matches: Map<string, MatchedTicket>;
  peerToMatch: Map<string, string>;
  fastApiDownUntil: number;
}

const FASTAPI_BASE_URL = (process.env.BATTLE_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
const QUEUE_STALE_MS = 20_000;
const MATCH_TTL_MS = 3 * 60_000;
const MAX_QUEUE_PER_MODE = 500;
const QUEUE_COLLECTION = "arena_voice_match_queue";
const MATCH_COLLECTION = "arena_voice_matches";

function getStore(): VoiceMatchStore {
  const g = globalThis as typeof globalThis & { __auraVoiceMatchStore?: VoiceMatchStore };
  if (!g.__auraVoiceMatchStore) {
    g.__auraVoiceMatchStore = {
      queues: { random: [], "1v1": [] },
      matches: new Map(),
      peerToMatch: new Map(),
      fastApiDownUntil: 0,
    };
  }
  if (!g.__auraVoiceMatchStore.peerToMatch) {
    g.__auraVoiceMatchStore.peerToMatch = new Map();
  }
  return g.__auraVoiceMatchStore;
}

async function tryFastApiMatch(path: string, init?: RequestInit): Promise<Response | null> {
  const store = getStore();
  if (Date.now() < store.fastApiDownUntil) return null;
  try {
    const res = await fetch(`${FASTAPI_BASE_URL}${path}`, {
      ...init,
      signal: AbortSignal.timeout(12000),
    });
    if (res.status >= 500) return null;
    store.fastApiDownUntil = 0;
    return res;
  } catch {
    store.fastApiDownUntil = Date.now() + 2_000;
    return null;
  }
}

async function getDb() {
  try {
    const mongoose = await dbConnect();
    return mongoose?.connection?.db || null;
  } catch {
    return null;
  }
}

function cleanStr(val: unknown, maxLen = 64, fallback = ""): string {
  if (typeof val !== "string") return fallback;
  return val.replace(/[<>]/g, "").trim().slice(0, maxLen) || fallback;
}

function normalizeMode(raw: unknown): VoiceMatchMode {
  return raw === "1v1" ? "1v1" : "random";
}

function unwrapFindAndModify<T>(res: any): T | null {
  if (!res) return null;
  if (typeof res === "object" && "value" in res) return (res.value as T) || null;
  return res as T;
}

function pruneStore(store: VoiceMatchStore, now = Date.now()) {
  for (const m of ["random", "1v1"] as const) {
    store.queues[m] = store.queues[m].filter((entry) => now - entry.lastSeen < QUEUE_STALE_MS);
  }
  for (const [matchId, ticket] of store.matches.entries()) {
    if (now - ticket.createdAt > MATCH_TTL_MS) {
      store.matches.delete(matchId);
      for (const u of ticket.users) {
        const key = u.peerId || u.userId;
        if (store.peerToMatch.get(key) === matchId) {
          store.peerToMatch.delete(key);
        }
      }
    }
  }
}

function removeFromAllQueues(store: VoiceMatchStore, peerId: string) {
  store.queues.random = store.queues.random.filter((e) => e.peerId !== peerId);
  store.queues["1v1"] = store.queues["1v1"].filter((e) => e.peerId !== peerId);
}

function clearPeerMatch(store: VoiceMatchStore, peerId: string) {
  const existingMatchId = store.peerToMatch.get(peerId);
  if (!existingMatchId) return;
  store.peerToMatch.delete(peerId);
  const ticket = store.matches.get(existingMatchId);
  if (ticket) {
    for (const u of ticket.users) {
      const key = u.peerId || u.userId;
      if (store.peerToMatch.get(key) === existingMatchId) {
        store.peerToMatch.delete(key);
      }
    }
    store.matches.delete(existingMatchId);
  }
}

function findPartnerFor(
  queue: QueueEntry[],
  userId: string,
  peerId: string,
  excludeUserId?: string
): { partnerIdx: number; entry: QueueEntry } | null {
  // 1. Prefer another user who isn't skipped
  const preferredIdx = queue.findIndex(
    (e) =>
      e.peerId !== peerId &&
      e.userId !== userId &&
      (!excludeUserId || e.userId !== excludeUserId) &&
      e.excludeUserId !== userId
  );
  if (preferredIdx !== -1) {
    return { partnerIdx: preferredIdx, entry: queue[preferredIdx] };
  }
  // 2. Any other userId
  const otherUserIdx = queue.findIndex((e) => e.peerId !== peerId && e.userId !== userId);
  if (otherUserIdx !== -1) {
    return { partnerIdx: otherUserIdx, entry: queue[otherUserIdx] };
  }
  // 3. Distinct browser tab (peerId !== userId) when testing across 2 tabs on same account
  if (peerId !== userId) {
    const anyTabIdx = queue.findIndex((e) => e.peerId !== peerId);
    if (anyTabIdx !== -1) {
      return { partnerIdx: anyTabIdx, entry: queue[anyTabIdx] };
    }
  }
  return null;
}

async function pruneDb(db: any, now = Date.now()) {
  await Promise.all([
    db.collection(QUEUE_COLLECTION).deleteMany({ lastSeen: { $lt: now - QUEUE_STALE_MS } }),
    db.collection(MATCH_COLLECTION).deleteMany({ createdAt: { $lt: now - MATCH_TTL_MS } }),
  ]);
}

async function getDbCounts(db: any) {
  const [randomCount, oneVOneCount, activeMatches] = await Promise.all([
    db.collection(QUEUE_COLLECTION).countDocuments({ mode: "random" }),
    db.collection(QUEUE_COLLECTION).countDocuments({ mode: "1v1" }),
    db.collection(MATCH_COLLECTION).countDocuments({}),
  ]);
  return {
    queues: { random: randomCount, "1v1": oneVOneCount },
    activeMatches,
  };
}

async function claimDbPartner(
  db: any,
  mode: VoiceMatchMode,
  userId: string,
  peerId: string,
  excludeUserId: string,
  now: number
): Promise<QueueEntry | null> {
  const queueCol = db.collection(QUEUE_COLLECTION);
  const minSeen = now - QUEUE_STALE_MS;

  const excludedIds = excludeUserId ? [userId, excludeUserId] : [userId];
  const preferredRes = await queueCol.findOneAndDelete(
    {
      mode,
      peerId: { $ne: peerId },
      userId: { $nin: excludedIds },
      excludeUserId: { $ne: userId },
      lastSeen: { $gte: minSeen },
    },
    { sort: { enqueuedAt: 1 } }
  );
  const preferred = unwrapFindAndModify<QueueEntry>(preferredRes);
  if (preferred) return preferred;

  const otherUserRes = await queueCol.findOneAndDelete(
    {
      mode,
      peerId: { $ne: peerId },
      userId: { $ne: userId },
      lastSeen: { $gte: minSeen },
    },
    { sort: { enqueuedAt: 1 } }
  );
  const otherUser = unwrapFindAndModify<QueueEntry>(otherUserRes);
  if (otherUser) return otherUser;

  if (peerId !== userId) {
    const tabRes = await queueCol.findOneAndDelete(
      {
        mode,
        peerId: { $ne: peerId },
        lastSeen: { $gte: minSeen },
      },
      { sort: { enqueuedAt: 1 } }
    );
    return unwrapFindAndModify<QueueEntry>(tabRes);
  }

  return null;
}

export async function GET() {
  try {
    const fastRes = await tryFastApiMatch("/api/v1/voice/match");
    if (fastRes?.ok) {
      const data = await fastRes.json().catch(() => null);
      if (data?.success) {
        return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store", "X-Protocol": "FastAPI-HTTP2" } });
      }
    }

    const now = Date.now();
    const db = await getDb();
    if (db) {
      await pruneDb(db, now);
      const { queues, activeMatches } = await getDbCounts(db);
      return NextResponse.json(
        { success: true, protocol: "HTTP2-Mesh", queues, activeMatches },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const store = getStore();
    pruneStore(store, now);
    return NextResponse.json(
      {
        success: true,
        protocol: "HTTP2-Mesh",
        queues: {
          random: store.queues.random.length,
          "1v1": store.queues["1v1"].length,
        },
        activeMatches: store.matches.size,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to read voice matchmaking queues" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
    }

    const action = cleanStr(body.action, 24);
    const userId = cleanStr(body.userId, 128);
    const peerId = cleanStr(body.peerId, 128) || userId;
    if (!userId) {
      return NextResponse.json({ success: false, error: "userId is required" }, { status: 400 });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`voice_match:${peerId}:${ip}`, 60, 10_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many matchmaking requests. Please wait a moment.", retryAfter: rl.resetIn },
        { status: 429 }
      );
    }

    const fastRes = await tryFastApiMatch("/api/v1/voice/match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (fastRes?.ok) {
      const data = await fastRes.json().catch(() => null);
      if (data?.success) {
        return NextResponse.json(data, { headers: { "X-Protocol": "FastAPI-HTTP2" } });
      }
    }

    const mode = normalizeMode(body.mode);
    const name = cleanStr(body.name, 48, "Student");
    const avatar = cleanStr(body.avatar, 320, "");
    const rank = cleanStr(body.rank, 32, "Unranked");
    const excludeUserId = cleanStr(body.excludeUserId, 128, "");
    const now = Date.now();

    const db = await getDb();
    if (db) {
      await pruneDb(db, now);
      const queueCol = db.collection(QUEUE_COLLECTION);
      const matchCol = db.collection(MATCH_COLLECTION);

      if (action === "cancel") {
        await Promise.all([
          queueCol.deleteMany({ $or: [{ peerId }, { userId }] }),
          matchCol.deleteMany({ $or: [{ peerIds: peerId }, { userIds: userId }] }),
        ]);
        const { queues } = await getDbCounts(db);
        return NextResponse.json({ success: true, protocol: "HTTP2-Mesh", status: "cancelled", queues });
      }

      if (action === "enqueue") {
        await Promise.all([
          queueCol.deleteMany({ peerId }),
          matchCol.deleteMany({ peerIds: peerId }),
        ]);

        const partner = await claimDbPartner(db, mode, userId, peerId, excludeUserId, now);
        if (partner) {
          const prefix = mode === "1v1" ? "voice_1v1" : "voice_rand";
          const matchId = `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          const roomId = matchId;
          const selfUser: MatchedParticipant = { userId, peerId, name, avatar, rank };
          const partnerUser: MatchedParticipant = {
            userId: partner.userId,
            peerId: partner.peerId || partner.userId,
            name: partner.name,
            avatar: partner.avatar,
            rank: partner.rank,
          };

          await matchCol.insertOne({
            matchId,
            roomId,
            mode,
            users: [partnerUser, selfUser],
            userIds: [partnerUser.userId, selfUser.userId],
            peerIds: [partnerUser.peerId, selfUser.peerId],
            createdAt: now,
          });

          const { queues } = await getDbCounts(db);
          return NextResponse.json({
            success: true,
            protocol: "HTTP2-Mesh",
            status: "matched",
            mode,
            matchId,
            roomId,
            partner: partnerUser,
            queues,
          });
        }

        const currentModeCount = await queueCol.countDocuments({ mode });
        if (currentModeCount >= MAX_QUEUE_PER_MODE) {
          return NextResponse.json(
            { success: false, error: "Voice matchmaking queue is currently busy. Please retry shortly." },
            { status: 503 }
          );
        }

        await queueCol.insertOne({
          userId,
          peerId,
          name,
          avatar,
          rank,
          mode,
          excludeUserId: excludeUserId || undefined,
          enqueuedAt: now,
          lastSeen: now,
        });

        const { queues } = await getDbCounts(db);
        return NextResponse.json({
          success: true,
          protocol: "HTTP2-Mesh",
          status: "waiting",
          mode,
          queuePosition: currentModeCount + 1,
          queues,
        });
      }

      if (action === "poll") {
        let existingMatch = await matchCol.findOne({ peerIds: peerId }, { sort: { createdAt: -1 } });
        if (!existingMatch) {
          existingMatch = await matchCol.findOne({ userIds: userId }, { sort: { createdAt: -1 } });
        }
        if (existingMatch && Array.isArray(existingMatch.users)) {
          const partner =
            existingMatch.users.find((u: MatchedParticipant) => (u.peerId || u.userId) !== peerId) ||
            existingMatch.users.find((u: MatchedParticipant) => u.userId !== userId) ||
            existingMatch.users[0];
          const { queues } = await getDbCounts(db);
          return NextResponse.json({
            success: true,
            protocol: "HTTP2-Mesh",
            status: "matched",
            mode: existingMatch.mode,
            matchId: existingMatch.matchId,
            roomId: existingMatch.roomId,
            partner,
            queues,
          });
        }

        const updatedSelfRes = await queueCol.findOneAndUpdate(
          { mode, peerId },
          { $set: { lastSeen: now, name, avatar, rank } },
          { returnDocument: "after" }
        );
        const selfEntry = unwrapFindAndModify<QueueEntry>(updatedSelfRes);

        if (selfEntry) {
          const partner = await claimDbPartner(db, mode, userId, peerId, selfEntry.excludeUserId || "", now);
          if (partner) {
            await queueCol.deleteMany({ peerId });
            const prefix = mode === "1v1" ? "voice_1v1" : "voice_rand";
            const matchId = `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
            const roomId = matchId;
            const selfUser: MatchedParticipant = { userId, peerId, name, avatar, rank };
            const partnerUser: MatchedParticipant = {
              userId: partner.userId,
              peerId: partner.peerId || partner.userId,
              name: partner.name,
              avatar: partner.avatar,
              rank: partner.rank,
            };

            await matchCol.insertOne({
              matchId,
              roomId,
              mode,
              users: [partnerUser, selfUser],
              userIds: [partnerUser.userId, selfUser.userId],
              peerIds: [partnerUser.peerId, selfUser.peerId],
              createdAt: now,
            });

            const { queues } = await getDbCounts(db);
            return NextResponse.json({
              success: true,
              protocol: "HTTP2-Mesh",
              status: "matched",
              mode,
              matchId,
              roomId,
              partner: partnerUser,
              queues,
            });
          }

          const { queues } = await getDbCounts(db);
          return NextResponse.json({
            success: true,
            protocol: "HTTP2-Mesh",
            status: "waiting",
            mode,
            queuePosition: 1,
            queues,
          });
        }

        const { queues } = await getDbCounts(db);
        return NextResponse.json({
          success: true,
          protocol: "HTTP2-Mesh",
          status: "expired",
          mode,
          queues,
        });
      }

      return NextResponse.json({ success: false, error: "Unknown voice match action" }, { status: 400 });
    }

    // ── Offline In-Memory Fallback ────────────────────────────────────────────
    const store = getStore();
    pruneStore(store, now);

    if (action === "cancel") {
      removeFromAllQueues(store, peerId);
      clearPeerMatch(store, peerId);
      return NextResponse.json({
        success: true,
        status: "cancelled",
        queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
      });
    }

    if (action === "enqueue") {
      removeFromAllQueues(store, peerId);
      clearPeerMatch(store, peerId);

      const queue = store.queues[mode];
      const matchCandidate = findPartnerFor(queue, userId, peerId, excludeUserId);

      if (matchCandidate) {
        const [partner] = queue.splice(matchCandidate.partnerIdx, 1);
        const prefix = mode === "1v1" ? "voice_1v1" : "voice_rand";
        const matchId = `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const roomId = matchId;

        const selfUser: MatchedParticipant = { userId, peerId, name, avatar, rank };
        const partnerUser: MatchedParticipant = {
          userId: partner.userId,
          peerId: partner.peerId,
          name: partner.name,
          avatar: partner.avatar,
          rank: partner.rank,
        };

        const ticket: MatchedTicket = {
          matchId,
          roomId,
          mode,
          users: [partnerUser, selfUser],
          createdAt: now,
        };

        store.matches.set(matchId, ticket);
        store.peerToMatch.set(partnerUser.peerId, matchId);
        store.peerToMatch.set(selfUser.peerId, matchId);

        return NextResponse.json({
          success: true,
          status: "matched",
          mode,
          matchId,
          roomId,
          partner: partnerUser,
          queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
        });
      }

      if (queue.length >= MAX_QUEUE_PER_MODE) {
        return NextResponse.json(
          { success: false, error: "Voice matchmaking queue is currently busy. Please retry shortly." },
          { status: 503 }
        );
      }

      queue.push({
        userId,
        peerId,
        name,
        avatar,
        rank,
        mode,
        excludeUserId: excludeUserId || undefined,
        enqueuedAt: now,
        lastSeen: now,
      });

      return NextResponse.json({
        success: true,
        status: "waiting",
        mode,
        queuePosition: queue.length,
        queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
      });
    }

    if (action === "poll") {
      const existingMatchId = store.peerToMatch.get(peerId);
      if (existingMatchId) {
        const ticket = store.matches.get(existingMatchId);
        if (ticket) {
          const partner = ticket.users.find((u) => u.peerId !== peerId) || ticket.users[0];
          return NextResponse.json({
            success: true,
            status: "matched",
            mode: ticket.mode,
            matchId: ticket.matchId,
            roomId: ticket.roomId,
            partner,
            queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
          });
        }
        store.peerToMatch.delete(peerId);
      }

      const queue = store.queues[mode];
      const existingIdx = queue.findIndex((e) => e.peerId === peerId);
      if (existingIdx !== -1) {
        queue[existingIdx].lastSeen = now;
        const matchCandidate = findPartnerFor(queue, userId, peerId, queue[existingIdx].excludeUserId);
        if (matchCandidate) {
          const partnerEntry = matchCandidate.entry;
          store.queues[mode] = queue.filter((e) => e.peerId !== peerId && e.peerId !== partnerEntry.peerId);
          const prefix = mode === "1v1" ? "voice_1v1" : "voice_rand";
          const matchId = `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          const roomId = matchId;

          const selfUser: MatchedParticipant = { userId, peerId, name, avatar, rank };
          const partnerUser: MatchedParticipant = {
            userId: partnerEntry.userId,
            peerId: partnerEntry.peerId,
            name: partnerEntry.name,
            avatar: partnerEntry.avatar,
            rank: partnerEntry.rank,
          };

          const ticket: MatchedTicket = {
            matchId,
            roomId,
            mode,
            users: [partnerUser, selfUser],
            createdAt: now,
          };

          store.matches.set(matchId, ticket);
          store.peerToMatch.set(partnerUser.peerId, matchId);
          store.peerToMatch.set(selfUser.peerId, matchId);

          return NextResponse.json({
            success: true,
            status: "matched",
            mode,
            matchId,
            roomId,
            partner: partnerUser,
            queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
          });
        }

        return NextResponse.json({
          success: true,
          status: "waiting",
          mode,
          queuePosition: existingIdx + 1,
          queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
        });
      }

      return NextResponse.json({
        success: true,
        status: "expired",
        mode,
        queues: { random: store.queues.random.length, "1v1": store.queues["1v1"].length },
      });
    }

    return NextResponse.json({ success: false, error: "Unknown voice match action" }, { status: 400 });
  } catch (err: any) {
    console.error("[Voice Match API]", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Voice matchmaking failed" },
      { status: 500 }
    );
  }
}
