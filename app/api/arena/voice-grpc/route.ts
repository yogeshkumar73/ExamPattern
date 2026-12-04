import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/ratelimit";
import {
  grpcCreateCustomRoom,
  grpcGetRoomCounts,
  grpcJoinRoom,
  grpcLeaveRoom,
  grpcPing,
  grpcPollSignals,
  grpcSendSignal,
  grpcUpdatePeerState,
  openGrpcSignalStream,
  type GrpcPeerInfo,
} from "@/lib/grpc/voiceGrpcClient";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function mapPeer(p: GrpcPeerInfo) {
  return {
    id: p.id,
    userId: p.user_id,
    name: p.name || "Student",
    avatar: p.avatar || "",
    rank: p.rank || "Unranked",
    isMuted: Boolean(p.is_muted),
    isSpeaking: Boolean(p.is_speaking),
    speakingLevel: Number(p.speaking_level) || 0,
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

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "counts";
    const roomId = searchParams.get("roomId") || "";
    const peerId = searchParams.get("peerId") || "";

    if (action === "counts") {
      const res = await grpcGetRoomCounts();
      return NextResponse.json({
        success: Boolean(res?.success),
        protocol: "gRPC",
        counts: res?.counts || {},
        customRooms: (res?.custom_rooms || []).map((r) => ({
          id: r.id,
          name: r.name,
          desc: r.desc,
          emoji: r.emoji,
          createdBy: r.created_by,
          createdAt: r.created_at,
          isCustom: true,
        })),
      });
    }

    if (action === "poll") {
      if (!roomId || !peerId) {
        return NextResponse.json({ error: "roomId and peerId are required" }, { status: 400 });
      }
      const res = await grpcPollSignals({ room_id: roomId, peer_id: peerId });
      return NextResponse.json({
        success: Boolean(res?.success),
        protocol: "gRPC",
        peers: (res?.peers || []).map(mapPeer),
        signals: (res?.signals || []).map((s) => ({
          fromId: s.from_id,
          type: s.type,
          payload: safeParseJson(s.payload_json),
        })),
      });
    }

    if (action === "stream") {
      if (!roomId || !peerId) {
        return NextResponse.json({ error: "roomId and peerId are required" }, { status: 400 });
      }

      const grpcStream = await openGrpcSignalStream(roomId, peerId);
      const encoder = new TextEncoder();
      let closed = false;

      const stream = new ReadableStream({
        start(controller) {
          const sendSse = (eventName: string, payload: unknown) => {
            if (closed) return;
            try {
              controller.enqueue(
                encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
              );
            } catch {
              cleanup();
            }
          };

          const cleanup = () => {
            if (closed) return;
            closed = true;
            try {
              grpcStream.cancel();
            } catch {}
            try {
              controller.close();
            } catch {}
          };

          sendSse("connected", { protocol: "gRPC-Stream", roomId, peerId });

          grpcStream.on("data", (ev: any) => {
            const eventType = ev?.event_type || "heartbeat";
            if (eventType === "signal") {
              sendSse("signal", {
                fromId: ev.from_id,
                type: ev.signal_type,
                payload: safeParseJson(ev.payload_json),
                timestamp: ev.timestamp,
              });
            } else if (eventType === "peer_joined") {
              sendSse("peer_joined", {
                peer: ev.peer ? mapPeer(ev.peer) : null,
                timestamp: ev.timestamp,
              });
            } else if (eventType === "peer_left") {
              sendSse("peer_left", {
                peerId: ev.from_id,
                peer: ev.peer ? mapPeer(ev.peer) : null,
                timestamp: ev.timestamp,
              });
            } else if (eventType === "peer_state") {
              sendSse("peer_state", {
                peer: ev.peer ? mapPeer(ev.peer) : null,
                timestamp: ev.timestamp,
              });
            } else if (eventType === "peers_snapshot") {
              sendSse("peers_snapshot", {
                peers: Array.isArray(ev.peers) ? ev.peers.map(mapPeer) : [],
                timestamp: ev.timestamp,
              });
            } else if (eventType === "heartbeat") {
              sendSse("heartbeat", { timestamp: ev.timestamp });
            }
          });

          grpcStream.on("end", cleanup);
          grpcStream.on("error", () => cleanup());
          req.signal?.addEventListener("abort", cleanup, { once: true });
        },
        cancel() {
          closed = true;
          try {
            grpcStream.cancel();
          } catch {}
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          "X-Protocol": "gRPC-HTTP2-Stream",
        },
      });
    }

    return NextResponse.json({ error: "Invalid gRPC voice action" }, { status: 400 });
  } catch (err: any) {
    console.error("[Voice gRPC GET]", err);
    return NextResponse.json(
      { success: false, error: err?.message || "gRPC voice request failed" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;
    const ip = getClientIp(req);
    const callerKey = String(body.peerId || body.fromId || body.userId || ip).slice(0, 128);
    const maxPerWindow = action === "signal" ? 140 : action === "peer-state" ? 80 : 30;
    const rl = checkRateLimit(`voice_grpc:${action || "any"}:${callerKey}:${ip}`, maxPerWindow, 10_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Voice signaling rate limit exceeded. Retrying shortly.", retryAfter: rl.resetIn },
        { status: 429 }
      );
    }

    if (action === "join") {
      const { roomId, peerId, userId, name, avatar, rank, isMuted } = body;
      if (!roomId || !peerId || !userId) {
        return NextResponse.json({ error: "roomId, peerId, and userId are required" }, { status: 400 });
      }
      const res = await grpcJoinRoom({
        room_id: String(roomId).slice(0, 128),
        peer_id: String(peerId).slice(0, 128),
        user_id: String(userId).slice(0, 128),
        name: String(name || "Student").slice(0, 64),
        avatar: String(avatar || "").slice(0, 320),
        rank: String(rank || "Unranked").slice(0, 32),
        is_muted: Boolean(isMuted),
      });
      return NextResponse.json({
        success: Boolean(res?.success),
        protocol: "gRPC",
        peers: (res?.peers || []).map(mapPeer),
        error: res?.error || undefined,
      });
    }

    if (action === "leave") {
      const { roomId, peerId, userId } = body;
      if (!peerId) {
        return NextResponse.json({ error: "peerId is required" }, { status: 400 });
      }
      const res = await grpcLeaveRoom({
        room_id: String(roomId || ""),
        peer_id: String(peerId),
        user_id: String(userId || ""),
      });
      return NextResponse.json({ success: Boolean(res?.success), protocol: "gRPC" });
    }

    if (action === "signal") {
      const targetId = body.targetId || body.payload?.targetId || body.payload?.target;
      const fromId = body.fromId || body.payload?.fromId || body.payload?.from;
      const roomId = body.roomId || body.payload?.roomId || "";
      const type = body.type || body.payload?.type;
      const payload = body.payload !== undefined ? body.payload : body;

      if (!targetId || !fromId || !type || payload === undefined) {
        return NextResponse.json({ error: "Missing gRPC signal fields" }, { status: 400 });
      }

      const res = await grpcSendSignal({
        room_id: String(roomId),
        from_id: String(fromId),
        target_id: String(targetId),
        type: String(type),
        payload_json: typeof payload === "string" ? payload : JSON.stringify(payload),
      });
      return NextResponse.json({ success: Boolean(res?.success), protocol: "gRPC" });
    }

    if (action === "peer-state") {
      const { roomId, peerId, isMuted, isSpeaking, speakingLevel } = body;
      if (!roomId || !peerId) {
        return NextResponse.json({ error: "roomId and peerId are required" }, { status: 400 });
      }
      const res = await grpcUpdatePeerState({
        room_id: String(roomId),
        peer_id: String(peerId),
        is_muted: Boolean(isMuted),
        is_speaking: Boolean(isSpeaking),
        speaking_level: Number(speakingLevel) || 0,
        has_muted: typeof isMuted === "boolean",
        has_speaking: typeof isSpeaking === "boolean",
      });
      return NextResponse.json({ success: Boolean(res?.success), protocol: "gRPC" });
    }

    if (action === "create-room") {
      const { room } = body;
      if (!room?.id || !room?.name) {
        return NextResponse.json({ error: "room.id and room.name are required" }, { status: 400 });
      }
      const res = await grpcCreateCustomRoom({
        id: String(room.id),
        name: String(room.name),
        desc: String(room.desc || "Student-created custom study room"),
        emoji: String(room.emoji || "🎙️"),
        created_by: String(room.createdBy || "Student"),
        created_at: Date.now(),
      });
      return NextResponse.json({
        success: Boolean(res?.success),
        protocol: "gRPC",
        room: res?.room
          ? {
              id: res.room.id,
              name: res.room.name,
              desc: res.room.desc,
              emoji: res.room.emoji,
              createdBy: res.room.created_by,
              createdAt: res.room.created_at,
              isCustom: true,
            }
          : room,
      });
    }

    if (action === "ping") {
      const sentAt = Number(body.sentAt) || Date.now();
      const res = await grpcPing(sentAt);
      return NextResponse.json({
        success: true,
        protocol: "gRPC",
        sentAt: res.sent_at,
        serverTime: res.server_time,
      });
    }

    return NextResponse.json({ error: "Unknown gRPC voice action" }, { status: 400 });
  } catch (err: any) {
    console.error("[Voice gRPC POST]", err);
    return NextResponse.json(
      { success: false, error: err?.message || "gRPC voice error" },
      { status: 500 }
    );
  }
}
