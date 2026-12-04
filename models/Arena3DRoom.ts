import mongoose from "mongoose";

const Arena3DRoomSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true, index: true },
  roomCode: { type: String, required: true, index: true },
  isPrivate: { type: Boolean, default: false },
  hostPlayerId: { type: String, default: "" },
  hostUserId: { type: String, required: true },
  hostName: { type: String, default: "Host" },
  status: { type: String, enum: ["waiting", "countdown", "active", "finished"], default: "waiting" },
  countdownSeconds: { type: Number, default: 10 },
  matchTimerSeconds: { type: Number, default: 180 },
  rules: {
    teamMode: { type: String, enum: ["ffa", "team"], default: "ffa" },
    difficulty: { type: String, default: "intermediate" },
    matchDurationSeconds: { type: Number, default: 180 },
    countdownSeconds: { type: Number, default: 10 },
    maxPlayers: { type: Number, default: 4 },
    startingHp: { type: Number, default: 100 },
    friendlyFire: { type: Boolean, default: false },
    specialEnergyCost: { type: Number, default: 40 },
    allowBots: { type: Boolean, default: true },
  },
  players: { type: [mongoose.Schema.Types.Mixed], default: [] },
  spectators: { type: [String], default: [] },
  winnerId: { type: String, default: null },
  winnerName: { type: String, default: null },
  winnerTeam: { type: String, default: null },
  isDraw: { type: Boolean, default: false },
  winReason: { type: String, default: null },
  events: { type: [mongoose.Schema.Types.Mixed], default: [] },
  inviteLink: { type: String, default: "" },
  playerCount: { type: Number, default: 1 },
  startedAt: { type: Number, default: null },
  endedAt: { type: Number, default: null },
  lastSecondTick: { type: Number, default: () => Date.now() },
  lastBotTick: { type: Number, default: () => Date.now() },
  createdAt: { type: Date, default: Date.now, index: true },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 6 * 60 * 60 * 1000) },
});

if (mongoose.models && (mongoose.models as any).Arena3DRoom) {
  delete (mongoose.models as any).Arena3DRoom;
}

export default mongoose.model("Arena3DRoom", Arena3DRoomSchema);
