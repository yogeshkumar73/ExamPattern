const path = require("path");
const grpc = require("@grpc/grpc-js");
const protoLoader = require("@grpc/proto-loader");

const PROTO_PATH = path.join(process.cwd(), "proto", "voice.proto");
const PEER_STALE_MS = 25000;
const SIGNAL_STALE_MS = 30000;

function getState() {
  if (!globalThis.__auraVoiceGrpcState) {
    globalThis.__auraVoiceGrpcState = {
      rooms: new Map(), // roomId -> Map<peerId, peer>
      customRooms: new Map(), // roomId -> CustomRoomInfo
      streams: new Map(), // peerId -> { roomId, peerId, call }
      signalQueues: new Map(), // peerId -> Array<{ from_id, type, payload_json, createdAt }>
    };
  }
  return globalThis.__auraVoiceGrpcState;
}

function toPeerProto(p) {
  return {
    id: p.id,
    user_id: p.user_id || "",
    name: p.name || "Student",
    avatar: p.avatar || "",
    rank: p.rank || "Unranked",
    is_muted: Boolean(p.is_muted),
    is_speaking: Boolean(p.is_speaking),
    speaking_level: Number(p.speaking_level) || 0,
  };
}

function writeToStream(streamEntry, event) {
  if (!streamEntry || !streamEntry.call || streamEntry.call.cancelled || streamEntry.call.destroyed) {
    return false;
  }
  try {
    streamEntry.call.write(event);
    return true;
  } catch {
    return false;
  }
}

function broadcastToRoom(roomId, excludePeerId, event) {
  const { streams } = getState();
  for (const [pId, entry] of streams.entries()) {
    if (entry.roomId === roomId && pId !== excludePeerId) {
      writeToStream(entry, event);
    }
  }
}

function pruneStalePeers() {
  const { rooms, streams, signalQueues } = getState();
  const now = Date.now();

  for (const [roomId, peerMap] of rooms.entries()) {
    for (const [peerId, peer] of peerMap.entries()) {
      const hasActiveStream = streams.has(peerId);
      if (hasActiveStream) {
        peer.lastSeen = now;
        continue;
      }
      if (now - peer.lastSeen > PEER_STALE_MS) {
        peerMap.delete(peerId);
        signalQueues.delete(peerId);
        broadcastToRoom(roomId, peerId, {
          event_type: "peer_left",
          room_id: roomId,
          from_id: peerId,
          peer: toPeerProto(peer),
          timestamp: now,
        });
      }
    }
    if (peerMap.size === 0) {
      rooms.delete(roomId);
    }
  }
}

function enqueueSignal(targetId, signalObj) {
  const { signalQueues } = getState();
  const now = Date.now();
  const queue = (signalQueues.get(targetId) || []).filter(
    (s) => now - s.createdAt < SIGNAL_STALE_MS
  );
  queue.push({ ...signalObj, createdAt: now });
  if (queue.length > 60) {
    queue.shift();
  }
  signalQueues.set(targetId, queue);
}

function createHandlers() {
  return {
    JoinRoom(call, callback) {
      const req = call.request || {};
      const roomId = String(req.room_id || "").trim();
      const peerId = String(req.peer_id || "").trim();
      const userId = String(req.user_id || "").trim();

      if (!roomId || !peerId || !userId) {
        return callback(null, {
          success: false,
          room_id: roomId,
          peer_id: peerId,
          peers: [],
          error: "room_id, peer_id, and user_id are required.",
        });
      }

      pruneStalePeers();
      const { rooms, streams, signalQueues } = getState();

      if (!rooms.has(roomId)) {
        rooms.set(roomId, new Map());
      }
      const peerMap = rooms.get(roomId);

      // Remove duplicate peer sessions for the same authenticated user in this room
      const isGenericGuest = !userId || userId === "guest" || userId === "anonymous";
      if (!isGenericGuest) {
        for (const [existingPeerId, existingPeer] of peerMap.entries()) {
          if (existingPeer.user_id === userId && existingPeerId !== peerId) {
            peerMap.delete(existingPeerId);
            signalQueues.delete(existingPeerId);
            const oldStream = streams.get(existingPeerId);
            if (oldStream) {
              try {
                oldStream.call.end();
              } catch {}
              streams.delete(existingPeerId);
            }
            broadcastToRoom(roomId, existingPeerId, {
              event_type: "peer_left",
              room_id: roomId,
              from_id: existingPeerId,
              peer: toPeerProto(existingPeer),
              timestamp: Date.now(),
            });
          }
        }
      }

      const peerRecord = {
        id: peerId,
        user_id: userId,
        name: String(req.name || "Student"),
        avatar: String(req.avatar || ""),
        rank: String(req.rank || "Unranked"),
        is_muted: Boolean(req.is_muted),
        is_speaking: false,
        speaking_level: 0,
        lastSeen: Date.now(),
      };
      peerMap.set(peerId, peerRecord);

      const otherPeers = [];
      for (const [id, p] of peerMap.entries()) {
        if (id !== peerId) {
          otherPeers.push(toPeerProto(p));
        }
      }

      broadcastToRoom(roomId, peerId, {
        event_type: "peer_joined",
        room_id: roomId,
        from_id: peerId,
        peer: toPeerProto(peerRecord),
        timestamp: Date.now(),
      });

      callback(null, {
        success: true,
        room_id: roomId,
        peer_id: peerId,
        peers: otherPeers,
        error: "",
      });
    },

    LeaveRoom(call, callback) {
      const req = call.request || {};
      const peerId = String(req.peer_id || "").trim();
      const roomId = String(req.room_id || "").trim();
      const { rooms, streams, signalQueues } = getState();

      if (peerId) {
        const targetRooms = roomId ? [roomId] : Array.from(rooms.keys());
        for (const rId of targetRooms) {
          const peerMap = rooms.get(rId);
          if (peerMap && peerMap.has(peerId)) {
            const departing = peerMap.get(peerId);
            peerMap.delete(peerId);
            if (peerMap.size === 0) {
              rooms.delete(rId);
            }
            broadcastToRoom(rId, peerId, {
              event_type: "peer_left",
              room_id: rId,
              from_id: peerId,
              peer: toPeerProto(departing),
              timestamp: Date.now(),
            });
          }
        }
        signalQueues.delete(peerId);
        const activeStream = streams.get(peerId);
        if (activeStream) {
          streams.delete(peerId);
          try {
            activeStream.call.end();
          } catch {}
        }
      }

      callback(null, { success: true });
    },

    SendSignal(call, callback) {
      const req = call.request || {};
      const roomId = String(req.room_id || "").trim();
      const fromId = String(req.from_id || "").trim();
      const targetId = String(req.target_id || "").trim();
      const type = String(req.type || "").trim();
      const payloadJson = String(req.payload_json || "{}");

      if (!fromId || !targetId || !type) {
        return callback(null, {
          success: false,
          error: "from_id, target_id, and type are required.",
        });
      }

      const { rooms, streams } = getState();
      if (roomId && rooms.get(roomId)?.has(fromId)) {
        rooms.get(roomId).get(fromId).lastSeen = Date.now();
      }

      const targetStream = streams.get(targetId);
      const delivered = writeToStream(targetStream, {
        event_type: "signal",
        room_id: roomId,
        from_id: fromId,
        signal_type: type,
        payload_json: payloadJson,
        timestamp: Date.now(),
      });

      if (!delivered) {
        enqueueSignal(targetId, {
          from_id: fromId,
          type,
          payload_json: payloadJson,
        });
      }

      callback(null, { success: true, error: "" });
    },

    StreamSignals(call) {
      const req = call.request || {};
      const roomId = String(req.room_id || "").trim();
      const peerId = String(req.peer_id || "").trim();

      if (!roomId || !peerId) {
        call.end();
        return;
      }

      const { rooms, streams, signalQueues } = getState();

      // Close previous stream for same peerId if reconnecting
      const prevStream = streams.get(peerId);
      if (prevStream && prevStream.call !== call) {
        try {
          prevStream.call.end();
        } catch {}
      }

      const entry = { roomId, peerId, call };
      streams.set(peerId, entry);

      const peerMap = rooms.get(roomId);
      if (peerMap?.has(peerId)) {
        peerMap.get(peerId).lastSeen = Date.now();
      }

      // Send initial snapshot of peers in room
      const snapshotPeers = [];
      if (peerMap) {
        for (const [id, p] of peerMap.entries()) {
          if (id !== peerId) {
            snapshotPeers.push(toPeerProto(p));
          }
        }
      }
      writeToStream(entry, {
        event_type: "peers_snapshot",
        room_id: roomId,
        peers: snapshotPeers,
        timestamp: Date.now(),
      });

      // Flush any signals queued before the stream connected
      const queued = signalQueues.get(peerId);
      if (queued && queued.length > 0) {
        signalQueues.delete(peerId);
        const now = Date.now();
        for (const sig of queued) {
          if (now - sig.createdAt < SIGNAL_STALE_MS) {
            writeToStream(entry, {
              event_type: "signal",
              room_id: roomId,
              from_id: sig.from_id,
              signal_type: sig.type,
              payload_json: sig.payload_json,
              timestamp: sig.createdAt,
            });
          }
        }
      }

      const heartbeat = setInterval(() => {
        if (streams.get(peerId)?.call !== call) {
          clearInterval(heartbeat);
          return;
        }
        const currentPeerMap = rooms.get(roomId);
        if (currentPeerMap?.has(peerId)) {
          currentPeerMap.get(peerId).lastSeen = Date.now();
        }
        const ok = writeToStream(entry, {
          event_type: "heartbeat",
          room_id: roomId,
          timestamp: Date.now(),
        });
        if (!ok) {
          clearInterval(heartbeat);
        }
      }, 12000);

      const cleanup = () => {
        clearInterval(heartbeat);
        if (streams.get(peerId)?.call === call) {
          streams.delete(peerId);
        }
        const currentPeerMap = rooms.get(roomId);
        if (currentPeerMap?.has(peerId)) {
          currentPeerMap.get(peerId).lastSeen = Date.now();
        }
      };

      call.on("cancelled", cleanup);
      call.on("close", cleanup);
      call.on("error", cleanup);
    },

    PollSignals(call, callback) {
      const req = call.request || {};
      const roomId = String(req.room_id || "").trim();
      const peerId = String(req.peer_id || "").trim();
      const { rooms, signalQueues } = getState();

      if (roomId && peerId && rooms.get(roomId)?.has(peerId)) {
        rooms.get(roomId).get(peerId).lastSeen = Date.now();
      }
      pruneStalePeers();

      const peers = [];
      const peerMap = rooms.get(roomId);
      if (peerMap) {
        for (const [id, p] of peerMap.entries()) {
          if (id !== peerId) {
            peers.push(toPeerProto(p));
          }
        }
      }

      const now = Date.now();
      const rawSignals = signalQueues.get(peerId) || [];
      signalQueues.delete(peerId);
      const signals = rawSignals
        .filter((s) => now - s.createdAt < SIGNAL_STALE_MS)
        .map((s) => ({
          from_id: s.from_id,
          type: s.type,
          payload_json: s.payload_json,
        }));

      callback(null, { success: true, peers, signals });
    },

    GetRoomCounts(_call, callback) {
      pruneStalePeers();
      const { rooms, customRooms } = getState();
      const counts = {};
      for (const [roomId, peerMap] of rooms.entries()) {
        counts[roomId] = peerMap.size;
      }
      callback(null, {
        success: true,
        counts,
        custom_rooms: Array.from(customRooms.values()),
      });
    },

    CreateCustomRoom(call, callback) {
      const room = call.request?.room;
      if (!room?.id || !room?.name) {
        return callback(null, {
          success: false,
          error: "room.id and room.name are required.",
        });
      }
      const { customRooms } = getState();
      const saved = {
        id: String(room.id),
        name: String(room.name),
        desc: String(room.desc || "Student-created custom study room"),
        emoji: String(room.emoji || "🎙️"),
        created_by: String(room.created_by || "Student"),
        created_at: Number(room.created_at) || Date.now(),
      };
      customRooms.set(saved.id, saved);
      callback(null, { success: true, room: saved, error: "" });
    },

    UpdatePeerState(call, callback) {
      const req = call.request || {};
      const roomId = String(req.room_id || "").trim();
      const peerId = String(req.peer_id || "").trim();
      const { rooms } = getState();
      const peer = rooms.get(roomId)?.get(peerId);

      if (peer) {
        peer.lastSeen = Date.now();
        if (req.has_muted) peer.is_muted = Boolean(req.is_muted);
        if (req.has_speaking) {
          peer.is_speaking = Boolean(req.is_speaking);
          peer.speaking_level = Number(req.speaking_level) || 0;
        }
        broadcastToRoom(roomId, peerId, {
          event_type: "peer_state",
          room_id: roomId,
          from_id: peerId,
          peer: toPeerProto(peer),
          timestamp: Date.now(),
        });
      }

      callback(null, { success: true, error: "" });
    },

    Ping(call, callback) {
      callback(null, {
        sent_at: Number(call.request?.sent_at) || Date.now(),
        server_time: Date.now(),
      });
    },
  };
}

function loadVoiceProto() {
  const packageDefinition = protoLoader.loadSync(PROTO_PATH, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  return grpc.loadPackageDefinition(packageDefinition).aura.voice;
}

function startVoiceGrpcServer(bindAddress = process.env.VOICE_GRPC_ADDR || "0.0.0.0:50051") {
  if (globalThis.__auraVoiceGrpcServerPromise) {
    return globalThis.__auraVoiceGrpcServerPromise;
  }

  globalThis.__auraVoiceGrpcServerPromise = new Promise((resolve, reject) => {
    try {
      const voiceProto = loadVoiceProto();
      const server = new grpc.Server();
      server.addService(voiceProto.VoiceConnectService.service, createHandlers());

      server.bindAsync(
        bindAddress,
        grpc.ServerCredentials.createInsecure(),
        (err, port) => {
          if (err) {
            // If another process already bound the port, allow clients to connect to it
            if (err.message && (err.message.includes("EADDRINUSE") || err.message.includes("No address added"))) {
              console.warn(`[Voice gRPC] Port already bound at ${bindAddress}; using existing gRPC server.`);
              return resolve({ server: null, address: bindAddress, port: Number(bindAddress.split(":").pop()) || 50051 });
            }
            globalThis.__auraVoiceGrpcServerPromise = null;
            return reject(err);
          }

          if (!globalThis.__auraVoiceGrpcCleanupTimer) {
            globalThis.__auraVoiceGrpcCleanupTimer = setInterval(pruneStalePeers, 10000);
            if (typeof globalThis.__auraVoiceGrpcCleanupTimer.unref === "function") {
              globalThis.__auraVoiceGrpcCleanupTimer.unref();
            }
          }

          console.log(`🎙️ Voice Connect gRPC server listening on ${bindAddress} (port ${port})`);
          resolve({ server, address: bindAddress, port });
        }
      );
    } catch (err) {
      globalThis.__auraVoiceGrpcServerPromise = null;
      reject(err);
    }
  });

  return globalThis.__auraVoiceGrpcServerPromise;
}

module.exports = {
  PROTO_PATH,
  loadVoiceProto,
  startVoiceGrpcServer,
  createHandlers,
};
