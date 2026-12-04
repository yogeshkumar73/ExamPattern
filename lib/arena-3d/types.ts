export type CharacterId = "cyber-striker" | "titan-vanguard" | "shadow-ronin" | "nova-spark";

export interface CharacterSpec {
  id: CharacterId;
  name: string;
  title: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  emissiveColor: string;
  specialName: string;
  speedBonus: number; // cosmetic / minor feel modifier within server limits
  styleTag: string;
}

export const CHARACTERS_3D: CharacterSpec[] = [
  {
    id: "cyber-striker",
    name: "Kael Volt",
    title: "Cyber Striker",
    description: "Balanced agile brawler with plasma gauntlets and shockwave combos.",
    primaryColor: "#3b82f6",
    accentColor: "#06b6d4",
    emissiveColor: "#22d3ee",
    specialName: "Plasma Shockwave",
    speedBonus: 1.0,
    styleTag: "Balanced",
  },
  {
    id: "titan-vanguard",
    name: "Brutus Core",
    title: "Titan Vanguard",
    description: "Heavy armored colossus built for close-quarters arena control.",
    primaryColor: "#f59e0b",
    accentColor: "#ef4444",
    emissiveColor: "#fbbf24",
    specialName: "Seismic Slam",
    speedBonus: 0.97,
    styleTag: "Heavy",
  },
  {
    id: "shadow-ronin",
    name: "Vex Kage",
    title: "Shadow Ronin",
    description: "Swift stealth duelist specializing in quick dodges and counter-kicks.",
    primaryColor: "#8b5cf6",
    accentColor: "#ec4899",
    emissiveColor: "#c084fc",
    specialName: "Void Slash",
    speedBonus: 1.03,
    styleTag: "Agile",
  },
  {
    id: "nova-spark",
    name: "Aria Solaris",
    title: "Nova Spark",
    description: "Solar-powered martial artist unleashing radiant burst strikes.",
    primaryColor: "#10b981",
    accentColor: "#a3e635",
    emissiveColor: "#34d399",
    specialName: "Solar Flare",
    speedBonus: 1.01,
    styleTag: "Tactical",
  },
];

export type PlayerMatchStatus = "waiting" | "ready" | "playing" | "eliminated";
export type TeamId = "solo" | "alpha" | "beta";
export type ArenaDifficulty = "beginner" | "intermediate" | "advanced" | "expert" | "master" | "grandmaster";

export interface RoomRulesConfig {
  teamMode: "ffa" | "team";
  difficulty: ArenaDifficulty;
  matchDurationSeconds: number;
  countdownSeconds: number;
  maxPlayers: number;
  startingHp: number;
  friendlyFire: boolean;
  specialEnergyCost: number;
  allowBots: boolean;
}

export const DEFAULT_ROOM_RULES: RoomRulesConfig = {
  teamMode: "ffa",
  difficulty: "intermediate",
  matchDurationSeconds: 180,
  countdownSeconds: 10,
  maxPlayers: 4,
  startingHp: 100,
  friendlyFire: false,
  specialEnergyCost: 40,
  allowBots: true,
};
export type FighterAction =
  | "idle"
  | "walk"
  | "run"
  | "jump"
  | "dodge"
  | "punch"
  | "kick"
  | "special"
  | "block"
  | "hit"
  | "defeat";

export type AttackType = "punch" | "kick" | "special";

export interface FighterState {
  playerId: string;
  userId: string;
  name: string;
  avatar: string;
  characterId: CharacterId;
  team?: TeamId;
  isBot: boolean;
  status: PlayerMatchStatus;
  ready: boolean;
  disconnected: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotY: number;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  isBlocking: boolean;
  isSprinting: boolean;
  action: FighterAction;
  actionUntil: number;
  kills: number;
  damageDealt: number;
  eliminated: boolean;
  eliminatedAt: number | null;
}

export type RoomStatus = "waiting" | "countdown" | "active" | "finished";

export interface Arena3DRoomSnapshot {
  roomId: string;
  roomCode: string;
  isPrivate: boolean;
  hostPlayerId: string;
  hostUserId?: string;
  status: RoomStatus;
  countdownSeconds: number;
  matchTimerSeconds: number;
  maxPlayers: number;
  minPlayers: number;
  players: FighterState[];
  spectatorCount: number;
  winnerId: string | null;
  winnerName: string | null;
  winnerTeam?: TeamId | null;
  isDraw: boolean;
  winReason: string | null;
  rules?: RoomRulesConfig;
  inviteLink?: string;
}

export interface KeyBindings {
  forward: string;
  backward: string;
  left: string;
  right: string;
  jump: string;
  run: string;
  special: string;
  block: string;
  dodge: string;
  punchKey: string;
  kickKey: string;
  pause: string;
}

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  forward: "KeyW",
  backward: "KeyS",
  left: "KeyA",
  right: "KeyD",
  jump: "Space",
  run: "ShiftLeft",
  special: "KeyE",
  block: "KeyQ",
  dodge: "KeyF",
  punchKey: "KeyJ",
  kickKey: "KeyK",
  pause: "Escape",
};

export interface AudioSettings {
  masterVolume: number; // 0..1
  musicVolume: number;  // 0..1
  sfxVolume: number;    // 0..1
  muted: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  masterVolume: 0.75,
  musicVolume: 0.45,
  sfxVolume: 0.85,
  muted: false,
};

export type ControlMode = "auto" | "desktop" | "touch";

export interface DamageEvent {
  id: string;
  attackerId: string;
  attackerName: string;
  targetId: string;
  targetName: string;
  attackType: AttackType;
  damage: number;
  blocked: boolean;
  x: number;
  y: number;
  z: number;
  eliminated: boolean;
  timestamp: number;
}

export interface MatchResultSummary {
  roomId: string;
  roomCode?: string;
  mode: "public" | "private" | "offline";
  teamMode?: "ffa" | "team";
  winnerId: string | null;
  winnerName: string | null;
  winnerTeam?: TeamId | null;
  isDraw: boolean;
  reason: string;
  durationSeconds: number;
  rankings: Array<{
    playerId: string;
    userId: string;
    name: string;
    characterId: CharacterId;
    team?: TeamId;
    isBot: boolean;
    placement: number;
    score?: number;
    kills: number;
    damageDealt: number;
    hpRemaining: number;
    eliminated: boolean;
    xpGained: number;
    coinsGained: number;
  }>;
}
