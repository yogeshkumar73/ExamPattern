"use client"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { Arena3DRoomSnapshot, DamageEvent, FighterState } from "@/lib/arena-3d/types"
import { Clock, Eye, Flame, Gamepad2, Maximize2, Minimize2, Pause, RotateCw, Shield, Skull, Users, Volume2, VolumeX, Zap } from "lucide-react"

interface Arena3DHudProps {
  room: Arena3DRoomSnapshot
  localPlayerId: string | null
  isSpectator: boolean
  damageEvents: DamageEvent[]
  killFeed: Array<{ id: string; text: string; timestamp: number }>
  isPaused: boolean
  isMuted: boolean
  isFullscreen: boolean
  isRotateMode?: boolean
  isLandscapeCompact?: boolean
  showConsolePad: boolean
  onToggleConsolePad: () => void
  onTogglePause: () => void
  onToggleMute: () => void
  onToggleFullscreen: () => void
  onToggleRotateMode?: () => void
  onLeaveMatch: () => void
}

function formatTimer(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${rem.toString().padStart(2, "0")}`
}

export function Arena3DHud({
  room,
  localPlayerId,
  isSpectator,
  damageEvents,
  killFeed,
  isPaused,
  isMuted,
  isFullscreen,
  isRotateMode = false,
  isLandscapeCompact = false,
  showConsolePad,
  onToggleConsolePad,
  onTogglePause,
  onToggleMute,
  onToggleFullscreen,
  onToggleRotateMode,
  onLeaveMatch,
}: Arena3DHudProps) {
  const me: FighterState | undefined = room.players.find((p) => p.playerId === localPlayerId)
  const opponents = room.players.filter((p) => p.playerId !== localPlayerId)
  const aliveCount = room.players.filter((p) => !p.eliminated && p.hp > 0).length

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-10 flex flex-col justify-between ${
        isLandscapeCompact ? "p-1.5 sm:p-2.5" : "p-2.5 sm:p-4"
      }`}
    >
      {/* Top HUD Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        {/* Local Fighter HP & Energy */}
        {me ? (
          <div
            className={`bg-black/70 border border-white/15 backdrop-blur-md rounded-2xl space-y-1.5 shadow-xl ${
              isLandscapeCompact ? "p-2 w-40 sm:w-52" : "p-2.5 sm:p-3 w-48 sm:w-68"
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-black text-white truncate max-w-[120px] flex items-center gap-1.5">
                {me.name}
                {me.isBlocking && <Shield className="w-3.5 h-3.5 text-cyan-400" />}
              </span>
              <span className="font-mono font-bold text-emerald-400">
                {Math.ceil(me.hp)}/{me.maxHp} HP
              </span>
            </div>
            <div className="h-2.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-150 rounded-full ${
                  me.hp > 50 ? "bg-emerald-500" : me.hp > 25 ? "bg-amber-500" : "bg-rose-500"
                }`}
                style={{ width: `${Math.max(0, Math.min(100, (me.hp / me.maxHp) * 100))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-white/70">
              <span className="flex items-center gap-1 text-cyan-300 font-bold">
                <Zap className="w-3 h-3" /> Energy {Math.floor(me.energy)}%
              </span>
              <span className="text-amber-300 font-bold">Kills: {me.kills}</span>
            </div>
            <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 to-indigo-400 transition-all duration-150 rounded-full"
                style={{ width: `${Math.max(0, Math.min(100, (me.energy / me.maxEnergy) * 100))}%` }}
              />
            </div>
          </div>
        ) : (
          <Badge className="bg-purple-600/80 text-white border-purple-400/50 px-3 py-1.5 text-xs font-bold flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" /> Spectator Camera
          </Badge>
        )}

        {/* Center Match Timer, Alive Counter & Damage Feed */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 bg-black/75 border border-white/15 backdrop-blur-md rounded-2xl px-3.5 py-2 shadow-xl">
            <div className="flex items-center gap-1.5 text-white font-mono font-black text-sm sm:text-base">
              <Clock className="w-4 h-4 text-cyan-400" />
              {formatTimer(room.matchTimerSeconds)}
            </div>
            <span className="text-white/25">|</span>
            <div className="flex items-center gap-1 text-xs font-bold text-emerald-400">
              <Users className="w-3.5 h-3.5" />
              {aliveCount}/{room.players.length} Alive
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-1 max-w-md">
            {damageEvents.slice(-2).map((ev) => (
              <Badge
                key={ev.id}
                className={`text-[10px] font-black px-2 py-0.5 ${
                  ev.blocked
                    ? "bg-cyan-500/25 text-cyan-200 border border-cyan-400/50"
                    : "bg-rose-600/35 text-rose-100 border border-rose-400/50"
                }`}
              >
                {ev.blocked ? "BLOCKED " : ""}-{ev.damage} HP ({ev.attackType.toUpperCase()}) → {ev.targetName}
              </Badge>
            ))}
          </div>
        </div>

        {/* Right Opponents Health List & Quick Controls */}
        <div className="flex flex-col items-end gap-1.5">
          <div className="pointer-events-auto flex items-center gap-1.5">
            {!isSpectator && (
              <button
                type="button"
                onClick={onToggleConsolePad}
                className={`h-8 px-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 transition-all ${
                  showConsolePad
                    ? "bg-cyan-600/80 border-cyan-300/60 text-white"
                    : "bg-black/70 border-white/15 text-white/75 hover:bg-white/10"
                }`}
                title="Toggle On-Screen Console Buttons"
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Console</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleMute}
              className="w-8 h-8 rounded-xl bg-black/70 border border-white/15 text-white flex items-center justify-center hover:bg-white/10"
              title={isMuted ? "Unmute" : "Mute"}
            >
              {isMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
            </button>
            {onToggleRotateMode && (
              <button
                type="button"
                onClick={onToggleRotateMode}
                className={`h-8 px-2 rounded-xl border text-[11px] font-bold flex items-center gap-1 transition-all ${
                  isRotateMode
                    ? "bg-indigo-600/85 border-indigo-300/60 text-white"
                    : "bg-black/70 border-white/15 text-white hover:bg-white/10"
                }`}
                title="Mobile Rotate / Landscape Full-View Mode"
              >
                <RotateCw className={`w-3.5 h-3.5 ${isRotateMode ? "rotate-90" : ""} transition-transform`} />
                <span className="hidden md:inline">{isRotateMode ? "Portrait" : "Rotate"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="w-8 h-8 rounded-xl bg-black/70 border border-white/15 text-white flex items-center justify-center hover:bg-white/10"
              title="Toggle Fullscreen"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onTogglePause}
              className="w-8 h-8 rounded-xl bg-black/70 border border-white/15 text-white flex items-center justify-center hover:bg-white/10"
              title="Pause (Esc)"
            >
              <Pause className="w-4 h-4" />
            </button>
          </div>

          <div className="hidden sm:flex flex-col gap-1 w-48">
            {opponents.map((opp) => (
              <div
                key={opp.playerId}
                className={`bg-black/65 border rounded-xl px-2.5 py-1.5 text-[11px] backdrop-blur-sm ${
                  opp.eliminated ? "border-rose-500/30 opacity-55" : "border-white/10"
                }`}
              >
                <div className="flex justify-between items-center text-white font-bold mb-1">
                  <span className="truncate max-w-[100px] flex items-center gap-1">
                    {opp.eliminated && <Skull className="w-3 h-3 text-rose-400" />}
                    {opp.name}
                  </span>
                  <span className="font-mono text-[10px] text-white/75">{Math.ceil(opp.hp)} HP</span>
                </div>
                <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-all duration-150"
                    style={{ width: `${Math.max(0, Math.min(100, (opp.hp / opp.maxHp) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Center Status Overlays (Countdown / Eliminated Banner) */}
      <div className="flex flex-col items-center justify-center gap-2 my-auto">
        {room.status === "countdown" && (
          <div className="bg-black/80 border-2 border-cyan-400/60 rounded-3xl px-8 py-5 text-center shadow-2xl animate-in zoom-in-95">
            <div className="text-xs font-black uppercase tracking-widest text-cyan-300">Match Starting In</div>
            <div className="text-5xl sm:text-6xl font-black text-white mt-1">{room.countdownSeconds}</div>
            <div className="text-[11px] text-white/60 mt-1">Prepare your stance!</div>
          </div>
        )}

        {me?.eliminated && room.status === "active" && (
          <div className="bg-rose-950/85 border border-rose-500/50 rounded-2xl px-5 py-3 text-center backdrop-blur-md">
            <div className="text-sm font-black text-rose-300 flex items-center justify-center gap-1.5">
              <Skull className="w-4 h-4" /> ELIMINATED — SPECTATING REMAINING FIGHTERS
            </div>
          </div>
        )}
      </div>

      {/* Kill Feed (positioned safely above bottom console pad) */}
      <div className={`flex items-end justify-between gap-3 ${isLandscapeCompact ? "pb-20 sm:pb-24" : "pb-28 sm:pb-32"}`}>
        <div className="space-y-1 max-w-xs">
          {killFeed.slice(-3).map((kf) => (
            <div
              key={kf.id}
              className="bg-black/75 border border-amber-500/30 rounded-lg px-2.5 py-1 text-[11px] font-bold text-amber-300 flex items-center gap-1.5"
            >
              <Flame className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
              <span className="truncate">{kf.text}</span>
            </div>
          ))}
        </div>

        {!showConsolePad && (
          <div className="hidden lg:flex items-center gap-2 bg-black/65 border border-white/10 rounded-xl px-3 py-1.5 text-[10px] text-white/70 font-mono">
            <span>WASD Move</span>•<span>Shift Run</span>•<span>Space Jump</span>•<span>LMB/J Punch</span>•<span>RMB/K Kick</span>•<span>Q Block</span>•<span>E Special</span>•<span>F Dodge</span>
          </div>
        )}
      </div>

      {/* Pause Overlay */}
      {isPaused && (
        <div className="pointer-events-auto absolute inset-0 z-30 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-zinc-950 border-2 border-white/20 rounded-3xl p-6 w-full max-w-sm text-center space-y-4 shadow-2xl">
            <h3 className="text-2xl font-black text-white">GAME PAUSED</h3>
            <p className="text-xs text-white/60">
              {isSpectator ? "Spectating live 3D Arena match." : "Combat continues in real time during online matches."}
            </p>
            <div className="flex flex-col gap-2.5 pt-2">
              <Button onClick={onTogglePause} className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-black rounded-xl">
                Resume Battle
              </Button>
              <Button onClick={onLeaveMatch} variant="destructive" className="w-full font-bold rounded-xl">
                Leave Match
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
