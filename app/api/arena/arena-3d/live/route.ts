import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/mongodb";
import Arena3DRoom from "@/models/Arena3DRoom";
import Arena3DMatch from "@/models/Arena3DMatch";
import User from "@/models/User";
import { createNotification, getRecipientsList } from "@/lib/services/notificationService";
import {
  ARENA_3D_RULES,
  clampEnergy,
  clampHp,
  computeDamage,
  isTargetInAttackRange,
  resolveArenaCollisions,
  resolveWinnerByRules,
} from "@/lib/arena-3d/rules";
import { CHARACTERS_3D, DEFAULT_ROOM_RULES, type AttackType, type FighterState, type RoomRulesConfig } from "@/lib/arena-3d/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BATTLE_SERVICE_URL = process.env.BATTLE_SERVICE_URL || "http://127.0.0.1:8001";

interface ServerFighter extends FighterState {
  lastMoveAt: number;
  lastAttackAt: Record<AttackType, number>;
  lastDodgeAt: number;
  lastAttackSeq: number;
  botMeta?: {
    lastDodgeAt: number;
    strafeDir: number;
    nextDecisionAt: number;
  };
}

interface LiveRoomEvent {
  id: string;
  type: string;
  data: any;
  ts: number;
}

interface LiveRoom {
  roomId: string;
  roomCode: string;
  isPrivate: boolean;
  hostPlayerId: string;
  hostUserId: string;
  hostName: string;
  status: "waiting" | "countdown" | "active" | "finished";
  countdownSeconds: number;
  matchTimerSeconds: number;
  rules: RoomRulesConfig;
  players: ServerFighter[];
  spectators: Set<string>;
  winnerId: string | null;
  winnerName: string | null;
  winnerTeam: "alpha" | "beta" | "solo" | null;
  isDraw: boolean;
  winReason: string | null;
  events: LiveRoomEvent[];
  inviteLink: string;
  startedAt: number | null;
  endedAt: number | null;
  lastSecondTick: number;
  lastBotTick: number;
  createdAt: number;
  matchPersisted: boolean;
}

type StreamListener = (event: string, data: any) => void;

function getStore() {
  const g = globalThis as any;
  if (!g.__auraArena3DLiveStore) {
    g.__auraArena3DLiveStore = {
      rooms: new Map<string, LiveRoom>(),
      listeners: new Map<string, Set<StreamListener>>(),
      tickerStarted: false,
    };
  }
  return g.__auraArena3DLiveStore as {
    rooms: Map<string, LiveRoom>;
    listeners: Map<string, Set<StreamListener>>;
    tickerStarted: boolean;
  };
}

function broadcastRoomEvent(roomId: string, event: string, data: any) {
  const { listeners } = getStore();
  const set = listeners.get(roomId);
  if (!set) return;
  for (const cb of set) {
    try {
      cb(event, data);
    } catch {}
  }
}

function emitRoomEvent(room: LiveRoom, event: string, data: any) {
  if (!Array.isArray(room.events)) room.events = [];
  const ts = Date.now();
  const ev: LiveRoomEvent = {
    id: `${event}_${ts}_${Math.random().toString(36).slice(2, 7)}`,
    type: event,
    data,
    ts,
  };
  room.events.push(ev);
  if (room.events.length > 35) {
    room.events = room.events.slice(-35);
  }
  broadcastRoomEvent(room.roomId, event, data);
}

async function saveRoomToDb(room: LiveRoom): Promise<void> {
  try {
    await dbConnect();
    await Arena3DRoom.updateOne(
      { roomId: room.roomId },
      {
        $set: {
          roomId: room.roomId,
          roomCode: room.roomCode,
          isPrivate: room.isPrivate,
          hostPlayerId: room.hostPlayerId,
          hostUserId: room.hostUserId,
          hostName: room.hostName,
          status: room.status,
          countdownSeconds: room.countdownSeconds,
          matchTimerSeconds: room.matchTimerSeconds,
          rules: room.rules,
          players: room.players,
          spectators: Array.from(room.spectators),
          winnerId: room.winnerId,
          winnerName: room.winnerName,
          winnerTeam: room.winnerTeam,
          isDraw: room.isDraw,
          winReason: room.winReason,
          events: (room.events || []).slice(-35),
          inviteLink: room.inviteLink,
          playerCount: room.players.length,
          startedAt: room.startedAt,
          endedAt: room.endedAt,
          lastSecondTick: room.lastSecondTick,
          lastBotTick: room.lastBotTick,
        },
      },
      { upsert: true }
    );
  } catch (err) {
    console.warn("[Arena3D Live] DB save warning:", (err as Error)?.message || err);
  }
}

function hydrateRoomDoc(doc: any): LiveRoom {
  const existing = getStore().rooms.get(doc.roomId);
  const hydrated: LiveRoom = {
    roomId: doc.roomId,
    roomCode: doc.roomCode,
    isPrivate: Boolean(doc.isPrivate),
    hostPlayerId: doc.hostPlayerId || (doc.players?.[0]?.playerId) || `p3d_${doc.hostUserId}`,
    hostUserId: doc.hostUserId,
    hostName: doc.hostName || "Host",
    status: doc.status || "waiting",
    countdownSeconds: typeof doc.countdownSeconds === "number" ? doc.countdownSeconds : (doc.rules?.countdownSeconds || 10),
    matchTimerSeconds: typeof doc.matchTimerSeconds === "number" ? doc.matchTimerSeconds : (doc.rules?.matchDurationSeconds || 180),
    rules: sanitizeRules(doc.rules),
    players: Array.isArray(doc.players) ? doc.players : [],
    spectators: new Set(Array.isArray(doc.spectators) ? doc.spectators : []),
    winnerId: doc.winnerId || null,
    winnerName: doc.winnerName || null,
    winnerTeam: doc.winnerTeam || null,
    isDraw: Boolean(doc.isDraw),
    winReason: doc.winReason || null,
    events: Array.isArray(doc.events) ? doc.events : [],
    inviteLink: doc.inviteLink || `/?step=arena&tab=arena-3d&roomCode=${doc.roomCode}&roomId=${doc.roomId}`,
    startedAt: doc.startedAt || null,
    endedAt: doc.endedAt || null,
    lastSecondTick: doc.lastSecondTick || Date.now(),
    lastBotTick: doc.lastBotTick || Date.now(),
    createdAt: doc.createdAt ? new Date(doc.createdAt).getTime() : Date.now(),
    matchPersisted: Boolean(existing?.matchPersisted || doc.status === "finished"),
  };
  getStore().rooms.set(hydrated.roomId, hydrated);
  return hydrated;
}

function serializeRoom(room: LiveRoom) {
  return {
    roomId: room.roomId,
    roomCode: room.roomCode,
    isPrivate: room.isPrivate,
    hostPlayerId: room.hostPlayerId,
    hostUserId: room.hostUserId,
    status: room.status,
    countdownSeconds: room.countdownSeconds,
    matchTimerSeconds: room.matchTimerSeconds,
    maxPlayers: room.rules.maxPlayers,
    minPlayers: 2,
    spectatorCount: room.spectators.size,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    winnerTeam: room.winnerTeam,
    isDraw: room.isDraw,
    winReason: room.winReason,
    rules: room.rules,
    inviteLink: room.inviteLink,
    players: room.players.map((p) => ({
      playerId: p.playerId,
      userId: p.userId,
      name: p.name,
      avatar: p.avatar,
      characterId: p.characterId,
      team: p.team || "solo",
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
      maxHp: p.maxHp,
      energy: p.energy,
      maxEnergy: p.maxEnergy,
      isBlocking: p.isBlocking,
      isSprinting: p.isSprinting,
      action: p.action,
      actionUntil: p.actionUntil,
      kills: p.kills,
      damageDealt: Math.round(p.damageDealt),
      eliminated: p.eliminated,
      eliminatedAt: p.eliminatedAt,
    })),
  };
}

function sanitizeRules(raw: any): RoomRulesConfig {
  const maxPlayers = Math.max(2, Math.min(6, Number(raw?.maxPlayers) || DEFAULT_ROOM_RULES.maxPlayers));
  const matchDurationSeconds = Math.max(30, Math.min(900, Number(raw?.matchDurationSeconds) || DEFAULT_ROOM_RULES.matchDurationSeconds));
  const countdownSeconds = Math.max(3, Math.min(30, Number(raw?.countdownSeconds) || DEFAULT_ROOM_RULES.countdownSeconds));
  const startingHp = Math.max(50, Math.min(300, Number(raw?.startingHp) || DEFAULT_ROOM_RULES.startingHp));
  const specialEnergyCost = Math.max(10, Math.min(100, Number(raw?.specialEnergyCost) || DEFAULT_ROOM_RULES.specialEnergyCost));
  const validDiffs = ["beginner", "intermediate", "advanced", "expert", "master", "grandmaster"];
  const difficulty = validDiffs.includes(raw?.difficulty) ? raw.difficulty : "intermediate";
  return {
    teamMode: raw?.teamMode === "team" ? "team" : "ffa",
    difficulty,
    matchDurationSeconds,
    countdownSeconds,
    maxPlayers,
    startingHp,
    friendlyFire: Boolean(raw?.friendlyFire),
    specialEnergyCost,
    allowBots: raw?.allowBots !== false,
  };
}

function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "3D-";
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function computeScore(p: ServerFighter, isWinner: boolean): number {
  return Math.round(p.kills * 120 + p.damageDealt * 1.5 + p.hp * 2 + (isWinner ? 200 : 0));
}

async function persistFinishedMatch(room: LiveRoom, summary: any) {
  if (room.matchPersisted) return;
  room.matchPersisted = true;

  const g = globalThis as any;
  if (!Array.isArray(g.__auraArena3DMatchesMemory)) g.__auraArena3DMatchesMemory = [];
  const memDoc = {
    roomId: room.roomId,
    roomCode: room.roomCode,
    mode: room.isPrivate ? "private" : "public",
    status: room.isDraw ? "draw" : "finished",
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    isDraw: room.isDraw,
    reason: room.winReason || "last_standing",
    durationSeconds: summary.durationSeconds,
    participants: summary.rankings,
    createdAt: new Date().toISOString(),
  };
  if (!g.__auraArena3DMatchesMemory.some((m: any) => m.roomId === room.roomId)) {
    g.__auraArena3DMatchesMemory.unshift(memDoc);
    if (g.__auraArena3DMatchesMemory.length > 50) g.__auraArena3DMatchesMemory.pop();
  }

  try {
    await dbConnect();
    await Arena3DRoom.updateOne({ roomId: room.roomId }, { $set: { status: "finished" } }).catch(() => {});

    const existing = await Arena3DMatch.findOne({ roomId: room.roomId }).lean();
    if (!existing) {
      await Arena3DMatch.create(memDoc);

      for (const r of summary.rankings) {
        if (r.isBot || !r.userId) continue;
        try {
          let user: any = null;
          if (mongoose.Types.ObjectId.isValid(r.userId)) {
            user = await User.findById(r.userId).catch(() => null);
          }
          if (!user) {
            user = await User.findOne({ $or: [{ customId: r.userId }, { email: r.userId }] }).catch(() => null);
          }
          if (user) {
            user.xp = (user.xp || 0) + (r.xpGained || 0);
            user.coins = (user.coins || 0) + (r.coinsGained || 0);
            user.arenaPoints = (user.arenaPoints || 0) + (r.placement === 1 && !room.isDraw ? 30 : 10);
            user.totalBattles = (user.totalBattles || 0) + 1;
            if (room.isDraw) user.draws = (user.draws || 0) + 1;
            else if (r.placement === 1) {
              user.wins = (user.wins || 0) + 1;
              user.currentStreak = (user.currentStreak || 0) + 1;
              user.bestStreak = Math.max(user.bestStreak || 0, user.currentStreak);
            } else {
              user.losses = (user.losses || 0) + 1;
              user.currentStreak = 0;
            }
            const decided = (user.wins || 0) + (user.losses || 0);
            user.winRate = decided > 0 ? Math.round(((user.wins || 0) / decided) * 100) : 0;
            user.level = Math.max(1, Math.floor(Math.sqrt(user.xp / 100)) + 1);
            await user.save();
          }
        } catch {}
      }
    }
  } catch (err) {
    console.warn("[Arena3D Live] Persist match warning:", (err as Error)?.message || err);
  }
}

function finishMatch(room: LiveRoom, outcome: ReturnType<typeof resolveWinnerByRules>) {
  if (room.status === "finished") return;
  room.status = "finished";
  room.endedAt = Date.now();
  room.winnerId = outcome.winnerId;
  room.winnerName = outcome.winnerName;
  room.winnerTeam = (outcome.winnerTeam as any) || null;
  room.isDraw = outcome.isDraw;
  room.winReason = outcome.reason;

  const durationSeconds = room.startedAt ? Math.max(1, Math.round((room.endedAt - room.startedAt) / 1000)) : 0;

  const sorted = [...room.players].sort((a, b) => {
    if (room.rules.teamMode === "team" && outcome.winnerTeam) {
      const aWinTeam = a.team === outcome.winnerTeam;
      const bWinTeam = b.team === outcome.winnerTeam;
      if (aWinTeam !== bWinTeam) return aWinTeam ? -1 : 1;
    }
    if (a.playerId === outcome.winnerId) return -1;
    if (b.playerId === outcome.winnerId) return 1;
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
    if (b.hp !== a.hp) return b.hp - a.hp;
    if (b.kills !== a.kills) return b.kills - a.kills;
    return b.damageDealt - a.damageDealt;
  });

  const diffMult =
    room.rules.difficulty === "grandmaster"
      ? 1.6
      : room.rules.difficulty === "master"
      ? 1.4
      : room.rules.difficulty === "expert"
      ? 1.25
      : 1.0;

  const rankings = sorted.map((p, idx) => {
    const placement = idx + 1;
    const isWinner =
      !room.isDraw &&
      (room.rules.teamMode === "team" ? p.team === outcome.winnerTeam : p.playerId === outcome.winnerId);
    const score = computeScore(p, isWinner);
    const xpGained = Math.round((isWinner ? 150 + p.kills * 40 : room.isDraw ? 85 + p.kills * 30 : Math.max(35, 65 - idx * 10 + p.kills * 25)) * diffMult);
    const coinsGained = Math.round((isWinner ? 75 + p.kills * 20 : room.isDraw ? 40 : 20 + p.kills * 10) * diffMult);

    return {
      playerId: p.playerId,
      userId: p.userId,
      name: p.name,
      avatar: p.avatar,
      characterId: p.characterId,
      team: p.team || "solo",
      isBot: p.isBot,
      placement,
      score,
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
    teamMode: room.rules.teamMode,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    winnerTeam: room.winnerTeam,
    isDraw: room.isDraw,
    reason: room.winReason,
    durationSeconds,
    rankings,
  };

  emitRoomEvent(room, "match_end", summary);
  emitRoomEvent(room, "room_state", serializeRoom(room));
  persistFinishedMatch(room, summary);
  saveRoomToDb(room);

  setTimeout(() => {
    const { rooms, listeners } = getStore();
    rooms.delete(room.roomId);
    listeners.delete(room.roomId);
  }, 60_000);
}

function executeAttack(room: LiveRoom, attacker: ServerFighter, type: AttackType, seq?: number) {
  const spec = ARENA_3D_RULES.ATTACKS[type];
  if (!spec) return false;
  if (attacker.eliminated || attacker.hp <= 0) return false;

  const now = Date.now();
  if (seq && seq > 0 && seq <= attacker.lastAttackSeq) return false;
  if (seq && seq > 0) attacker.lastAttackSeq = seq;

  if (now - (attacker.lastAttackAt[type] || 0) < spec.cooldownMs) return false;
  const energyCost = type === "special" ? room.rules.specialEnergyCost : spec.energyCost;
  if (attacker.energy < energyCost) return false;

  attacker.lastAttackAt[type] = now;
  attacker.energy = clampEnergy(attacker.energy - energyCost);
  attacker.isBlocking = false;
  attacker.action = type;
  attacker.actionUntil = now + spec.animMs;

  emitRoomEvent(room, "attack_fx", {
    attackerId: attacker.playerId,
    type,
    x: attacker.x,
    y: attacker.y,
    z: attacker.z,
    rotY: attacker.rotY,
  });

  for (const target of room.players) {
    if (target.playerId === attacker.playerId) continue;
    // Team friendly fire rule check
    if (
      room.rules.teamMode === "team" &&
      !room.rules.friendlyFire &&
      target.team === attacker.team
    ) {
      continue;
    }
    if (!isTargetInAttackRange(attacker, target, type)) continue;

    const blocked = Boolean(target.isBlocking);
    const dmg = computeDamage(spec.damage, blocked);
    target.hp = clampHp(target.hp - dmg, target.maxHp);
    attacker.damageDealt += dmg;
    if (spec.energyGainOnHit > 0) {
      attacker.energy = clampEnergy(attacker.energy + spec.energyGainOnHit);
    }

    const eliminatedNow = target.hp <= 0;
    if (!eliminatedNow) {
      target.action = blocked ? "block" : "hit";
      target.actionUntil = now + 220;
    }

    emitRoomEvent(room, "hit", {
      id: `hit_${now}_${Math.random().toString(36).slice(2, 6)}`,
      attackerId: attacker.playerId,
      attackerName: attacker.name,
      targetId: target.playerId,
      targetName: target.name,
      attackType: type,
      damage: dmg,
      blocked,
      x: target.x,
      y: target.y + 1.2,
      z: target.z,
      eliminated: eliminatedNow,
      timestamp: now,
    });

    if (eliminatedNow) {
      target.hp = 0;
      target.eliminated = true;
      target.status = "eliminated";
      target.isBlocking = false;
      target.action = "defeat";
      target.actionUntil = now + 60000;
      target.eliminatedAt = now;
      attacker.kills += 1;

      emitRoomEvent(room, "elimination", {
        targetId: target.playerId,
        targetName: target.name,
        attackerId: attacker.playerId,
        attackerName: attacker.name,
        timestamp: now,
      });
    }
  }

  // Check if match should end
  if (room.rules.teamMode === "team") {
    const aliveAlpha = room.players.filter((p) => !p.eliminated && p.hp > 0 && p.team === "alpha").length;
    const aliveBeta = room.players.filter((p) => !p.eliminated && p.hp > 0 && p.team === "beta").length;
    if (aliveAlpha === 0 || aliveBeta === 0) {
      finishMatch(room, resolveWinnerByRules(room.players, "team"));
    }
  } else {
    const alive = room.players.filter((p) => !p.eliminated && p.hp > 0).length;
    if (alive <= 1) {
      finishMatch(room, resolveWinnerByRules(room.players, "ffa"));
    }
  }

  return true;
}

function startCountdown(room: LiveRoom) {
  if (room.status !== "waiting") return;
  if (room.players.length < 2) return;
  room.status = "countdown";
  room.countdownSeconds = room.rules.countdownSeconds;
  room.lastSecondTick = Date.now();
  emitRoomEvent(room, "countdown", { seconds: room.countdownSeconds });
  emitRoomEvent(room, "room_state", serializeRoom(room));
}

function advanceRoomSimulation(room: LiveRoom, now = Date.now()): boolean {
  let changed = false;

  if (room.status === "countdown") {
    if (now - room.lastSecondTick >= 1000) {
      const elapsedSec = Math.max(1, Math.floor((now - room.lastSecondTick) / 1000));
      room.lastSecondTick = now;
      room.countdownSeconds -= elapsedSec;
      changed = true;
      if (room.countdownSeconds <= 0) {
        room.status = "active";
        room.startedAt = now;
        room.lastBotTick = now;
        room.matchTimerSeconds = room.rules.matchDurationSeconds;
        room.players.forEach((p, idx) => {
          const sp = ARENA_3D_RULES.SPAWN_POINTS[idx % ARENA_3D_RULES.SPAWN_POINTS.length];
          p.x = sp.x;
          p.y = 0;
          p.z = sp.z;
          p.rotY = sp.rotY;
          p.hp = room.rules.startingHp;
          p.maxHp = room.rules.startingHp;
          p.energy = ARENA_3D_RULES.MAX_ENERGY;
          p.status = "playing";
          p.action = "idle";
          p.eliminated = false;
        });
        emitRoomEvent(room, "match_start", serializeRoom(room));
      } else {
        emitRoomEvent(room, "countdown", { seconds: room.countdownSeconds });
      }
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
    }
  } else if (room.status === "active") {
    const dtBot = Math.min(0.25, Math.max(0.016, (now - room.lastBotTick) / 1000));
    if (now - room.lastBotTick >= 70) {
      room.lastBotTick = now;
      changed = true;

      const alive = room.players.filter((p) => !p.eliminated && p.hp > 0);
      for (const p of room.players) {
        if (p.eliminated) continue;
        p.energy = clampEnergy(p.energy + ARENA_3D_RULES.ENERGY_REGEN_PER_SEC * dtBot);
        if (p.actionUntil > 0 && now > p.actionUntil && p.action !== "defeat") {
          p.action = p.isBlocking ? "block" : "idle";
          p.actionUntil = 0;
        }

        if (p.isBot && room.status === "active") {
          const meta = p.botMeta || { lastDodgeAt: 0, strafeDir: 1, nextDecisionAt: 0 };
          p.botMeta = meta;
          const targets = alive.filter(
            (t) => t.playerId !== p.playerId && (room.rules.teamMode !== "team" || t.team !== p.team)
          );
          if (targets.length > 0) {
            let nearest = targets[0];
            let minD = Math.hypot(nearest.x - p.x, nearest.z - p.z);
            for (const t of targets.slice(1)) {
              const d = Math.hypot(t.x - p.x, t.z - p.z);
              if (d < minD) {
                minD = d;
                nearest = t;
              }
            }
            const dx = nearest.x - p.x;
            const dz = nearest.z - p.z;
            p.rotY = Math.atan2(dx, dz);

            if (now > meta.nextDecisionAt) {
              meta.nextDecisionAt = now + 500 + Math.random() * 500;
              if (Math.random() < 0.25) meta.strafeDir *= -1;
              p.isBlocking = minD < 3.2 && nearest.action !== "idle" && Math.random() < 0.3;
            }

            if (minD > 2.3) {
              const spd = minD > 6 ? ARENA_3D_RULES.RUN_SPEED * 0.85 : ARENA_3D_RULES.WALK_SPEED;
              const pos = resolveArenaCollisions(
                p.x + (dx / Math.max(0.01, minD)) * spd * dtBot,
                p.z + (dz / Math.max(0.01, minD)) * spd * dtBot
              );
              p.x = pos.x;
              p.z = pos.z;
              if (now > p.actionUntil) p.action = spd > 7 ? "run" : "walk";
            } else if (!p.isBlocking) {
              if (p.energy >= room.rules.specialEnergyCost && Math.random() < 0.25) {
                executeAttack(room, p, "special");
              } else if (Math.random() < 0.45) {
                executeAttack(room, p, "kick");
              } else {
                executeAttack(room, p, "punch");
              }
            }
          }
        }
      }
    }

    if (now - room.lastSecondTick >= 1000) {
      const elapsedSec = Math.max(1, Math.floor((now - room.lastSecondTick) / 1000));
      room.lastSecondTick = now;
      room.matchTimerSeconds = Math.max(0, room.matchTimerSeconds - elapsedSec);
      changed = true;
      if (room.matchTimerSeconds <= 0) {
        finishMatch(room, resolveWinnerByRules(room.players, room.rules.teamMode));
      }
    }

    if (changed) {
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
    }
  }

  return changed;
}

function ensureRoomTicker() {
  const store = getStore();
  if (store.tickerStarted) return;
  store.tickerStarted = true;

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [roomId, room] of store.rooms.entries()) {
      if (room.players.length === 0 && now - room.createdAt > 10 * 60 * 1000) {
        store.rooms.delete(roomId);
        store.listeners.delete(roomId);
        continue;
      }
      advanceRoomSimulation(room, now);
    }
  }, 100);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
}

async function resolveRoom(roomId?: string | null, roomCode?: string | null, preferDb = false): Promise<LiveRoom | null> {
  const { rooms } = getStore();
  const normCode = roomCode ? roomCode.trim().toUpperCase() : "";

  if (!preferDb) {
    if (roomId && rooms.has(roomId)) {
      return rooms.get(roomId)!;
    }
    if (normCode) {
      for (const r of rooms.values()) {
        if (r.roomCode === normCode) return r;
      }
    }
  }

  if (roomId || normCode) {
    try {
      await dbConnect();
      const query: any = roomId ? { roomId } : { roomCode: normCode };
      const doc: any = await Arena3DRoom.findOne(query).lean();
      if (doc) {
        return hydrateRoomDoc(doc);
      }
    } catch {}
  }

  // Fallback to in-memory cache if DB was offline
  if (roomId && rooms.has(roomId)) return rooms.get(roomId)!;
  if (normCode) {
    for (const r of rooms.values()) {
      if (r.roomCode === normCode) return r;
    }
  }

  return null;
}

export async function GET(req: NextRequest) {
  try {
    ensureRoomTicker();
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "rooms";
    const roomId = searchParams.get("roomId");
    const roomCode = searchParams.get("roomCode");

    if (action === "rooms") {
      const { rooms } = getStore();
      const roomMap = new Map<string, any>();

      try {
        await dbConnect();
        const dbDocs = await Arena3DRoom.find({
          isPrivate: false,
          status: { $in: ["waiting", "countdown", "active"] },
          expiresAt: { $gt: new Date() },
        })
          .sort({ createdAt: -1 })
          .limit(20)
          .lean();
        for (const doc of dbDocs as any[]) {
          const r = hydrateRoomDoc(doc);
          if (r.players.length === 0) continue;
          roomMap.set(r.roomId, {
            roomId: r.roomId,
            roomCode: r.roomCode,
            hostName: r.hostName,
            status: r.status,
            playerCount: r.players.length,
            maxPlayers: r.rules.maxPlayers,
            teamMode: r.rules.teamMode,
            difficulty: r.rules.difficulty,
            matchDurationSeconds: r.rules.matchDurationSeconds,
            inviteLink: r.inviteLink,
          });
        }
      } catch {}

      for (const r of rooms.values()) {
        if (!r.isPrivate && (r.status === "waiting" || r.status === "countdown" || r.status === "active") && r.players.length > 0 && !roomMap.has(r.roomId)) {
          roomMap.set(r.roomId, {
            roomId: r.roomId,
            roomCode: r.roomCode,
            hostName: r.hostName,
            status: r.status,
            playerCount: r.players.length,
            maxPlayers: r.rules.maxPlayers,
            teamMode: r.rules.teamMode,
            difficulty: r.rules.difficulty,
            matchDurationSeconds: r.rules.matchDurationSeconds,
            inviteLink: r.inviteLink,
          });
        }
      }

      return NextResponse.json(
        { success: true, rooms: Array.from(roomMap.values()) },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (action === "lookup") {
      const room = await resolveRoom(roomId, roomCode, true);
      if (!room) {
        return NextResponse.json({ success: false, active: false, error: "Room not found or expired." }, { status: 404 });
      }
      return NextResponse.json({ success: true, active: true, room: serializeRoom(room) });
    }

    if (action === "poll") {
      const room = await resolveRoom(roomId, roomCode, true);
      if (!room) {
        return NextResponse.json({ success: false, error: "Room not found or expired." }, { status: 404 });
      }
      const sinceTs = Number(searchParams.get("sinceTs") || 0);
      const changed = advanceRoomSimulation(room, Date.now());
      if (changed) {
        await saveRoomToDb(room);
      }
      const recentEvents = (room.events || []).filter((ev) => ev.ts > sinceTs);
      return NextResponse.json(
        {
          success: true,
          room: serializeRoom(room),
          events: recentEvents,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (action === "stream") {
      const room = await resolveRoom(roomId, roomCode, true);
      if (!room) {
        return NextResponse.json({ error: "Room not found" }, { status: 404 });
      }

      const { listeners } = getStore();
      if (!listeners.has(room.roomId)) {
        listeners.set(room.roomId, new Set());
      }

      const encoder = new TextEncoder();
      let closed = false;
      let listenerFn: StreamListener | null = null;
      let heartbeatTimer: NodeJS.Timeout | null = null;
      let dbSyncTimer: NodeJS.Timeout | null = null;
      const deliveredEventIds = new Set<string>((room.events || []).map((e) => e.id));

      const stream = new ReadableStream({
        start(controller) {
          const push = (eventName: string, data: any) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`));
            } catch {
              cleanup();
            }
          };

          const cleanup = () => {
            if (closed) return;
            closed = true;
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            if (dbSyncTimer) clearInterval(dbSyncTimer);
            if (listenerFn) {
              listeners.get(room.roomId)?.delete(listenerFn);
            }
            try {
              controller.close();
            } catch {}
          };

          listenerFn = push;
          listeners.get(room.roomId)!.add(push);
          push("room_state", serializeRoom(room));

          // Cross-container DB sync so SSE also delivers updates from other serverless instances
          let syncing = false;
          dbSyncTimer = setInterval(async () => {
            if (closed || syncing) return;
            syncing = true;
            try {
              const latest = await resolveRoom(room.roomId, null, true);
              if (!latest || closed) return;
              const simChanged = advanceRoomSimulation(latest, Date.now());
              if (simChanged) {
                await saveRoomToDb(latest);
              }
              for (const ev of latest.events || []) {
                if (!deliveredEventIds.has(ev.id)) {
                  deliveredEventIds.add(ev.id);
                  push(ev.type, ev.data);
                }
              }
              push("room_state", serializeRoom(latest));
            } catch {} finally {
              syncing = false;
            }
          }, 450);

          heartbeatTimer = setInterval(() => {
            push("heartbeat", { ts: Date.now() });
          }, 12000);

          req.signal?.addEventListener("abort", cleanup, { once: true });
        },
        cancel() {
          closed = true;
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          if (dbSyncTimer) clearInterval(dbSyncTimer);
          if (listenerFn) {
            listeners.get(room.roomId)?.delete(listenerFn);
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          "X-Protocol": "FastAPI-Multicast-FullDuplex",
        },
      });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "GET live error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  ensureRoomTicker();
  try {
    const body = await req.json();
    const { action } = body;
    const { rooms } = getStore();
    const origin = req.nextUrl.origin;

    if (action === "create") {
      const { isPrivate = false, userId, name = "Host", avatar = "", characterId = "cyber-striker", rules: rawRules } = body;
      if (!userId) return NextResponse.json({ error: "userId is required" }, { status: 400 });

      const rules = sanitizeRules(rawRules);
      const roomId = `a3d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      let roomCode = generateRoomCode();
      while (Array.from(rooms.values()).some((r) => r.roomCode === roomCode)) {
        roomCode = generateRoomCode();
      }

      const playerId = `p3d_${userId}_${Math.random().toString(36).slice(2, 6)}`;
      const spawn = ARENA_3D_RULES.SPAWN_POINTS[0];
      const hostPlayer: ServerFighter = {
        playerId,
        userId: String(userId),
        name: String(name).slice(0, 28),
        avatar: String(avatar || ""),
        characterId,
        team: rules.teamMode === "team" ? "alpha" : "solo",
        isBot: false,
        status: "ready",
        ready: true,
        disconnected: false,
        x: spawn.x,
        y: 0,
        z: spawn.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rotY: spawn.rotY,
        hp: rules.startingHp,
        maxHp: rules.startingHp,
        energy: 100,
        maxEnergy: 100,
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
      };

      const invitePath = `/?step=arena&tab=arena-3d&roomCode=${roomCode}&roomId=${roomId}&isPublic=${!isPrivate}`;
      const room: LiveRoom = {
        roomId,
        roomCode,
        isPrivate: Boolean(isPrivate),
        hostPlayerId: playerId,
        hostUserId: String(userId),
        hostName: String(name),
        status: "waiting",
        countdownSeconds: rules.countdownSeconds,
        matchTimerSeconds: rules.matchDurationSeconds,
        rules,
        players: [hostPlayer],
        spectators: new Set(),
        winnerId: null,
        winnerName: null,
        winnerTeam: null,
        isDraw: false,
        winReason: null,
        events: [],
        inviteLink: `${origin}${invitePath}`,
        startedAt: null,
        endedAt: null,
        lastSecondTick: Date.now(),
        lastBotTick: Date.now(),
        createdAt: Date.now(),
        matchPersisted: false,
      };

      rooms.set(roomId, room);

      // Await MongoDB persistence so invite links/codes work immediately across serverless instances
      await saveRoomToDb(room);

      fetch(`${BATTLE_SERVICE_URL}/api/v1/arena-3d/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPrivate: room.isPrivate, userId, name, avatar, characterId, rules }),
        signal: AbortSignal.timeout(1200),
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        playerId,
        room: serializeRoom(room),
        inviteLink: room.inviteLink,
      });
    }

    if (action === "join") {
      const { mode = "public", roomId, roomCode, userId, name = "Fighter", avatar = "", characterId = "cyber-striker", team, spectate = false } = body;
      if (!userId) return NextResponse.json({ error: "userId is required" }, { status: 400 });

      let room = await resolveRoom(roomId, roomCode, true);

      // Public matchmaking fallback: find open public waiting room in MongoDB or memory, else create one
      if (!room && mode === "public" && !roomCode) {
        try {
          await dbConnect();
          const openDocs = await Arena3DRoom.find({
            isPrivate: false,
            status: "waiting",
            expiresAt: { $gt: new Date() },
          })
            .sort({ createdAt: -1 })
            .limit(10)
            .lean();
          for (const doc of openDocs as any[]) {
            const hydrated = hydrateRoomDoc(doc);
            if (hydrated.players.length < hydrated.rules.maxPlayers) {
              room = hydrated;
              break;
            }
          }
        } catch {}

        if (!room) {
          room =
            Array.from(rooms.values()).find(
              (r) => !r.isPrivate && r.status === "waiting" && r.players.length < r.rules.maxPlayers
            ) || null;
        }
        if (!room) {
          const createReq = new NextRequest(req.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "create", isPrivate: false, userId, name, avatar, characterId, rules: body.rules }),
          });
          return POST(createReq);
        }
      }

      if (!room) {
        return NextResponse.json({ success: false, error: `Room "${roomCode || roomId}" not found or expired.` }, { status: 404 });
      }

      if (spectate || mode === "spectate") {
        room.spectators.add(String(userId));
        await saveRoomToDb(room);
        return NextResponse.json({ success: true, playerId: null, isSpectator: true, room: serializeRoom(room) });
      }

      const existing = room.players.find((p) => p.userId === String(userId));
      if (existing) {
        existing.disconnected = false;
        existing.characterId = characterId || existing.characterId;
        await saveRoomToDb(room);
        broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
        return NextResponse.json({ success: true, playerId: existing.playerId, room: serializeRoom(room) });
      }

      if (room.status !== "waiting") {
        return NextResponse.json(
          { success: false, error: "Match is already in progress. You can spectate instead.", canSpectate: true, roomId: room.roomId },
          { status: 409 }
        );
      }
      if (room.players.length >= room.rules.maxPlayers) {
        return NextResponse.json({ success: false, error: `Room is full (${room.rules.maxPlayers} max players).` }, { status: 409 });
      }

      const idx = room.players.length;
      const spawn = ARENA_3D_RULES.SPAWN_POINTS[idx % ARENA_3D_RULES.SPAWN_POINTS.length];
      let assignedTeam: "solo" | "alpha" | "beta" = "solo";
      if (room.rules.teamMode === "team") {
        const alphaCount = room.players.filter((p) => p.team === "alpha").length;
        const betaCount = room.players.filter((p) => p.team === "beta").length;
        assignedTeam = team === "alpha" || team === "beta" ? team : alphaCount <= betaCount ? "alpha" : "beta";
      }

      const playerId = `p3d_${userId}_${Math.random().toString(36).slice(2, 6)}`;
      const joinedPlayer: ServerFighter = {
        playerId,
        userId: String(userId),
        name: String(name).slice(0, 28),
        avatar: String(avatar || ""),
        characterId,
        team: assignedTeam,
        isBot: false,
        status: "waiting",
        ready: false,
        disconnected: false,
        x: spawn.x,
        y: 0,
        z: spawn.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rotY: spawn.rotY,
        hp: room.rules.startingHp,
        maxHp: room.rules.startingHp,
        energy: 100,
        maxEnergy: 100,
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
      };

      room.players.push(joinedPlayer);
      if (room.players.length === 1) {
        room.hostPlayerId = playerId;
        room.hostUserId = String(userId);
      }

      await saveRoomToDb(room);
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      return NextResponse.json({ success: true, playerId, room: serializeRoom(room) });
    }

    // Actions requiring an existing room
    const isHighFreqMove = action === "move";
    const room = await resolveRoom(body.roomId, body.roomCode, !isHighFreqMove);
    if (!room) {
      return NextResponse.json({ success: false, error: "Active room not found" }, { status: 404 });
    }

    const player = room.players.find((p) => p.playerId === body.playerId);
    const callerIsHost = Boolean(
      player && (player.playerId === room.hostPlayerId || (player.userId && player.userId === room.hostUserId))
    );

    if (action === "update_rules") {
      if (room.status !== "waiting") return NextResponse.json({ error: "Cannot change rules after start" }, { status: 400 });
      if (!callerIsHost) return NextResponse.json({ error: "Only host can update rules" }, { status: 403 });
      room.rules = sanitizeRules({ ...room.rules, ...body.rules });
      room.countdownSeconds = room.rules.countdownSeconds;
      room.matchTimerSeconds = room.rules.matchDurationSeconds;
      room.players.forEach((p, i) => {
        p.hp = room.rules.startingHp;
        p.maxHp = room.rules.startingHp;
        if (room.rules.teamMode === "team" && p.team === "solo") {
          p.team = i % 2 === 0 ? "alpha" : "beta";
        } else if (room.rules.teamMode === "ffa") {
          p.team = "solo";
        }
      });
      await saveRoomToDb(room);
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "switch_team" && player && room.status === "waiting") {
      if (room.rules.teamMode === "team") {
        player.team = body.team === "beta" ? "beta" : "alpha";
        await saveRoomToDb(room);
        broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      }
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "select_character" && player && room.status === "waiting") {
      player.characterId = body.characterId || player.characterId;
      await saveRoomToDb(room);
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "add_bot" && room.status === "waiting") {
      if (!room.rules.allowBots || room.players.length >= room.rules.maxPlayers) {
        return NextResponse.json({ error: "Room full or bots disabled" }, { status: 400 });
      }
      const idx = room.players.length;
      const botChar = CHARACTERS_3D[idx % CHARACTERS_3D.length];
      const spawn = ARENA_3D_RULES.SPAWN_POINTS[idx % ARENA_3D_RULES.SPAWN_POINTS.length];
      const alphaN = room.players.filter((p) => p.team === "alpha").length;
      const betaN = room.players.filter((p) => p.team === "beta").length;
      const botId = `bot_${Date.now()}_${idx}`;
      room.players.push({
        playerId: botId,
        userId: botId,
        name: `${botChar.name} (AI)`,
        avatar: "",
        characterId: botChar.id,
        team: room.rules.teamMode === "team" ? (alphaN <= betaN ? "alpha" : "beta") : "solo",
        isBot: true,
        status: "ready",
        ready: true,
        disconnected: false,
        x: spawn.x,
        y: 0,
        z: spawn.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rotY: spawn.rotY,
        hp: room.rules.startingHp,
        maxHp: room.rules.startingHp,
        energy: 100,
        maxEnergy: 100,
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
        botMeta: { lastDodgeAt: 0, strafeDir: idx % 2 === 0 ? 1 : -1, nextDecisionAt: 0 },
      });
      await saveRoomToDb(room);
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "ready" && player && room.status === "waiting") {
      player.ready = typeof body.ready === "boolean" ? body.ready : !player.ready;
      player.status = player.ready ? "ready" : "waiting";
      broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      if (room.players.length >= 2 && room.players.every((p) => p.ready)) {
        startCountdown(room);
      }
      await saveRoomToDb(room);
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "force_start" && room.status === "waiting") {
      if (!callerIsHost) return NextResponse.json({ error: "Only host can start" }, { status: 403 });
      if (room.players.length < 2) return NextResponse.json({ error: "Need at least 2 players (or add an AI Fighter)" }, { status: 400 });
      room.players.forEach((p) => {
        p.ready = true;
        p.status = "ready";
      });
      startCountdown(room);
      await saveRoomToDb(room);
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "start_with_bot" && room.status === "waiting") {
      if (!callerIsHost) return NextResponse.json({ error: "Only host can start" }, { status: 403 });
      if (room.players.length < 2) {
        if (!room.rules.allowBots) {
          return NextResponse.json({ error: "Need at least 2 human players (AI Fighters disabled)" }, { status: 400 });
        }
        const idx = room.players.length;
        const botChar = CHARACTERS_3D[idx % CHARACTERS_3D.length];
        const spawn = ARENA_3D_RULES.SPAWN_POINTS[idx % ARENA_3D_RULES.SPAWN_POINTS.length];
        const alphaN = room.players.filter((p) => p.team === "alpha").length;
        const betaN = room.players.filter((p) => p.team === "beta").length;
        const botId = `bot_${Date.now()}_${idx}`;
        room.players.push({
          playerId: botId,
          userId: botId,
          name: `${botChar.name} (AI)`,
          avatar: "",
          characterId: botChar.id,
          team: room.rules.teamMode === "team" ? (alphaN <= betaN ? "alpha" : "beta") : "solo",
          isBot: true,
          status: "ready",
          ready: true,
          disconnected: false,
          x: spawn.x,
          y: 0,
          z: spawn.z,
          vx: 0,
          vy: 0,
          vz: 0,
          rotY: spawn.rotY,
          hp: room.rules.startingHp,
          maxHp: room.rules.startingHp,
          energy: 100,
          maxEnergy: 100,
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
          botMeta: { lastDodgeAt: 0, strafeDir: idx % 2 === 0 ? 1 : -1, nextDecisionAt: 0 },
        });
      }
      room.players.forEach((p) => {
        p.ready = true;
        p.status = "ready";
      });
      startCountdown(room);
      await saveRoomToDb(room);
      return NextResponse.json({ success: true, room: serializeRoom(room) });
    }

    if (action === "move" && player && room.status === "active" && !player.eliminated) {
      const now = Date.now();
      const dt = Math.min(0.25, Math.max(0.016, (now - player.lastMoveAt) / 1000));
      player.lastMoveAt = now;
      const nextX = Number(body.x);
      const nextY = Math.max(0, Math.min(4.5, Number(body.y) || 0));
      const nextZ = Number(body.z);
      if (Number.isFinite(nextX) && Number.isFinite(nextZ)) {
        const dist = Math.hypot(nextX - player.x, nextZ - player.z);
        const maxDist = (body.action === "dodge" ? ARENA_3D_RULES.DODGE_SPEED : ARENA_3D_RULES.RUN_SPEED) * 1.45 * dt + 0.7;
        const resolved =
          dist > maxDist
            ? resolveArenaCollisions(
                player.x + ((nextX - player.x) * maxDist) / dist,
                player.z + ((nextZ - player.z) * maxDist) / dist
              )
            : resolveArenaCollisions(nextX, nextZ);
        player.x = resolved.x;
        player.z = resolved.z;
        player.y = nextY;
        if (Number.isFinite(Number(body.rotY))) player.rotY = Number(body.rotY);
        player.isBlocking = Boolean(body.isBlocking) && now > player.actionUntil;
        player.isSprinting = Boolean(body.isSprinting) && !player.isBlocking;
        if (now > player.actionUntil) {
          player.action = body.action || "idle";
        }
        // Positional update in MongoDB so concurrent players never overwrite each other
        try {
          await dbConnect();
          await Arena3DRoom.updateOne(
            { roomId: room.roomId, "players.playerId": player.playerId },
            {
              $set: {
                "players.$.x": player.x,
                "players.$.y": player.y,
                "players.$.z": player.z,
                "players.$.rotY": player.rotY,
                "players.$.isBlocking": player.isBlocking,
                "players.$.isSprinting": player.isSprinting,
                "players.$.action": player.action,
                "players.$.lastMoveAt": now,
              },
            }
          );
        } catch {}
      }
      return NextResponse.json({ success: true });
    }

    if (action === "dodge" && player && room.status === "active" && !player.eliminated) {
      const now = Date.now();
      if (now - player.lastDodgeAt >= ARENA_3D_RULES.DODGE_COOLDOWN_MS) {
        player.lastDodgeAt = now;
        player.action = "dodge";
        player.actionUntil = now + ARENA_3D_RULES.DODGE_DURATION_MS;
        await saveRoomToDb(room);
      }
      return NextResponse.json({ success: true });
    }

    if (action === "attack" && player && room.status === "active") {
      const ok = executeAttack(room, player, body.type as AttackType, Number(body.seq));
      if (ok) {
        await saveRoomToDb(room);
      }
      return NextResponse.json({ success: ok });
    }

    if (action === "invite") {
      try {
        await dbConnect();
      } catch {
        return NextResponse.json({ success: false, error: "Database unavailable for notifications" }, { status: 503 });
      }
      const senderName = String(body.senderName || room.hostName || "Host").replace(/[<>]/g, "").slice(0, 40);
      const senderId = String(body.senderId || room.hostUserId).slice(0, 120);
      const recipientIds: string[] = Array.isArray(body.recipientIds) ? body.recipientIds.slice(0, 30) : [];
      const broadcastAll = Boolean(body.broadcastAll);

      let targets: Array<{ id: string; email?: string; name?: string }> = [];
      if (broadcastAll) {
        const recipients = await getRecipientsList(senderId).catch(() => []);
        targets = (recipients || []).slice(0, 25).map((r: any) => ({
          id: String(r._id || r.id),
          email: r.email,
          name: r.name,
        }));
      } else {
        for (const rId of recipientIds) {
          if (typeof rId !== "string" || !mongoose.Types.ObjectId.isValid(rId)) continue;
          const u: any = await User.findById(rId).select("_id email name").lean().catch(() => null);
          if (u) targets.push({ id: String(u._id), email: u.email, name: u.name });
        }
      }

      const invitePath = `/?step=arena&tab=arena-3d&roomCode=${room.roomCode}&roomId=${room.roomId}&isPublic=${!room.isPrivate}`;
      const modeLabel = room.rules.teamMode === "team" ? "Team 3D Fight" : "3D Battle Arena";
      let sentCount = 0;

      for (const t of targets) {
        if (t.id === senderId) continue;
        await createNotification({
          userId: t.id,
          recipientEmail: t.email || "",
          recipientName: t.name || "",
          senderId,
          senderName,
          title: `🎮 ${modeLabel} Invite (${room.roomCode})`,
          message: `${senderName} invited you to a ${room.isPrivate ? "Private" : "Public"} 3D Arena match (${room.rules.difficulty}, ${room.rules.matchDurationSeconds}s)! Click to join Room ${room.roomCode}.`,
          category: "battle_challenge",
          priority: "high",
          actionUrl: invitePath,
        });
        sentCount += 1;
      }

      return NextResponse.json({ success: true, sentCount, inviteLink: room.inviteLink });
    }

    if (action === "leave") {
      if (player) {
        room.players = room.players.filter((p) => p.playerId !== player.playerId);
        if (room.hostPlayerId === player.playerId && room.players.length > 0) {
          const nextHuman = room.players.find((p) => !p.isBot) || room.players[0];
          room.hostPlayerId = nextHuman.playerId;
          room.hostUserId = nextHuman.userId;
        }
        await saveRoomToDb(room);
        broadcastRoomEvent(room.roomId, "room_state", serializeRoom(room));
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err: any) {
    console.error("[Arena3D Live] Error:", err);
    return NextResponse.json({ success: false, error: err?.message || "Live 3D room error" }, { status: 500 });
  }
}
