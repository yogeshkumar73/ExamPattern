import type { AttackType, FighterState } from "./types";

/**
 * Authoritative 3D Multiplayer Battle Arena Rules & Physics Constants
 * Mirrored on server/arena-3d-service.js so offline AI matches and
 * client-side prediction share the exact same ruleset.
 */
export const ARENA_3D_RULES = {
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 4,
  COUNTDOWN_SECONDS: 10,
  MATCH_DURATION_SECONDS: 180,
  MAX_HP: 100,
  MAX_ENERGY: 100,
  ENERGY_REGEN_PER_SEC: 8,
  SPECIAL_ENERGY_COST: 40,
  BLOCK_DAMAGE_REDUCTION: 0.70, // 70% reduction -> 30% passes through
  ARENA_RADIUS: 18.5,
  PLAYER_RADIUS: 0.75,
  WALK_SPEED: 6.8,
  RUN_SPEED: 10.6,
  BLOCK_SPEED: 3.4,
  DODGE_SPEED: 16.0,
  DODGE_DURATION_MS: 280,
  DODGE_COOLDOWN_MS: 950,
  JUMP_VELOCITY: 9.2,
  GRAVITY: 24.0,
  ATTACKS: {
    punch: {
      damage: 5,
      cooldownMs: 400,
      range: 2.5,
      coneCos: 0.15, // ~81 deg forward cone
      energyGainOnHit: 6,
      energyCost: 0,
      animMs: 260,
    },
    kick: {
      damage: 10,
      cooldownMs: 700,
      range: 2.9,
      coneCos: 0.25, // ~75 deg forward cone
      energyGainOnHit: 10,
      energyCost: 0,
      animMs: 360,
    },
    special: {
      damage: 20,
      cooldownMs: 2500,
      range: 4.3,
      coneCos: -1.0, // 360 deg shockwave around attacker
      energyGainOnHit: 0,
      energyCost: 40,
      animMs: 520,
    },
  } as Record<
    AttackType,
    {
      damage: number;
      cooldownMs: number;
      range: number;
      coneCos: number;
      energyGainOnHit: number;
      energyCost: number;
      animMs: number;
    }
  >,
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
    { x: -8, z: -8, rotY: Math.PI / 4 },
    { x: 8, z: 8, rotY: (-3 * Math.PI) / 4 },
  ],
} as const;

export function clampHp(hp: number, maxHp: number = ARENA_3D_RULES.MAX_HP): number {
  return Math.max(0, Math.min(maxHp, Math.round(hp * 10) / 10));
}

export function clampEnergy(energy: number): number {
  return Math.max(0, Math.min(ARENA_3D_RULES.MAX_ENERGY, Math.round(energy * 10) / 10));
}

export function computeDamage(rawDamage: number, isBlocking: boolean): number {
  const effective = isBlocking ? rawDamage * (1 - ARENA_3D_RULES.BLOCK_DAMAGE_REDUCTION) : rawDamage;
  return Math.round(effective * 10) / 10;
}

export function resolveArenaCollisions(x: number, z: number): { x: number; z: number } {
  let nx = x;
  let nz = z;

  // Resolve obstacle pillars
  for (const p of ARENA_3D_RULES.PILLARS) {
    const dx = nx - p.x;
    const dz = nz - p.z;
    const dist = Math.hypot(dx, dz);
    const minDist = p.r + ARENA_3D_RULES.PLAYER_RADIUS;
    if (dist < minDist) {
      if (dist < 0.001) {
        nx = p.x + minDist;
      } else {
        nx = p.x + (dx / dist) * minDist;
        nz = p.z + (dz / dist) * minDist;
      }
    }
  }

  // Clamp inside circular arena boundary
  const maxR = ARENA_3D_RULES.ARENA_RADIUS - ARENA_3D_RULES.PLAYER_RADIUS;
  const distFromCenter = Math.hypot(nx, nz);
  if (distFromCenter > maxR) {
    nx = (nx / distFromCenter) * maxR;
    nz = (nz / distFromCenter) * maxR;
  }

  return { x: nx, z: nz };
}

export function isTargetInAttackRange(
  attacker: Pick<FighterState, "x" | "y" | "z" | "rotY">,
  target: Pick<FighterState, "x" | "y" | "z" | "eliminated">,
  type: AttackType
): boolean {
  if (target.eliminated) return false;
  const spec = ARENA_3D_RULES.ATTACKS[type];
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

/**
 * Rule 6: Determine match winner (supports FFA and Team Alpha vs Team Beta).
 * 1) Last surviving player/team wins.
 * 2) On timer expiry: highest remaining HP wins.
 * 3) If HP is equal: highest elimination (kill) count wins.
 * 4) If still tied: declare a draw.
 */
export function resolveWinnerByRules(
  players: FighterState[],
  teamMode: "ffa" | "team" = "ffa"
): {
  winnerId: string | null;
  winnerName: string | null;
  winnerTeam?: "alpha" | "beta" | "solo" | null;
  isDraw: boolean;
  reason: string;
} {
  const alive = players.filter((p) => !p.eliminated && p.hp > 0);
  if (alive.length === 0) {
    return {
      winnerId: null,
      winnerName: null,
      winnerTeam: null,
      isDraw: true,
      reason: "mutual_elimination",
    };
  }

  if (teamMode === "team") {
    const aliveAlpha = alive.filter((p) => p.team === "alpha");
    const aliveBeta = alive.filter((p) => p.team === "beta");
    if (aliveAlpha.length > 0 && aliveBeta.length === 0) {
      const mvp = [...players.filter((p) => p.team === "alpha")].sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt)[0];
      return {
        winnerId: mvp?.playerId || aliveAlpha[0].playerId,
        winnerName: "Team Alpha",
        winnerTeam: "alpha",
        isDraw: false,
        reason: "team_last_standing",
      };
    }
    if (aliveBeta.length > 0 && aliveAlpha.length === 0) {
      const mvp = [...players.filter((p) => p.team === "beta")].sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt)[0];
      return {
        winnerId: mvp?.playerId || aliveBeta[0].playerId,
        winnerName: "Team Beta",
        winnerTeam: "beta",
        isDraw: false,
        reason: "team_last_standing",
      };
    }
    const alphaHp = aliveAlpha.reduce((s, p) => s + p.hp, 0);
    const betaHp = aliveBeta.reduce((s, p) => s + p.hp, 0);
    const alphaKills = players.filter((p) => p.team === "alpha").reduce((s, p) => s + p.kills, 0);
    const betaKills = players.filter((p) => p.team === "beta").reduce((s, p) => s + p.kills, 0);
    if (alphaHp === betaHp && alphaKills === betaKills) {
      return { winnerId: null, winnerName: null, winnerTeam: null, isDraw: true, reason: "timer_draw" };
    }
    const winTeam = alphaHp !== betaHp ? (alphaHp > betaHp ? "alpha" : "beta") : alphaKills > betaKills ? "alpha" : "beta";
    const mvp = [...players.filter((p) => p.team === winTeam)].sort((a, b) => b.kills - a.kills || b.hp - a.hp)[0];
    return {
      winnerId: mvp?.playerId || null,
      winnerName: winTeam === "alpha" ? "Team Alpha" : "Team Beta",
      winnerTeam: winTeam,
      isDraw: false,
      reason: alphaHp !== betaHp ? "team_highest_hp" : "team_kill_tiebreaker",
    };
  }

  if (alive.length === 1) {
    return {
      winnerId: alive[0].playerId,
      winnerName: alive[0].name,
      winnerTeam: "solo",
      isDraw: false,
      reason: "last_standing",
    };
  }

  const sorted = [...alive].sort((a, b) => {
    if (b.hp !== a.hp) return b.hp - a.hp;
    return b.kills - a.kills;
  });

  const top = sorted[0];
  const second = sorted[1];
  if (top.hp === second.hp && top.kills === second.kills) {
    return {
      winnerId: null,
      winnerName: null,
      winnerTeam: null,
      isDraw: true,
      reason: "timer_draw",
    };
  }

  return {
    winnerId: top.playerId,
    winnerName: top.name,
    winnerTeam: "solo",
    isDraw: false,
    reason: top.hp !== second.hp ? "highest_hp" : "kill_tiebreaker",
  };
}
