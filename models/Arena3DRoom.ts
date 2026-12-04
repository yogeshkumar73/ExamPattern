import mongoose from "mongoose";

const Arena3DRoomSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true, index: true },
  roomCode: { type: String, required: true, index: true },
  isPrivate: { type: Boolean, default: false },
  hostUserId: { type: String, required: true },
  hostName: { type: String, default: "Host" },
  status: { type: String, enum: ["waiting", "countdown", "active", "finished"], default: "waiting" },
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
  inviteLink: { type: String, default: "" },
  playerCount: { type: Number, default: 1 },
  createdAt: { type: Date, default: Date.now, index: true },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 6 * 60 * 60 * 1000) },
});

if (mongoose.models && (mongoose.models as any).Arena3DRoom) {
  delete (mongoose.models as any).Arena3DRoom;
}

export default mongoose.model("Arena3DRoom", Arena3DRoomSchema);
