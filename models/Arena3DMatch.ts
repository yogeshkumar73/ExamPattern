import mongoose from "mongoose";

const Arena3DParticipantSchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, default: "Fighter" },
    avatar: { type: String, default: "" },
    characterId: { type: String, default: "cyber-striker" },
    isBot: { type: Boolean, default: false },
    kills: { type: Number, default: 0 },
    damageDealt: { type: Number, default: 0 },
    hpRemaining: { type: Number, default: 0 },
    eliminated: { type: Boolean, default: false },
    placement: { type: Number, default: 1 },
    xpGained: { type: Number, default: 0 },
    coinsGained: { type: Number, default: 0 },
  },
  { _id: false }
);

const Arena3DMatchSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true, index: true },
  roomCode: { type: String, default: "" },
  mode: { type: String, enum: ["public", "private", "offline"], default: "public" },
  status: { type: String, enum: ["finished", "draw", "cancelled"], default: "finished" },
  winnerId: { type: String, default: null },
  winnerName: { type: String, default: null },
  isDraw: { type: Boolean, default: false },
  reason: { type: String, default: "last_standing" },
  durationSeconds: { type: Number, default: 0 },
  participants: [Arena3DParticipantSchema],
  createdAt: { type: Date, default: Date.now, index: true },
});

if (mongoose.models && (mongoose.models as any).Arena3DMatch) {
  delete (mongoose.models as any).Arena3DMatch;
}

export default mongoose.model("Arena3DMatch", Arena3DMatchSchema);
