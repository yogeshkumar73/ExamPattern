// Authoritative 3D Multiplayer Battle Arena Service (Socket.IO /arena-3d namespace)
// Enforces all match, health, cooldown, elimination, tiebreaker, and anti-cheat rules.

const RULES = {
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 4,
  COUNTDOWN_SECONDS: 10,
  MATCH_DURATION_SECONDS: 180,
  MAX_HP: 100,
  MAX_ENERGY: 100,
  ENERGY_REGEN_PER_SEC: 8,
  BLOCK_REDUCTION: 0.70,
  ARENA_RADIUS: 18.5,
  PLAYER_RADIUS: 0.75,
  WALK_SPEED: 6.8,
  RUN_SPEED: 10.6,
  DODGE_SPEED: 16.0,
  RECONNECT_GRACE_MS: 20000,
  MAX_INPUTS_PER_SEC: 50,
  PILLARS: [
    { x: 7.5, z: 7.5, r: 1.35 },
    { x: -7.5, z: 7.5, r: 1.35 },
    { x: 7.5, z: -7.5, r: 1.35 },
    { x: -7.5, z: -7.5, r: 1.35 },
  ],
  SPAWN_POINTS: [
    { x: 0, z: -11, rotY: 0 },
    { x: 0, z: 11, rotY: Math.PI },
    { x: -11, z: 0, rotY: Math.PI / 2 },
    { x: 11, z: 0, rotY: -Math.PI / 2 },
  ],
  ATTACKS: {
    punch: { damage: 5, cooldownMs: 400, range: 2.5, coneCos: 0.15, energyGainOnHit: 6, energyCost: 0, animMs: 260 },
    kick: { damage: 10, cooldownMs: 700, range: 2.9, coneCos: 0.25, energyGainOnHit: 10, energyCost: 0, animMs: 360 },
    special: { damage: 20, cooldownMs: 2500, range: 4.3, coneCos: -1.0, energyGainOnHit: 0, energyCost: 40, animMs: 520 },
  },
};

function clampHp(v) {
  return Math.max(0, Math.min(RULES.MAX_HP, Math.round(v * 10) / 10));
}

function clampEnergy(v) {
  return Math.max(0, Math.min(RULES.MAX_ENERGY, Math.round(v * 10) / 10));
}

function resolveArenaCollisions(x, z) {
  let nx = Number.isFinite(x) ? x : 0;
  let nz = Number.isFinite(z) ? z : 0;

  for (const p of RULES.PILLARS) {
    const dx = nx - p.x;
    const dz = nz - p.z;
    const dist = Math.hypot(dx, dz);
    const minDist = p.r + RULES.PLAYER_RADIUS;
    if (dist < minDist) {
      if (dist < 0.001) {
        nx = p.x + minDist;
      } else {
        nx = p.x + (dx / dist) * minDist;
        nz = p.z + (dz / dist) * minDist;
      }
    }
  }

  const maxR = RULES.ARENA_RADIUS - RULES.PLAYER_RADIUS;
  const distCenter = Math.hypot(nx, nz);
  if (distCenter > maxR) {
    nx = (nx / distCenter) * maxR;
    nz = (nz / distCenter) * maxR;
  }
  return { x: nx, z: nz };
}

function isTargetInRange(attacker, target, attackType) {
  if (target.eliminated || target.hp <= 0) return false;
  const spec = RULES.ATTACKS[attackType];
  if (!spec) return false;

  const dx = target.x - attacker.x;
  const dz = target.z - attacker.z;
  const dy = Math.abs(target.y - attacker.y);
  if (dy > 2.2) return false;

  const dist = Math.hypot(dx, dz);
  if (dist > spec.range) return false;
  if (spec.coneCos <= -0.99 || dist < 0.35) return true;

  const fx = Math.sin(attacker.rotY);
  const fz = Math.cos(attacker.rotY);
  const dot = (dx / dist) * fx + (dz / dist) * fz;
  return dot >= spec.coneCos;
}

function resolveWinner(players) {
  const alive = players.filter((p) => !p.eliminated && p.hp > 0);
  if (alive.length === 1) {
    return { winnerId: alive[0].playerId, winnerName: alive[0].name, isDraw: false, reason: "last_standing" };
  }
  if (alive.length === 0) {
    return { winnerId: null, winnerName: null, isDraw: true, reason: "mutual_elimination" };
  }

  const sorted = [...alive].sort((a, b) => (b.hp !== a.hp ? b.hp - a.hp : b.kills - a.kills));
  if (sorted[0].hp === sorted[1].hp && sorted[0].kills === sorted[1].kills) {
    return { winnerId: null, winnerName: null, isDraw: true, reason: "timer_draw" };
  }
  return {
    winnerId: sorted[0].playerId,
    winnerName: sorted[0].name,
    isDraw: false,
    reason: sorted[0].hp !== sorted[1].hp ? "highest_hp" : "kill_tiebreaker",
  };
}

function serializeRoom(room) {
  return {
    roomId: room.roomId,
    roomCode: room.roomCode,
    isPrivate: room.isPrivate,
    hostPlayerId: room.hostPlayerId,
    status: room.status,
    countdownSeconds: room.countdownSeconds,
    matchTimerSeconds: room.matchTimerSeconds,
    maxPlayers: RULES.MAX_PLAYERS,
    minPlayers: RULES.MIN_PLAYERS,
    spectatorCount: room.spectators.size,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    isDraw: room.isDraw,
    winReason: room.winReason,
    players: room.players.map((p) => ({
      playerId: p.playerId,
      userId: p.userId,
      name: p.name,
      avatar: p.avatar,
      characterId: p.characterId,
      isBot: p.isBot,
      status: p.status,
      ready: p.ready,
      disconnected: p.disconnected,
      x: Math.round(p.x * 1000) / 1000,
      y: Math.round(p.y * 1000) / 1000,
      z: Math.round(p.z * 1000) / 1000,
      vx: Math.round(p.vx * 100) / 100,
      vy: Math.round(p.vy * 100) / 100,
      vz: Math.round(p.vz * 100) / 100,
      rotY: Math.round(p.rotY * 1000) / 1000,
      hp: p.hp,
      maxHp: RULES.MAX_HP,
      energy: p.energy,
      maxEnergy: RULES.MAX_ENERGY,
      isBlocking: p.isBlocking,
      isSprinting: p.isSprinting,
      action: p.action,
      actionUntil: p.actionUntil,
      kills: p.kills,
      damageDealt: p.damageDealt,
      eliminated: p.eliminated,
      eliminatedAt: p.eliminatedAt,
    })),
  };
}

function initArena3DService(io) {
  if (!io || globalThis.__auraArena3DInitialized) return;
  globalThis.__auraArena3DInitialized = true;

  const nsp = io.of("/arena-3d");
  const rooms = new Map(); // roomId -> room
  const socketToRoom = new Map(); // socketId -> { roomId, playerId, isSpectator }

  globalThis.__auraArena3DRooms = rooms;

  function generateRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "3D-";
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  function createRoom({ isPrivate = false, hostPlayer }) {
    const roomId = `a3d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let roomCode = generateRoomCode();
    while (Array.from(rooms.values()).some((r) => r.roomCode === roomCode)) {
      roomCode = generateRoomCode();
    }

    const room = {
      roomId,
      roomCode,
      isPrivate: Boolean(isPrivate),
      hostPlayerId: hostPlayer.playerId,
      status: "waiting",
      countdownSeconds: RULES.COUNTDOWN_SECONDS,
      matchTimerSeconds: RULES.MATCH_DURATION_SECONDS,
      startedAt: null,
      endedAt: null,
      winnerId: null,
      winnerName: null,
      isDraw: false,
      winReason: null,
      players: [],
      spectators: new Set(),
      lastSecondTick: Date.now(),
      createdAt: Date.now(),
    };

    rooms.set(roomId, room);
    return room;
  }

  function addPlayerToRoom(room, { socketId, userId, playerId, name, avatar, characterId }) {
    const spawn = RULES.SPAWN_POINTS[room.players.length % RULES.SPAWN_POINTS.length];
    const player = {
      socketId,
      playerId,
      userId,
      name: String(name || "Fighter").slice(0, 28),
      avatar: String(avatar || ""),
      characterId: String(characterId || "cyber-striker"),
      isBot: false,
      status: "waiting",
      ready: false,
      disconnected: false,
      disconnectedAt: null,
      x: spawn.x,
      y: 0,
      z: spawn.z,
      vx: 0,
      vy: 0,
      vz: 0,
      rotY: spawn.rotY,
      hp: RULES.MAX_HP,
      energy: RULES.MAX_ENERGY,
      isBlocking: false,
      isSprinting: false,
      action: "idle",
      actionUntil: 0,
      kills: 0,
      damageDealt: 0,
      eliminated: false,
      eliminatedAt: null,
      lastMoveAt: Date.now(),
      lastAttackAt: { punch: 0, kick: 0, special: 0 },
      lastDodgeAt: 0,
      lastAttackSeq: 0,
      rateWindowStart: Date.now(),
      rateCount: 0,
    };
    room.players.push(player);
    return player;
  }

  function checkRateLimit(player) {
    const now = Date.now();
    if (now - player.rateWindowStart > 1000) {
      player.rateWindowStart = now;
      player.rateCount = 1;
      return true;
    }
    player.rateCount += 1;
    return player.rateCount <= RULES.MAX_INPUTS_PER_SEC;
  }

  function startCountdownIfReady(room) {
    if (room.status !== "waiting") return;
    const connectedPlayers = room.players.filter((p) => !p.disconnected);
    if (connectedPlayers.length < RULES.MIN_PLAYERS) return;
    const readyCount = connectedPlayers.filter((p) => p.ready).length;
    if (readyCount >= RULES.MIN_PLAYERS && readyCount === connectedPlayers.length) {
      // Remove any disconnected waiting ghosts before starting countdown
      room.players = connectedPlayers;
      room.status = "countdown";
      room.countdownSeconds = RULES.COUNTDOWN_SECONDS;
      room.lastSecondTick = Date.now();
      nsp.to(room.roomId).emit("arena3d:countdown", {
        roomId: room.roomId,
        seconds: room.countdownSeconds,
      });
      nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
    }
  }

  function finishMatch(room, outcome) {
    if (room.status === "finished") return;
    room.status = "finished";
    room.endedAt = Date.now();
    room.winnerId = outcome.winnerId;
    room.winnerName = outcome.winnerName;
    room.isDraw = outcome.isDraw;
    room.winReason = outcome.reason;

    const durationSeconds = room.startedAt
      ? Math.max(1, Math.round((room.endedAt - room.startedAt) / 1000))
      : 0;

    const sorted = [...room.players].sort((a, b) => {
      if (a.playerId === room.winnerId) return -1;
      if (b.playerId === room.winnerId) return 1;
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      if (b.hp !== a.hp) return b.hp - a.hp;
      return b.kills - a.kills;
    });

    const rankings = sorted.map((p, idx) => {
      const placement = idx + 1;
      const isWinner = !room.isDraw && p.playerId === room.winnerId;
      const xpGained = isWinner ? 150 + p.kills * 40 : room.isDraw ? 85 + p.kills * 30 : Math.max(30, 60 - idx * 10 + p.kills * 25);
      const coinsGained = isWinner ? 75 + p.kills * 20 : room.isDraw ? 40 : 20 + p.kills * 10;
      return {
        playerId: p.playerId,
        userId: p.userId,
        name: p.name,
        characterId: p.characterId,
        isBot: p.isBot,
        placement,
        kills: p.kills,
        damageDealt: Math.round(p.damageDealt),
        hpRemaining: p.hp,
        eliminated: p.eliminated,
        xpGained,
        coinsGained,
      };
    });

    const summary = {
      roomId: room.roomId,
      roomCode: room.roomCode,
      mode: room.isPrivate ? "private" : "public",
      winnerId: room.winnerId,
      winnerName: room.winnerName,
      isDraw: room.isDraw,
      reason: room.winReason,
      durationSeconds,
      rankings,
    };

    nsp.to(room.roomId).emit("arena3d:match_end", summary);
    nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));

    // Cleanup room 45s after finish
    setTimeout(() => {
      rooms.delete(room.roomId);
    }, 45000);
  }

  function eliminatePlayer(room, target, attacker) {
    if (target.eliminated) return;
    target.hp = 0;
    target.eliminated = true;
    target.status = "eliminated";
    target.isBlocking = false;
    target.isSprinting = false;
    target.vx = 0;
    target.vz = 0;
    target.action = "defeat";
    target.actionUntil = Date.now() + 60000;
    target.eliminatedAt = Date.now();

    if (attacker && attacker.playerId !== target.playerId) {
      attacker.kills += 1;
    }

    nsp.to(room.roomId).emit("arena3d:elimination", {
      targetId: target.playerId,
      targetName: target.name,
      attackerId: attacker?.playerId || null,
      attackerName: attacker?.name || "Arena",
      timestamp: Date.now(),
    });

    const alive = room.players.filter((p) => !p.eliminated && p.hp > 0);
    if (alive.length <= 1) {
      finishMatch(room, resolveWinner(room.players));
    }
  }

  // 20Hz authoritative tick (energy regen, countdown, timer, reconnect timeout, state broadcast)
  const tickInterval = setInterval(() => {
    const now = Date.now();
    for (const [roomId, room] of rooms.entries()) {
      // Remove stale empty rooms
      if (room.players.length === 0 && now - room.createdAt > 15000) {
        rooms.delete(roomId);
        continue;
      }

      // Handle reconnect timeouts
      for (let i = room.players.length - 1; i >= 0; i--) {
        const p = room.players[i];
        if (p.disconnected && p.disconnectedAt && now - p.disconnectedAt > RULES.RECONNECT_GRACE_MS) {
          if (room.status === "waiting" || room.status === "countdown") {
            room.players.splice(i, 1);
            if (room.hostPlayerId === p.playerId && room.players.length > 0) {
              room.hostPlayerId = room.players[0].playerId;
            }
            if (room.status === "countdown" && room.players.length < RULES.MIN_PLAYERS) {
              room.status = "waiting";
              room.countdownSeconds = RULES.COUNTDOWN_SECONDS;
            }
          } else if (room.status === "active" && !p.eliminated) {
            eliminatePlayer(room, p, null);
          }
        }
      }

      if (room.status === "countdown") {
        if (now - room.lastSecondTick >= 1000) {
          room.lastSecondTick = now;
          room.countdownSeconds -= 1;
          if (room.countdownSeconds <= 0) {
            room.status = "active";
            room.startedAt = now;
            room.matchTimerSeconds = RULES.MATCH_DURATION_SECONDS;
            room.players.forEach((p, idx) => {
              const sp = RULES.SPAWN_POINTS[idx % RULES.SPAWN_POINTS.length];
              p.x = sp.x;
              p.y = 0;
              p.z = sp.z;
              p.rotY = sp.rotY;
              p.hp = RULES.MAX_HP;
              p.energy = RULES.MAX_ENERGY;
              p.status = "playing";
              p.action = "idle";
              p.eliminated = false;
            });
            nsp.to(roomId).emit("arena3d:match_start", serializeRoom(room));
          } else {
            nsp.to(roomId).emit("arena3d:countdown", {
              roomId,
              seconds: room.countdownSeconds,
            });
          }
        }
      } else if (room.status === "active") {
        // Passive energy regeneration & action expiry
        for (const p of room.players) {
          if (p.eliminated) continue;
          p.energy = clampEnergy(p.energy + RULES.ENERGY_REGEN_PER_SEC * 0.05);
          if (p.actionUntil > 0 && now > p.actionUntil && p.action !== "defeat") {
            p.action = p.isBlocking ? "block" : "idle";
            p.actionUntil = 0;
          }
        }

        if (now - room.lastSecondTick >= 1000) {
          room.lastSecondTick = now;
          room.matchTimerSeconds -= 1;
          if (room.matchTimerSeconds <= 0) {
            room.matchTimerSeconds = 0;
            finishMatch(room, resolveWinner(room.players));
          }
        }
      }

      if (room.players.length > 0) {
        nsp.to(roomId).emit("arena3d:state", serializeRoom(room));
      }
    }
  }, 50);

  if (typeof tickInterval.unref === "function") {
    tickInterval.unref();
  }

  nsp.on("connection", (socket) => {
    socket.on("arena3d:list_rooms", () => {
      const publicRooms = Array.from(rooms.values())
        .filter((r) => !r.isPrivate && r.status === "waiting" && r.players.length < RULES.MAX_PLAYERS)
        .map((r) => ({
          roomId: r.roomId,
          roomCode: r.roomCode,
          playerCount: r.players.length,
          maxPlayers: RULES.MAX_PLAYERS,
          status: r.status,
        }));
      socket.emit("arena3d:rooms_list", publicRooms);
    });

    socket.on("arena3d:join", (payload = {}) => {
      const {
        mode = "public", // public | create_private | join_private | spectate
        roomCode = "",
        roomId: requestedRoomId = "",
        userId,
        playerId: requestedPlayerId,
        name,
        avatar,
        characterId = "cyber-striker",
      } = payload;

      const playerId = String(requestedPlayerId || `p3d_${userId || socket.id}_${Math.random().toString(36).slice(2, 6)}`);
      const uid = String(userId || playerId);

      // Reconnection check first
      if (requestedRoomId && rooms.has(requestedRoomId)) {
        const existingRoom = rooms.get(requestedRoomId);
        const reconnectPlayer = existingRoom.players.find(
          (p) => (p.playerId === playerId || p.userId === uid) && p.disconnected
        );
        if (reconnectPlayer) {
          reconnectPlayer.disconnected = false;
          reconnectPlayer.disconnectedAt = null;
          reconnectPlayer.socketId = socket.id;
          socket.join(existingRoom.roomId);
          socketToRoom.set(socket.id, { roomId: existingRoom.roomId, playerId: reconnectPlayer.playerId, isSpectator: false });
          socket.emit("arena3d:joined", { playerId: reconnectPlayer.playerId, room: serializeRoom(existingRoom), reconnected: true });
          nsp.to(existingRoom.roomId).emit("arena3d:state", serializeRoom(existingRoom));
          return;
        }
      }

      let room = null;
      if (mode === "create_private") {
        room = createRoom({ isPrivate: true, hostPlayer: { playerId } });
      } else if (mode === "join_private") {
        const normalized = String(roomCode || "").trim().toUpperCase();
        room = Array.from(rooms.values()).find((r) => r.roomCode === normalized || r.roomId === roomCode);
        if (!room) {
          return socket.emit("arena3d:error", { message: `Private room "${normalized}" not found.` });
        }
      } else if (mode === "spectate") {
        room = rooms.get(requestedRoomId) || Array.from(rooms.values()).find((r) => r.roomCode === String(roomCode).trim().toUpperCase());
        if (!room) {
          return socket.emit("arena3d:error", { message: "Match room not found to spectate." });
        }
        room.spectators.add(socket.id);
        socket.join(room.roomId);
        socketToRoom.set(socket.id, { roomId: room.roomId, playerId: null, isSpectator: true });
        socket.emit("arena3d:joined", { playerId: null, isSpectator: true, room: serializeRoom(room) });
        return;
      } else {
        // Public matchmaking: find waiting room with space
        room = Array.from(rooms.values()).find(
          (r) => !r.isPrivate && r.status === "waiting" && r.players.length < RULES.MAX_PLAYERS
        );
        if (!room) {
          room = createRoom({ isPrivate: false, hostPlayer: { playerId } });
        }
      }

      // Rule 2: Late players cannot join an active or countdown match
      if (room.status !== "waiting") {
        return socket.emit("arena3d:error", {
          message: "Match is already starting or in progress. Late players cannot join as fighters.",
          canSpectate: true,
          roomId: room.roomId,
        });
      }

      // Rule 1: Maximum 4 players
      if (room.players.length >= RULES.MAX_PLAYERS) {
        return socket.emit("arena3d:error", { message: "Room is full (maximum 4 players)." });
      }

      // Prevent duplicate same-user in same room
      const dup = room.players.find((p) => p.userId === uid);
      if (dup) {
        dup.socketId = socket.id;
        dup.disconnected = false;
        dup.characterId = characterId || dup.characterId;
        socket.join(room.roomId);
        socketToRoom.set(socket.id, { roomId: room.roomId, playerId: dup.playerId, isSpectator: false });
        socket.emit("arena3d:joined", { playerId: dup.playerId, room: serializeRoom(room) });
        nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
        return;
      }

      const added = addPlayerToRoom(room, {
        socketId: socket.id,
        userId: uid,
        playerId,
        name,
        avatar,
        characterId,
      });

      socket.join(room.roomId);
      socketToRoom.set(socket.id, { roomId: room.roomId, playerId: added.playerId, isSpectator: false });

      socket.emit("arena3d:joined", { playerId: added.playerId, room: serializeRoom(room) });
      nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
    });

    socket.on("arena3d:select_character", ({ characterId } = {}) => {
      const link = socketToRoom.get(socket.id);
      if (!link || link.isSpectator) return;
      const room = rooms.get(link.roomId);
      if (!room || room.status !== "waiting") return;
      const p = room.players.find((pl) => pl.playerId === link.playerId);
      if (p && characterId) {
        p.characterId = String(characterId);
        nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
      }
    });

    socket.on("arena3d:ready", ({ ready } = {}) => {
      const link = socketToRoom.get(socket.id);
      if (!link || link.isSpectator) return;
      const room = rooms.get(link.roomId);
      if (!room || room.status !== "waiting") return;
      const p = room.players.find((pl) => pl.playerId === link.playerId);
      if (!p) return;

      p.ready = typeof ready === "boolean" ? ready : !p.ready;
      p.status = p.ready ? "ready" : "waiting";
      nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
      startCountdownIfReady(room);
    });

    // Fair Play Rule 7: Authoritative movement validation
    socket.on("arena3d:move", (input = {}) => {
      const link = socketToRoom.get(socket.id);
      if (!link || link.isSpectator) return;
      const room = rooms.get(link.roomId);
      if (!room || room.status !== "active") return;
      const p = room.players.find((pl) => pl.playerId === link.playerId);
      if (!p || p.eliminated || p.hp <= 0 || !checkRateLimit(p)) return;

      const now = Date.now();
      const dt = Math.min(0.25, Math.max(0.016, (now - p.lastMoveAt) / 1000));
      p.lastMoveAt = now;

      const nextX = Number(input.x);
      const nextY = Math.max(0, Math.min(4.5, Number(input.y) || 0));
      const nextZ = Number(input.z);
      const nextRotY = Number.isFinite(Number(input.rotY)) ? Number(input.rotY) : p.rotY;

      if (!Number.isFinite(nextX) || !Number.isFinite(nextZ)) return;

      const distMoved = Math.hypot(nextX - p.x, nextZ - p.z);
      const maxAllowedSpeed = (input.action === "dodge" ? RULES.DODGE_SPEED : RULES.RUN_SPEED) * 1.45;
      const maxDist = maxAllowedSpeed * dt + 0.6;

      if (distMoved > maxDist) {
        // Clamp suspicious speed / teleportation back toward valid movement radius
        const ratio = maxDist / distMoved;
        const clamped = resolveArenaCollisions(p.x + (nextX - p.x) * ratio, p.z + (nextZ - p.z) * ratio);
        p.x = clamped.x;
        p.z = clamped.z;
      } else {
        const resolved = resolveArenaCollisions(nextX, nextZ);
        p.x = resolved.x;
        p.z = resolved.z;
      }

      p.y = nextY;
      p.rotY = nextRotY;
      p.vx = Number(input.vx) || 0;
      p.vy = Number(input.vy) || 0;
      p.vz = Number(input.vz) || 0;
      p.isBlocking = Boolean(input.isBlocking) && p.action !== "punch" && p.action !== "kick" && p.action !== "special";
      p.isSprinting = Boolean(input.isSprinting) && !p.isBlocking;

      if (now > p.actionUntil) {
        if (p.isBlocking) p.action = "block";
        else if (p.y > 0.15) p.action = "jump";
        else if (Math.hypot(p.vx, p.vz) > 0.4) p.action = p.isSprinting ? "run" : "walk";
        else p.action = "idle";
      }
    });

    socket.on("arena3d:dodge", () => {
      const link = socketToRoom.get(socket.id);
      if (!link || link.isSpectator) return;
      const room = rooms.get(link.roomId);
      if (!room || room.status !== "active") return;
      const p = room.players.find((pl) => pl.playerId === link.playerId);
      if (!p || p.eliminated || p.hp <= 0 || !checkRateLimit(p)) return;

      const now = Date.now();
      if (now - p.lastDodgeAt < 950) return;
      p.lastDodgeAt = now;
      p.action = "dodge";
      p.actionUntil = now + 280;
    });

    // Rules 3, 4, 5, 7: Authoritative combat validation
    socket.on("arena3d:attack", (payload = {}) => {
      const link = socketToRoom.get(socket.id);
      if (!link || link.isSpectator) return;
      const room = rooms.get(link.roomId);
      if (!room || room.status !== "active") return;

      const attacker = room.players.find((pl) => pl.playerId === link.playerId);
      if (!attacker || attacker.eliminated || attacker.hp <= 0 || !checkRateLimit(attacker)) return;

      const attackType = String(payload.type || "");
      const spec = RULES.ATTACKS[attackType];
      if (!spec) return;

      // Deduplicate attack sequence
      const seq = Number(payload.seq) || 0;
      if (seq > 0 && seq <= attacker.lastAttackSeq) return;
      if (seq > 0) attacker.lastAttackSeq = seq;

      const now = Date.now();
      if (now - (attacker.lastAttackAt[attackType] || 0) < spec.cooldownMs) {
        return; // Cooldown active
      }
      if (attacker.energy < spec.energyCost) {
        return; // Insufficient energy for special
      }

      attacker.lastAttackAt[attackType] = now;
      attacker.energy = clampEnergy(attacker.energy - spec.energyCost);
      attacker.isBlocking = false;
      attacker.action = attackType;
      attacker.actionUntil = now + spec.animMs;

      nsp.to(room.roomId).emit("arena3d:attack_fx", {
        attackerId: attacker.playerId,
        type: attackType,
        x: attacker.x,
        y: attacker.y,
        z: attacker.z,
        rotY: attacker.rotY,
      });

      for (const target of room.players) {
        if (target.playerId === attacker.playerId) continue; // Cannot damage self
        if (!isTargetInRange(attacker, target, attackType)) continue;

        const blocked = Boolean(target.isBlocking);
        const dmg = blocked
          ? Math.round(spec.damage * (1 - RULES.BLOCK_REDUCTION) * 10) / 10
          : spec.damage;

        target.hp = clampHp(target.hp - dmg);
        attacker.damageDealt += dmg;
        if (spec.energyGainOnHit > 0) {
          attacker.energy = clampEnergy(attacker.energy + spec.energyGainOnHit);
        }

        const eliminatedNow = target.hp <= 0;
        if (!eliminatedNow) {
          target.action = blocked ? "block" : "hit";
          target.actionUntil = now + 220;
        }

        nsp.to(room.roomId).emit("arena3d:hit", {
          id: `hit_${now}_${Math.random().toString(36).slice(2, 6)}`,
          attackerId: attacker.playerId,
          attackerName: attacker.name,
          targetId: target.playerId,
          targetName: target.name,
          attackType,
          damage: dmg,
          blocked,
          x: target.x,
          y: target.y + 1.2,
          z: target.z,
          eliminated: eliminatedNow,
          timestamp: now,
        });

        if (eliminatedNow) {
          eliminatePlayer(room, target, attacker);
        }
      }
    });

    socket.on("arena3d:leave", () => {
      const link = socketToRoom.get(socket.id);
      if (!link) return;
      socketToRoom.delete(socket.id);
      const room = rooms.get(link.roomId);
      if (!room) return;
      socket.leave(room.roomId);

      if (link.isSpectator) {
        room.spectators.delete(socket.id);
        return;
      }

      const idx = room.players.findIndex((p) => p.playerId === link.playerId);
      if (idx !== -1) {
        const p = room.players[idx];
        if (room.status === "waiting" || room.status === "countdown") {
          room.players.splice(idx, 1);
          if (room.hostPlayerId === p.playerId && room.players.length > 0) {
            room.hostPlayerId = room.players[0].playerId;
          }
          if (room.status === "countdown" && room.players.length < RULES.MIN_PLAYERS) {
            room.status = "waiting";
            room.countdownSeconds = RULES.COUNTDOWN_SECONDS;
          }
        } else if (room.status === "active" && !p.eliminated) {
          eliminatePlayer(room, p, null);
        }
        nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
      }
    });

    socket.on("disconnect", () => {
      const link = socketToRoom.get(socket.id);
      if (!link) return;
      socketToRoom.delete(socket.id);
      const room = rooms.get(link.roomId);
      if (!room) return;

      if (link.isSpectator) {
        room.spectators.delete(socket.id);
        return;
      }

      const p = room.players.find((pl) => pl.playerId === link.playerId);
      if (p) {
        p.disconnected = true;
        p.disconnectedAt = Date.now();
        nsp.to(room.roomId).emit("arena3d:state", serializeRoom(room));
        if (room.status === "waiting") {
          startCountdownIfReady(room);
        }
      }
    });
  });

  console.log("🎮 3D Multiplayer Battle Arena service active on /arena-3d");
}

module.exports = {
  initArena3DService,
  RULES,
};
