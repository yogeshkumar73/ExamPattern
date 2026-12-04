import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type VoiceMatchMode = "random" | "1v1";

interface QueueEntry {
  userId: string;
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
  name: string;
  avatar: string;
  rank: string;
}

interface MatchedTicket {
  matchId: string;
  roomId: string;
  mode: VoiceMatchMode;
  users: [MatchedParticipant, MatchedParticipant];
  createdAt: number;
}

interface VoiceMatchStore {
  queues: Record<VoiceMatchMode, QueueEntry[]>;
  matches: Map<string, MatchedTicket>;
  userToMatch: Map<string, string>;
}

const QUEUE_STALE_MS = 20_000;
const MATCH_TTL_MS = 3 * 60_000;
const MAX_QUEUE_PER_MODE = 500;

function getStore(): VoiceMatchStore {
  const g = globalThis as typeof globalThis & { __auraVoiceMatchStore?: VoiceMatchStore };
  if (!g.__auraVoiceMatchStore) {
    g.__auraVoiceMatchStore = {
      queues: { random: [], "1v1": [] },
      matches: new Map(),
      userToMatch: new Map(),
    };
  }
  return g.__auraVoiceMatchStore;
}

function cleanStr(val: unknown, maxLen = 64, fallback = ""): string {
  if (typeof val !== "string") return fallback;
  return val.replace(/[<>]/g, "").trim().slice(0, maxLen) || fallback;
}

function normalizeMode(raw: unknown): VoiceMatchMode {
  return raw === "1v1" ? "1v1" : "random";
}

function pruneStore(store: VoiceMatchStore, now = Date.now()) {
  for (const m of ["random", "1v1"] as const) {
    store.queues[m] = store.queues[m].filter((entry) => now - entry.lastSeen < QUEUE_STALE_MS);
  }
  for (const [matchId, ticket] of store.matches.entries()) {
    if (now - ticket.createdAt > MATCH_TTL_MS) {
      store.matches.delete(matchId);
      for (const u of ticket.users) {
        if (store.userToMatch.get(u.userId) === matchId) {
          store.userToMatch.delete(u.userId);
        }
      }
    }
  }
}

function removeFromAllQueues(store: VoiceMatchStore, userId: string) {
  store.queues.random = store.queues.random.filter((e) => e.userId !== userId);
  store.queues["1v1"] = store.queues["1v1"].filter((e) => e.userId !== userId);
}

function clearUserMatch(store: VoiceMatchStore, userId: string) {
  const existingMatchId = store.userToMatch.get(userId);
  if (!existingMatchId) return;
  store.userToMatch.delete(userId);
  const ticket = store.matches.get(existingMatchId);
  if (ticket) {
    for (const u of ticket.users) {
      if (store.userToMatch.get(u.userId) === existingMatchId) {
        store.userToMatch.delete(u.userId);
      }
    }
    store.matches.delete(existingMatchId);
  }
}

function findPartnerFor(
  queue: QueueEntry[],
  userId: string,
  excludeUserId?: string
): { partnerIdx: number; entry: QueueEntry } | null {
  // Prefer someone who isn't the immediately skipped partner
  const preferredIdx = queue.findIndex(
    (e) => e.userId !== userId && (!excludeUserId || e.userId !== excludeUserId) && e.excludeUserId !== userId
  );
  if (preferredIdx !== -1) {
    return { partnerIdx: preferredIdx, entry: queue[preferredIdx] };
  }
  // Fallback: anyone else in queue
  const anyIdx = queue.findIndex((e) => e.userId !== userId);
  if (anyIdx !== -1) {
    return { partnerIdx: anyIdx, entry: queue[anyIdx] };
  }
  return null;
}

export async function GET() {
  try {
    const store = getStore();
    pruneStore(store);
    return NextResponse.json(
      {
        success: true,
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
    if (!userId) {
      return NextResponse.json({ success: false, error: "userId is required" }, { status: 400 });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`voice_match:${userId}:${ip}`, 40, 10_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many matchmaking requests. Please wait a moment.", retryAfter: rl.resetIn },
        { status: 429 }
      );
    }

    const mode = normalizeMode(body.mode);
    const name = cleanStr(body.name, 48, "Student");
    const avatar = cleanStr(body.avatar, 320, "");
    const rank = cleanStr(body.rank, 32, "Unranked");
    const excludeUserId = cleanStr(body.excludeUserId, 128, "");

    const store = getStore();
    const now = Date.now();
    pruneStore(store, now);

    if (action === "cancel") {
      removeFromAllQueues(store, userId);
      clearUserMatch(store, userId);
      return NextResponse.json({
        success: true,
        status: "cancelled",
        queues: {
          random: store.queues.random.length,
          "1v1": store.queues["1v1"].length,
        },
      });
    }

    if (action === "enqueue") {
      // Clean previous queue/match state for this caller
      removeFromAllQueues(store, userId);
      clearUserMatch(store, userId);

      const queue = store.queues[mode];
      const matchCandidate = findPartnerFor(queue, userId, excludeUserId);

      if (matchCandidate) {
        const [partner] = queue.splice(matchCandidate.partnerIdx, 1);
        const prefix = mode === "1v1" ? "voice_1v1" : "voice_rand";
        const matchId = `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const roomId = matchId;

        const selfUser: MatchedParticipant = { userId, name, avatar, rank };
        const partnerUser: MatchedParticipant = {
          userId: partner.userId,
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
        store.userToMatch.set(partnerUser.userId, matchId);
        store.userToMatch.set(selfUser.userId, matchId);

        return NextResponse.json({
          success: true,
          status: "matched",
          mode,
          matchId,
          roomId,
          partner: partnerUser,
          queues: {
            random: store.queues.random.length,
            "1v1": store.queues["1v1"].length,
          },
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
        queues: {
          random: store.queues.random.length,
          "1v1": store.queues["1v1"].length,
        },
      });
    }

    if (action === "poll") {
      const existingMatchId = store.userToMatch.get(userId);
      if (existingMatchId) {
        const ticket = store.matches.get(existingMatchId);
        if (ticket) {
          const partner = ticket.users.find((u) => u.userId !== userId) || ticket.users[0];
          return NextResponse.json({
            success: true,
            status: "matched",
            mode: ticket.mode,
            matchId: ticket.matchId,
            roomId: ticket.roomId,
            partner,
            queues: {
              random: store.queues.random.length,
              "1v1": store.queues["1v1"].length,
            },
          });
        }
        store.userToMatch.delete(userId);
      }

      const queue = store.queues[mode];
      const existingIdx = queue.findIndex((e) => e.userId === userId);
      if (existingIdx !== -1) {
        queue[existingIdx].lastSeen = now;
        const matchCandidate = findPartnerFor(queue, userId, queue[existingIdx].excludeUserId);
        if (matchCandidate) {
          const partnerEntry = matchCandidate.entry;
          // Remove both self and partner safely by userId
          store.queues[mode] = queue.filter((e) => e.userId !== userId && e.userId !== partnerEntry.userId);
          const prefix = mode === "1v1" ? "voice_1v1" : "voice_rand";
          const matchId = `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          const roomId = matchId;

          const selfUser: MatchedParticipant = { userId, name, avatar, rank };
          const partnerUser: MatchedParticipant = {
            userId: partnerEntry.userId,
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
          store.userToMatch.set(partnerUser.userId, matchId);
          store.userToMatch.set(selfUser.userId, matchId);

          return NextResponse.json({
            success: true,
            status: "matched",
            mode,
            matchId,
            roomId,
            partner: partnerUser,
            queues: {
              random: store.queues.random.length,
              "1v1": store.queues["1v1"].length,
            },
          });
        }

        return NextResponse.json({
          success: true,
          status: "waiting",
          mode,
          queuePosition: existingIdx + 1,
          queues: {
            random: store.queues.random.length,
            "1v1": store.queues["1v1"].length,
          },
        });
      }

      return NextResponse.json({
        success: true,
        status: "expired",
        mode,
        queues: {
          random: store.queues.random.length,
          "1v1": store.queues["1v1"].length,
        },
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
