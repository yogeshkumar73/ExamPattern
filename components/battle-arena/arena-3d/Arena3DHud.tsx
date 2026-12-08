"use client"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CHARACTERS_3D, type Arena3DRoomSnapshot, type DamageEvent, type FighterState } from "@/lib/arena-3d/types"
import {
  Clock,
  Cpu,
  Crosshair,
  Eye,
  Flame,
  Gamepad2,
  Maximize2,
  Minimize2,
  Pause,
  RotateCw,
  Shield,
  Skull,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react"

export interface FloatingDamagePopup {
  id: string
  x: number
  y: number
  text: string
  blocked: boolean
  isSpecial?: boolean
  createdAt: number
}

interface Arena3DHudProps {
  room: Arena3DRoomSnapshot
  localPlayerId: string | null
  isSpectator: boolean
  damageEvents: DamageEvent[]
  floatingPopups?: FloatingDamagePopup[]
  killFeed: Array<{ id: string; text: string; timestamp: number }>
  comboCount?: number
  targetInfo?: { name: string; dist: number; inRange: boolean } | null
  engineStatus?: { mode: "python-ws" | "online-sse" | "local"; pingMs: number | null; fps: number }
  autoAim?: boolean
  onToggleAutoAim?: () => void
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
  floatingPopups = [],
  killFeed,
  comboCount = 0,
  targetInfo = null,
  engineStatus = { mode: "local", pingMs: null, fps: 60 },
  autoAim = true,
  onToggleAutoAim,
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
  const myChar = me ? CHARACTERS_3D.find((c) => c.id === me.characterId) : undefined
  const opponents = room.players.filter((p) => p.playerId !== localPlayerId)
  const aliveCount = room.players.filter((p) => !p.eliminated && p.hp > 0).length
  const specialCost = room.rules?.specialEnergyCost ?? 40
  const specialReady = Boolean(me && me.energy >= specialCost)

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-10 flex flex-col justify-between overflow-hidden ${
        isLandscapeCompact ? "p-1.5 sm:p-2.5" : "p-2.5 sm:p-4"
      }`}
    >
      {/* Projected 3D->2D Floating Damage Popups */}
      {floatingPopups.map((fp) => (
        <div
          key={fp.id}
          className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 font-black drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)] transition-all duration-500 animate-in fade-in zoom-in-75 ${
            fp.blocked
              ? "text-xs sm:text-sm text-cyan-300"
              : fp.isSpecial
              ? "text-lg sm:text-2xl text-amber-300"
              : "text-sm sm:text-base text-rose-400"
          }`}
          style={{ left: `${fp.x}px`, top: `${fp.y}px` }}
        >
          {fp.text}
        </div>
      ))}

      {/* Top HUD Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        {/* Local Fighter HP, Energy, Character & Target Lock */}
        {me ? (
          <div className="flex flex-col gap-1.5">
            <div
              className={`bg-slate-950/75 border border-white/15 backdrop-blur-md rounded-2xl space-y-1.5 shadow-2xl ${
                isLandscapeCompact ? "p-2 w-44 sm:w-56" : "p-2.5 sm:p-3 w-52 sm:w-72"
              }`}
              style={{ borderColor: myChar ? `${myChar.primaryColor}60` : undefined }}
            >
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-black text-white truncate flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                    style={{ backgroundColor: myChar?.emissiveColor || "#22d3ee" }}
                  />
                  <span className="truncate">{me.name}</span>
                  {me.isBlocking && <Shield className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />}
                </span>
                <span className="font-mono font-bold text-emerald-400 flex-shrink-0">
                  {Math.ceil(me.hp)}/{me.maxHp}
                </span>
              </div>
              <div className="h-2.5 bg-white/10 rounded-full overflow-hidden p-[1px]">
                <div
                  className={`h-full transition-all duration-150 rounded-full ${
                    me.hp > 50 ? "bg-gradient-to-r from-emerald-500 to-teal-400" : me.hp > 25 ? "bg-amber-500" : "bg-rose-500 animate-pulse"
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, (me.hp / me.maxHp) * 100))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-white/75">
                <span className={`flex items-center gap-1 font-bold ${specialReady ? "text-amber-300" : "text-cyan-300"}`}>
                  <Zap className="w-3 h-3" /> {Math.floor(me.energy)}%
                  {specialReady && (
                    <span className="ml-1 px-1.5 py-0.2 rounded bg-rose-500/30 border border-rose-400/50 text-[9px] text-rose-200 font-black animate-pulse">
                      SPECIAL READY
                    </span>
                  )}
                </span>
                <span className="text-amber-300 font-black">KO: {me.kills}</span>
              </div>
              <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 rounded-full ${
                    specialReady
                      ? "bg-gradient-to-r from-amber-400 via-rose-500 to-purple-500"
                      : "bg-gradient-to-r from-cyan-400 to-indigo-400"
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, (me.energy / me.maxEnergy) * 100))}%` }}
                />
              </div>
            </div>

            {/* Active Target Lock & Combo */}
            <div className="flex flex-wrap items-center gap-1.5">
              {targetInfo && (
                <div
                  className={`px-2.5 py-1 rounded-xl border backdrop-blur-md text-[10px] font-bold flex items-center gap-1.5 shadow-lg ${
                    targetInfo.inRange
                      ? "bg-rose-950/75 border-rose-400/60 text-rose-200"
                      : "bg-slate-950/70 border-white/15 text-white/75"
                  }`}
                >
                  <Crosshair className={`w-3 h-3 ${targetInfo.inRange ? "text-rose-400 animate-spin" : "text-white/50"}`} />
                  <span className="truncate max-w-[110px]">{targetInfo.name}</span>
                  <span className="font-mono opacity-80">{targetInfo.dist.toFixed(1)}m</span>
                  {targetInfo.inRange && <span className="text-amber-300 font-black">• HIT RANGE</span>}
                </div>
              )}

              {comboCount >= 2 && (
                <div className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-amber-500/30 to-rose-500/30 border border-amber-400/70 backdrop-blur-md text-[11px] font-black text-amber-200 flex items-center gap-1 shadow-lg animate-in zoom-in-95">
                  <Sparkles className="w-3 h-3 text-amber-300" />
                  COMBO x{comboCount}
                </div>
              )}
            </div>
          </div>
        ) : (
          <Badge className="bg-purple-600/80 text-white border-purple-400/50 px-3 py-1.5 text-xs font-bold flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" /> Spectator Camera
          </Badge>
        )}

        {/* Center Match Timer, Alive Counter & Python Engine Pill */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2.5 bg-slate-950/80 border border-white/15 backdrop-blur-md rounded-2xl px-3.5 py-2 shadow-2xl">
            <div className="flex items-center gap-1.5 text-white font-mono font-black text-sm sm:text-base">
              <Clock className="w-4 h-4 text-cyan-400" />
              {formatTimer(room.matchTimerSeconds)}
            </div>
            <span className="text-white/25">|</span>
            <div className="flex items-center gap-1 text-xs font-bold text-emerald-400">
              <Users className="w-3.5 h-3.5" />
              {aliveCount}/{room.players.length} Alive
            </div>
            <span className="hidden sm:inline text-white/25">|</span>
            <div
              className={`hidden sm:flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                engineStatus.mode === "python-ws"
                  ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                  : engineStatus.mode === "online-sse"
                  ? "bg-cyan-500/15 border-cyan-400/40 text-cyan-300"
                  : "bg-indigo-500/15 border-indigo-400/40 text-indigo-300"
              }`}
              title="Real-time player control & physics engine"
            >
              <Cpu className="w-3 h-3" />
              {engineStatus.mode === "python-ws"
                ? `PyEngine 30Hz${engineStatus.pingMs !== null ? ` • ${engineStatus.pingMs}ms` : ""}`
                : engineStatus.mode === "online-sse"
                ? "Live SSE"
                : "Local Sim"}
              <span className="text-white/50 ml-1">{engineStatus.fps}fps</span>
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-1 max-w-md">
            {damageEvents.slice(-2).map((ev) => (
              <Badge
                key={ev.id}
                className={`text-[10px] font-black px-2 py-0.5 backdrop-blur-sm ${
                  ev.blocked
                    ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/45"
                    : "bg-rose-600/30 text-rose-100 border border-rose-400/45"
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
            {!isSpectator && onToggleAutoAim && (
              <button
                type="button"
                onClick={onToggleAutoAim}
                className={`h-8 px-2 rounded-xl border text-[11px] font-bold flex items-center gap-1 transition-all ${
                  autoAim
                    ? "bg-emerald-600/80 border-emerald-300/60 text-white"
                    : "bg-black/70 border-white/15 text-white/70 hover:bg-white/10"
                }`}
                title="Auto-Face Target on Attack"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Aim</span>
              </button>
            )}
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

          <div className="hidden sm:flex flex-col gap-1 w-52">
            {opponents.map((opp) => {
              const oppChar = CHARACTERS_3D.find((c) => c.id === opp.characterId)
              return (
                <div
                  key={opp.playerId}
                  className={`bg-slate-950/70 border rounded-xl px-2.5 py-1.5 text-[11px] backdrop-blur-md transition-all ${
                    opp.eliminated ? "border-rose-500/30 opacity-50" : "border-white/12"
                  }`}
                >
                  <div className="flex justify-between items-center text-white font-bold mb-1">
                    <span className="truncate max-w-[115px] flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full flex-shrink-0"
                        style={{ backgroundColor: oppChar?.emissiveColor || "#f43f5e" }}
                      />
                      {opp.eliminated && <Skull className="w-3 h-3 text-rose-400 flex-shrink-0" />}
                      <span className="truncate">{opp.name}</span>
                    </span>
                    <span className="font-mono text-[10px] text-white/80">{Math.ceil(opp.hp)} HP</span>
                  </div>
                  <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-rose-500 to-orange-400 transition-all duration-150"
                      style={{ width: `${Math.max(0, Math.min(100, (opp.hp / opp.maxHp) * 100))}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Center Status Overlays (Countdown / Eliminated Banner) */}
      <div className="flex flex-col items-center justify-center gap-2 my-auto">
        {room.status === "countdown" && (
          <div className="bg-slate-950/85 border-2 border-cyan-400/60 rounded-3xl px-8 py-5 text-center shadow-2xl animate-in zoom-in-95 backdrop-blur-md">
            <div className="text-xs font-black uppercase tracking-widest text-cyan-300">Match Starting In</div>
            <div className="text-5xl sm:text-6xl font-black text-white mt-1 tabular-nums">{room.countdownSeconds}</div>
            <div className="text-[11px] text-white/65 mt-1">
              {engineStatus.mode === "python-ws" ? "Python 30Hz Physics Active • Prepare your stance!" : "Prepare your stance!"}
            </div>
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

      {/* Kill Feed & Quick Controls Hint */}
      <div className={`flex items-end justify-between gap-3 ${isLandscapeCompact ? "pb-20 sm:pb-24" : "pb-28 sm:pb-32"}`}>
        <div className="space-y-1 max-w-xs">
          {killFeed.slice(-3).map((kf) => (
            <div
              key={kf.id}
              className="bg-slate-950/80 border border-amber-500/35 rounded-lg px-2.5 py-1 text-[11px] font-bold text-amber-300 flex items-center gap-1.5 backdrop-blur-sm"
            >
              <Flame className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
              <span className="truncate">{kf.text}</span>
            </div>
          ))}
        </div>

        {!showConsolePad && (
          <div className="hidden lg:flex items-center gap-2 bg-slate-950/75 border border-white/15 backdrop-blur-md rounded-xl px-3 py-1.5 text-[10px] text-white/75 font-mono">
            <span>WASD Move</span>•<span>Drag Orbit</span>•<span>Wheel Zoom</span>•<span>LMB/J Punch</span>•<span>RMB/K Kick</span>•<span>Q Block</span>•<span>E Special</span>•<span>F Dodge</span>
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
