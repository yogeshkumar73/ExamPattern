import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/mongodb";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FASTAPI_BASE_URL = (process.env.BATTLE_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
const PEER_STALE_MS = 25_000;
const SIGNAL_STALE_MS = 30_000;
const PEERS_COLLECTION = "arena_voice_peers";
const SIGNALS_COLLECTION = "arena_voice_signals";
const CUSTOM_ROOMS_COLLECTION = "arena_voice_custom_rooms";

interface VoicePeerDTO {
  id: string;
  userId: string;
  name: string;
  avatar: string;
  rank: string;
  isMuted: boolean;
  isSpeaking: boolean;
  speakingLevel: number;
}

interface MemVoiceState {
  rooms: Map<string, Map<string, any>>;
  signals: Map<string, Array<{ fromId: string; type: string; payload: any; createdAt: number }>>;
  customRooms: Map<string, any>;
  listeners: Map<string, (eventName: string, data: any) => void>;
  fastApiDownUntil: number;
}

function getMemState(): MemVoiceState {
  const g = globalThis as typeof globalThis & { __auraFastApiVoiceFallback?: MemVoiceState };
  if (!g.__auraFastApiVoiceFallback) {
    g.__auraFastApiVoiceFallback = {
      rooms: new Map(),
      signals: new Map(),
      customRooms: new Map(),
      listeners: new Map(),
      fastApiDownUntil: 0,
    };
  }
  return g.__auraFastApiVoiceFallback;
}

function mapPeer(p: any): VoicePeerDTO {
  return {
    id: String(p.peerId || p.id || ""),
    userId: String(p.userId || ""),
    name: String(p.name || "Student"),
    avatar: String(p.avatar || ""),
    rank: String(p.rank || "Unranked"),
    isMuted: Boolean(p.isMuted),
    isSpeaking: Boolean(p.isSpeaking),
    speakingLevel: Number(p.speakingLevel) || 0,
  };
}

function safeParseJson(raw: string) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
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

function unwrapDoc<T>(res: any): T | null {
  if (!res) return null;
  if (typeof res === "object" && "value" in res) return (res.value as T) || null;
  return res as T;
}

async function tryFastApiFetch(path: string, init?: RequestInit, timeoutMs = 12000): Promise<Response | null> {
  const mem = getMemState();
  if (Date.now() < mem.fastApiDownUntil) return null;
  try {
    const res = await fetch(`${FASTAPI_BASE_URL}${path}`, {
      ...init,
      signal: init?.signal || AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 500) {
      return null;
    }
    mem.fastApiDownUntil = 0;
    return res;
  } catch {
    // Short circuit briefly if FastAPI service is not running in this environment (e.g. Netlify serverless)
    mem.fastApiDownUntil = Date.now() + 2_000;
    return null;
  }
}

async function popDbSignals(db: any, targetPeerId: string, limit = 30) {
  const col = db.collection(SIGNALS_COLLECTION);
  const cutoff = new Date(Date.now() - SIGNAL_STALE_MS);
  const results: Array<{ fromId: string; type: string; payload: unknown; timestamp: number }> = [];

  for (let i = 0; i < limit; i++) {
    const res = await col.findOneAndDelete({ targetId: targetPeerId }, { sort: { createdAt: 1 } });
    const doc = unwrapDoc<any>(res);
    if (!doc) break;
    if (doc.createdAt && new Date(doc.createdAt) < cutoff) continue;
    results.push({
      fromId: String(doc.fromId || ""),
      type: String(doc.type || ""),
      payload: typeof doc.payload === "string" ? safeParseJson(doc.payload) : doc.payload,
      timestamp: doc.createdAt ? new Date(doc.createdAt).getTime() : Date.now(),
    });
  }
  return results;
}

async function pruneDbVoiceState(db: any) {
  const peerCutoff = new Date(Date.now() - PEER_STALE_MS);
  const sigCutoff = new Date(Date.now() - SIGNAL_STALE_MS);
  await Promise.all([
    db.collection(PEERS_COLLECTION).deleteMany({ updatedAt: { $lt: peerCutoff } }).catch(() => {}),
    db.collection(SIGNALS_COLLECTION).deleteMany({ createdAt: { $lt: sigCutoff } }).catch(() => {}),
  ]);
}

function pruneMemPeers() {
  const mem = getMemState();
  const now = Date.now();
  for (const [rid, pmap] of mem.rooms.entries()) {
    for (const [pid, p] of pmap.entries()) {
      if (!mem.listeners.has(pid) && now - (p._lastSeen || 0) > PEER_STALE_MS) {
        pmap.delete(pid);
        mem.signals.delete(pid);
        for (const [otherPid] of pmap.entries()) {
          mem.listeners.get(otherPid)?.("peer_left", { peerId: pid, peer: mapPeer(p), timestamp: now });
        }
      }
    }
    if (pmap.size === 0) mem.rooms.delete(rid);
  }
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "counts";
    const roomId = searchParams.get("roomId") || "";
    const peerId = searchParams.get("peerId") || "";

    if (action === "counts") {
      const fastRes = await tryFastApiFetch("/api/v1/voice/counts");
      if (fastRes?.ok) {
        const data = await fastRes.json().catch(() => null);
        if (data?.success) {
          return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store", "X-Protocol": "FastAPI-HTTP2" } });
        }
      }

      const db = await getDb();
      const counts: Record<string, number> = {};
      const customRooms: any[] = [];

      if (db) {
        await pruneDbVoiceState(db);
        const [agg, dbRooms] = await Promise.all([
          db.collection(PEERS_COLLECTION).aggregate([{ $group: { _id: "$roomId", count: { $sum: 1 } } }]).toArray(),
          db.collection(CUSTOM_ROOMS_COLLECTION).find({}).limit(30).toArray(),
        ]);
        for (const row of agg) {
          if (row?._id) counts[row._id] = Number(row.count) || 0;
        }
        for (const r of dbRooms) {
          if (r?.id) customRooms.push({ ...r, isCustom: true });
        }
      } else {
        pruneMemPeers();
        const mem = getMemState();
        for (const [rid, pmap] of mem.rooms.entries()) counts[rid] = pmap.size;
        customRooms.push(...mem.customRooms.values());
      }

      return NextResponse.json(
        { success: true, protocol: "HTTP2-Mesh", counts, customRooms },
        { headers: { "Cache-Control": "private, no-store", "X-Protocol": "HTTP2-Mesh" } }
      );
    }

    if (action === "poll") {
      if (!roomId || !peerId) {
        return NextResponse.json({ error: "roomId and peerId are required" }, { status: 400 });
      }

      const fastRes = await tryFastApiFetch(
        `/api/v1/voice/poll?roomId=${encodeURIComponent(roomId)}&peerId=${encodeURIComponent(peerId)}`
      );
      if (fastRes?.ok) {
        const data = await fastRes.json().catch(() => null);
        if (data?.success) {
          return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store", "X-Protocol": "FastAPI-HTTP2" } });
        }
      }

      const db = await getDb();
      if (db) {
        const now = new Date();
        await db.collection(PEERS_COLLECTION).updateOne({ roomId, peerId }, { $set: { updatedAt: now } }).catch(() => {});
        await pruneDbVoiceState(db);
        const [dbPeers, dbSignals] = await Promise.all([
          db.collection(PEERS_COLLECTION).find({ roomId, peerId: { $ne: peerId } }).toArray(),
          popDbSignals(db, peerId),
        ]);
        return NextResponse.json(
          {
            success: true,
            protocol: "HTTP2-Mesh",
            peers: dbPeers.map(mapPeer),
            signals: dbSignals.map((s) => ({ fromId: s.fromId, type: s.type, payload: s.payload })),
          },
          { headers: { "Cache-Control": "private, no-store", "X-Protocol": "HTTP2-Mesh" } }
        );
      }

      pruneMemPeers();
      const mem = getMemState();
      const pmap = mem.rooms.get(roomId);
      if (pmap?.has(peerId)) pmap.get(peerId)._lastSeen = Date.now();
      const peers: VoicePeerDTO[] = [];
      if (pmap) {
        for (const [id, p] of pmap.entries()) {
          if (id !== peerId) peers.push(mapPeer(p));
        }
      }
      const rawSigs = mem.signals.get(peerId) || [];
      mem.signals.delete(peerId);
      return NextResponse.json(
        {
          success: true,
          protocol: "HTTP2-Mesh",
          peers,
          signals: rawSigs.map((s) => ({ fromId: s.fromId, type: s.type, payload: s.payload })),
        },
        { headers: { "Cache-Control": "private, no-store", "X-Protocol": "HTTP2-Mesh" } }
      );
    }

    if (action === "stream") {
      if (!roomId || !peerId) {
        return NextResponse.json({ error: "roomId and peerId are required" }, { status: 400 });
      }

      // Proxy FastAPI HTTP/2 SSE stream directly when Battle Service is online
      const mem = getMemState();
      if (Date.now() >= mem.fastApiDownUntil) {
        const upstreamAbort = new AbortController();
        const onClientAbort = () => upstreamAbort.abort();
        if (req.signal.aborted) {
          upstreamAbort.abort();
        } else {
          req.signal.addEventListener("abort", onClientAbort, { once: true });
        }

        try {
          const fastStreamRes = await fetch(
            `${FASTAPI_BASE_URL}/api/v1/voice/stream?roomId=${encodeURIComponent(roomId)}&peerId=${encodeURIComponent(peerId)}`,
            { cache: "no-store", signal: upstreamAbort.signal }
          );
          if (fastStreamRes.ok && fastStreamRes.body) {
            const upstreamReader = fastStreamRes.body.getReader();
            const pipedStream = new ReadableStream({
              async pull(controller) {
                try {
                  const { value, done } = await upstreamReader.read();
                  if (done) {
                    req.signal.removeEventListener("abort", onClientAbort);
                    controller.close();
                    return;
                  }
                  if (value) controller.enqueue(value);
                } catch (err) {
                  req.signal.removeEventListener("abort", onClientAbort);
                  if (!upstreamAbort.signal.aborted) {
                    controller.error(err);
                  } else {
                    try { controller.close(); } catch { /* noop */ }
                  }
                }
              },
              cancel() {
                req.signal.removeEventListener("abort", onClientAbort);
                upstreamAbort.abort();
                upstreamReader.cancel().catch(() => {});
              },
            });

            return new Response(pipedStream, {
              headers: {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                Connection: "keep-alive",
                "X-Accel-Buffering": "no",
                "X-Protocol": "FastAPI-HTTP2-Stream",
              },
            });
          }
          req.signal.removeEventListener("abort", onClientAbort);
        } catch (err) {
          req.signal.removeEventListener("abort", onClientAbort);
          if (!req.signal.aborted) {
            console.warn("[voice-fastapi] FastAPI SSE upstream failed, falling back to HTTP/2 mesh stream:", (err as Error)?.message || err);
            mem.fastApiDownUntil = Date.now() + 2_000;
          }
        }
      }

      // Fallback HTTP/2 SSE Stream backed by MongoDB / memory (for Netlify serverless)
      const db = await getDb();
      const encoder = new TextEncoder();
      let closed = false;

      const stream = new ReadableStream({
        start(controller) {
          const knownPeers = new Map<string, VoicePeerDTO>();
          let syncTimer: ReturnType<typeof setInterval> | null = null;
          let hbTimer: ReturnType<typeof setInterval> | null = null;
          let syncing = false;

          const sendSse = (eventName: string, payload: unknown) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
            } catch {
              cleanup();
            }
          };

          const cleanup = () => {
            if (closed) return;
            closed = true;
            if (syncTimer) clearInterval(syncTimer);
            if (hbTimer) clearInterval(hbTimer);
            mem.listeners.delete(peerId);
            try {
              controller.close();
            } catch {}
          };

          mem.listeners.set(peerId, sendSse);
          sendSse("connected", { protocol: "HTTP2-Mesh-Stream", roomId, peerId });

          if (db) {
            const syncFromDb = async (isInitial = false) => {
              if (closed || syncing) return;
              syncing = true;
              try {
                await db.collection(PEERS_COLLECTION).updateOne({ roomId, peerId }, { $set: { updatedAt: new Date() } }).catch(() => {});
                const cutoff = new Date(Date.now() - PEER_STALE_MS);
                const dbPeers = (
                  await db.collection(PEERS_COLLECTION).find({ roomId, peerId: { $ne: peerId }, updatedAt: { $gte: cutoff } }).toArray()
                ).map(mapPeer);
                const dbMap = new Map(dbPeers.map((p) => [p.id, p]));

                if (isInitial) {
                  dbPeers.forEach((p) => knownPeers.set(p.id, p));
                  sendSse("peers_snapshot", { peers: dbPeers, timestamp: Date.now() });
                } else {
                  for (const p of dbPeers) {
                    const prev = knownPeers.get(p.id);
                    if (!prev) {
                      knownPeers.set(p.id, p);
                      sendSse("peer_joined", { peer: p, timestamp: Date.now() });
                    } else if (prev.isMuted !== p.isMuted || prev.isSpeaking !== p.isSpeaking || prev.speakingLevel !== p.speakingLevel) {
                      knownPeers.set(p.id, p);
                      sendSse("peer_state", { peer: p, timestamp: Date.now() });
                    }
                  }
                  for (const [knownId, prevPeer] of Array.from(knownPeers.entries())) {
                    if (!dbMap.has(knownId)) {
                      knownPeers.delete(knownId);
                      sendSse("peer_left", { peerId: knownId, peer: prevPeer, timestamp: Date.now() });
                    }
                  }
                }

                const sigs = await popDbSignals(db, peerId);
                for (const s of sigs) sendSse("signal", s);
              } catch {} finally {
                syncing = false;
              }
            };
            syncFromDb(true);
            syncTimer = setInterval(() => syncFromDb(false), 600);
          } else {
            const pmap = mem.rooms.get(roomId);
            const snap: VoicePeerDTO[] = [];
            if (pmap) {
              for (const [id, p] of pmap.entries()) {
                if (id !== peerId) snap.push(mapPeer(p));
              }
            }
            sendSse("peers_snapshot", { peers: snap, timestamp: Date.now() });
            const queued = mem.signals.get(peerId) || [];
            mem.signals.delete(peerId);
            for (const s of queued) sendSse("signal", { fromId: s.fromId, type: s.type, payload: s.payload, timestamp: s.createdAt });
          }

          hbTimer = setInterval(() => sendSse("heartbeat", { timestamp: Date.now() }), 10_000);
          req.signal?.addEventListener("abort", cleanup, { once: true });
        },
        cancel() {
          closed = true;
          mem.listeners.delete(peerId);
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          "X-Protocol": "HTTP2-Mesh-Stream",
        },
      });
    }

    return NextResponse.json({ error: "Invalid voice action" }, { status: 400 });
  } catch (err: any) {
    console.error("[Voice FastAPI GET]", err);
    return NextResponse.json({ success: false, error: err?.message || "Voice request failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;
    const ip = getClientIp(req);
    const callerKey = String(body.peerId || body.fromId || body.userId || ip).slice(0, 128);
    const maxPerWindow = action === "signal" ? 220 : action === "peer-state" ? 120 : 50;
    const rl = checkRateLimit(`voice_http2:${action || "any"}:${callerKey}:${ip}`, maxPerWindow, 10_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Voice signaling rate limit exceeded. Retrying shortly.", retryAfter: rl.resetIn },
        { status: 429 }
      );
    }

    // Forward to FastAPI Voice HTTP/2 router when Battle Service is online
    const fastRes = await tryFastApiFetch("/api/v1/voice", {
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

    const db = await getDb();
    const mem = getMemState();

    if (action === "join") {
      const { roomId, peerId, userId, name, avatar, rank, isMuted } = body;
      if (!roomId || !peerId || !userId) {
        return NextResponse.json({ error: "roomId, peerId, and userId are required" }, { status: 400 });
      }
      const cleanRoomId = String(roomId).slice(0, 128);
      const cleanPeerId = String(peerId).slice(0, 128);
      const cleanUserId = String(userId).slice(0, 128);
      const peerDoc = {
        roomId: cleanRoomId,
        peerId: cleanPeerId,
        userId: cleanUserId,
        name: String(name || "Student").slice(0, 64),
        avatar: String(avatar || "").slice(0, 320),
        rank: String(rank || "Unranked").slice(0, 32),
        isMuted: Boolean(isMuted),
        isSpeaking: false,
        speakingLevel: 0,
        updatedAt: new Date(),
        _lastSeen: Date.now(),
      };

      if (db) {
        await pruneDbVoiceState(db);
        await db.collection(PEERS_COLLECTION).updateOne(
          { roomId: cleanRoomId, peerId: cleanPeerId },
          { $set: peerDoc },
          { upsert: true }
        );
        const cutoff = new Date(Date.now() - PEER_STALE_MS);
        const peers = (
          await db.collection(PEERS_COLLECTION).find({ roomId: cleanRoomId, peerId: { $ne: cleanPeerId }, updatedAt: { $gte: cutoff } }).toArray()
        ).map(mapPeer);
        return NextResponse.json({ success: true, protocol: "HTTP2-Mesh", peers });
      }

      if (!mem.rooms.has(cleanRoomId)) mem.rooms.set(cleanRoomId, new Map());
      const pmap = mem.rooms.get(cleanRoomId)!;
      pmap.set(cleanPeerId, peerDoc);
      const dto = mapPeer(peerDoc);
      const peers: VoicePeerDTO[] = [];
      for (const [id, p] of pmap.entries()) {
        if (id !== cleanPeerId) {
          peers.push(mapPeer(p));
          mem.listeners.get(id)?.("peer_joined", { peer: dto, timestamp: Date.now() });
        }
      }
      return NextResponse.json({ success: true, protocol: "HTTP2-Mesh", peers });
    }

    if (action === "leave") {
      const { roomId, peerId } = body;
      if (!peerId) return NextResponse.json({ error: "peerId is required" }, { status: 400 });
      const cleanRoomId = String(roomId || "");
      const cleanPeerId = String(peerId);

      if (db) {
        await Promise.all([
          db.collection(PEERS_COLLECTION).deleteMany(cleanRoomId ? { roomId: cleanRoomId, peerId: cleanPeerId } : { peerId: cleanPeerId }).catch(() => {}),
          db.collection(SIGNALS_COLLECTION).deleteMany({ targetId: cleanPeerId }).catch(() => {}),
        ]);
        return NextResponse.json({ success: true, protocol: "HTTP2-Mesh" });
      }

      const targets = cleanRoomId ? [cleanRoomId] : Array.from(mem.rooms.keys());
      for (const rid of targets) {
        const pmap = mem.rooms.get(rid);
        if (pmap?.has(cleanPeerId)) {
          const departing = pmap.get(cleanPeerId);
          pmap.delete(cleanPeerId);
          for (const [id] of pmap.entries()) {
            mem.listeners.get(id)?.("peer_left", { peerId: cleanPeerId, peer: mapPeer(departing), timestamp: Date.now() });
          }
          if (pmap.size === 0) mem.rooms.delete(rid);
        }
      }
      mem.signals.delete(cleanPeerId);
      return NextResponse.json({ success: true, protocol: "HTTP2-Mesh" });
    }

    if (action === "signal") {
      const targetId = body.targetId || body.payload?.targetId || body.payload?.target;
      const fromId = body.fromId || body.payload?.fromId || body.payload?.from;
      const roomId = body.roomId || body.payload?.roomId || "";
      const type = body.type || body.payload?.type;
      const payload = body.payload !== undefined ? body.payload : body;
      if (!targetId || !fromId || !type || payload === undefined) {
        return NextResponse.json({ error: "Missing signal fields" }, { status: 400 });
      }
      const cleanTarget = String(targetId);
      const cleanFrom = String(fromId);
      const cleanRoom = String(roomId);
      const cleanType = String(type);
      const parsedPayload = typeof payload === "string" ? safeParseJson(payload) : payload;

      if (db) {
        await db.collection(SIGNALS_COLLECTION).insertOne({
          roomId: cleanRoom,
          fromId: cleanFrom,
          targetId: cleanTarget,
          type: cleanType,
          payload: parsedPayload,
          createdAt: new Date(),
        });
        return NextResponse.json({ success: true, protocol: "HTTP2-Mesh" });
      }

      const listener = mem.listeners.get(cleanTarget);
      if (listener) {
        listener("signal", { fromId: cleanFrom, type: cleanType, payload: parsedPayload, timestamp: Date.now() });
      } else {
        const list = mem.signals.get(cleanTarget) || [];
        list.push({ fromId: cleanFrom, type: cleanType, payload: parsedPayload, createdAt: Date.now() });
        mem.signals.set(cleanTarget, list.slice(-50));
      }
      return NextResponse.json({ success: true, protocol: "HTTP2-Mesh" });
    }

    if (action === "peer-state") {
      const { roomId, peerId, isMuted, isSpeaking, speakingLevel } = body;
      if (!roomId || !peerId) return NextResponse.json({ error: "roomId and peerId are required" }, { status: 400 });

      if (db) {
        const patch: Record<string, any> = { updatedAt: new Date() };
        if (typeof isMuted === "boolean") patch.isMuted = isMuted;
        if (typeof isSpeaking === "boolean") {
          patch.isSpeaking = isSpeaking;
          patch.speakingLevel = Number(speakingLevel) || 0;
        }
        await db.collection(PEERS_COLLECTION).updateOne({ roomId: String(roomId), peerId: String(peerId) }, { $set: patch }).catch(() => {});
        return NextResponse.json({ success: true, protocol: "HTTP2-Mesh" });
      }

      const pmap = mem.rooms.get(String(roomId));
      const peer = pmap?.get(String(peerId));
      if (peer) {
        peer._lastSeen = Date.now();
        if (typeof isMuted === "boolean") peer.isMuted = isMuted;
        if (typeof isSpeaking === "boolean") {
          peer.isSpeaking = isSpeaking;
          peer.speakingLevel = Number(speakingLevel) || 0;
        }
        const dto = mapPeer(peer);
        for (const [id] of pmap!.entries()) {
          if (id !== peerId) mem.listeners.get(id)?.("peer_state", { peer: dto, timestamp: Date.now() });
        }
      }
      return NextResponse.json({ success: true, protocol: "HTTP2-Mesh" });
    }

    if (action === "create-room") {
      const { room } = body;
      if (!room?.id || !room?.name) return NextResponse.json({ error: "room.id and room.name are required" }, { status: 400 });
      const saved = {
        id: String(room.id),
        name: String(room.name),
        desc: String(room.desc || "Student-created custom study room"),
        emoji: String(room.emoji || "🎙️"),
        createdBy: String(room.createdBy || "Student"),
        createdAt: Date.now(),
        isCustom: true,
      };
      if (db) {
        await db.collection(CUSTOM_ROOMS_COLLECTION).updateOne({ id: saved.id }, { $set: saved }, { upsert: true }).catch(() => {});
      } else {
        mem.customRooms.set(saved.id, saved);
      }
      return NextResponse.json({ success: true, protocol: "HTTP2-Mesh", room: saved });
    }

    if (action === "ping") {
      const sentAt = Number(body.sentAt) || Date.now();
      return NextResponse.json({ success: true, protocol: "HTTP2-Mesh", sentAt, serverTime: Date.now() });
    }

    return NextResponse.json({ error: "Unknown voice action" }, { status: 400 });
  } catch (err: any) {
    console.error("[Voice FastAPI POST]", err);
    return NextResponse.json({ success: false, error: err?.message || "Voice error" }, { status: 500 });
  }
}
