"use client"

import { useRef, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw, Shield, Sparkles, Swords, Zap } from "lucide-react"

interface ActionCooldowns {
  punch: number   // 0 (ready) .. 1 (just used)
  kick: number
  special: number
  dodge: number
}

interface TouchControlsOverlayProps {
  onMoveVector: (dx: number, dz: number, sprinting: boolean) => void
  onPunch: () => void
  onKick: () => void
  onSpecial: () => void
  onJump: () => void
  onDodge: () => void
  onBlockChange: (blocking: boolean) => void
  onResetCamera?: () => void
  energy: number
  specialCost?: number
  isBlocking: boolean
  cooldowns?: ActionCooldowns
  isLandscapeCompact?: boolean
  disabled?: boolean
}

export function TouchControlsOverlay({
  onMoveVector,
  onPunch,
  onKick,
  onSpecial,
  onJump,
  onDodge,
  onBlockChange,
  onResetCamera,
  energy,
  specialCost = 40,
  isBlocking,
  cooldowns = { punch: 0, kick: 0, special: 0, dodge: 0 },
  isLandscapeCompact = false,
  disabled = false,
}: TouchControlsOverlayProps) {
  const padRef = useRef<HTMLDivElement | null>(null)
  const activePointerId = useRef<number | null>(null)
  const [knobPos, setKnobPos] = useState({ x: 0, y: 0 })
  const [sprintLocked, setSprintLocked] = useState(false)
  const [activeDir, setActiveDir] = useState<"up" | "down" | "left" | "right" | null>(null)

  const updateStick = (clientX: number, clientY: number) => {
    const pad = padRef.current
    if (!pad) return
    const rect = pad.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const maxR = rect.width * 0.36
    let dx = clientX - cx
    let dy = clientY - cy
    const dist = Math.hypot(dx, dy)
    if (dist > maxR) {
      dx = (dx / dist) * maxR
      dy = (dy / dist) * maxR
    }
    setKnobPos({ x: dx, y: dy })

    const normX = dx / maxR
    const normY = dy / maxR
    const mag = Math.hypot(normX, normY)
    if (mag < 0.14) {
      onMoveVector(0, 0, false)
    } else {
      onMoveVector(normX, -normY, sprintLocked || mag > 0.78)
    }
  }

  const resetStick = () => {
    activePointerId.current = null
    setKnobPos({ x: 0, y: 0 })
    setActiveDir(null)
    onMoveVector(0, 0, false)
  }

  const startDpad = (dir: "up" | "down" | "left" | "right", dx: number, dz: number) => (e: React.PointerEvent) => {
    e.stopPropagation()
    if (disabled) return
    setActiveDir(dir)
    onMoveVector(dx, dz, sprintLocked)
  }

  const stopDpad = (e: React.PointerEvent) => {
    e.stopPropagation()
    setActiveDir(null)
    onMoveVector(0, 0, false)
  }

  const specialReady = energy >= specialCost && cooldowns.special <= 0.01

  return (
    <div
      className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-2 select-none ${
        isLandscapeCompact ? "px-2.5 pb-1.5" : "p-2.5 sm:p-4"
      }`}
    >
      {/* Left Console Movement Pad (Analog Stick + Clickable/Holdable D-Pad + Run Toggle) */}
      <div
        className="pointer-events-auto flex items-end gap-2.5 touch-none"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Analog Joystick */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation()
                setSprintLocked((s) => !s)
              }}
              className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border transition-all ${
                sprintLocked
                  ? "bg-amber-500 border-amber-300 text-slate-950 shadow-md shadow-amber-500/30"
                  : "bg-slate-950/75 border-white/20 text-white/80 hover:text-white"
              }`}
            >
              {sprintLocked ? "RUN: ON" : "RUN: OFF"}
            </button>
            {onResetCamera && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onResetCamera()
                }}
                className="w-6 h-6 rounded-full bg-slate-950/75 border border-white/20 text-white/80 hover:text-white flex items-center justify-center"
                title="Reset Camera View (R)"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          <div
            ref={padRef}
            onPointerDown={(e) => {
              e.stopPropagation()
              if (disabled) return
              activePointerId.current = e.pointerId
              ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
              updateStick(e.clientX, e.clientY)
            }}
            onPointerMove={(e) => {
              if (disabled || activePointerId.current !== e.pointerId) return
              updateStick(e.clientX, e.clientY)
            }}
            onPointerUp={(e) => {
              if (activePointerId.current === e.pointerId) {
                resetStick()
              }
            }}
            onPointerCancel={resetStick}
            className={`relative rounded-full bg-slate-950/70 border-2 border-cyan-400/50 backdrop-blur-md flex items-center justify-center cursor-grab active:cursor-grabbing shadow-2xl ${
              isLandscapeCompact ? "w-20 h-20" : "w-24 h-24 sm:w-28 sm:h-28"
            }`}
          >
            <div className={`${isLandscapeCompact ? "w-10 h-10" : "w-12 h-12"} rounded-full border border-white/15`} />
            <div
              className={`absolute rounded-full bg-gradient-to-br from-cyan-400 to-indigo-500 border-2 border-white/85 shadow-lg shadow-cyan-500/40 pointer-events-none ${
                isLandscapeCompact ? "w-8 h-8" : "w-10 h-10"
              }`}
              style={{ transform: `translate(${knobPos.x}px, ${knobPos.y}px)` }}
            />
          </div>
        </div>

        {/* Clickable / Holdable Console D-Pad */}
        <div
          className={`${
            isLandscapeCompact ? "hidden md:grid" : "hidden sm:grid"
          } grid-cols-3 gap-1 bg-slate-950/65 border border-white/15 backdrop-blur-md p-1.5 rounded-2xl shadow-xl`}
        >
          <div />
          <button
            type="button"
            disabled={disabled}
            onPointerDown={startDpad("up", 0, 1)}
            onPointerUp={stopDpad}
            onPointerLeave={stopDpad}
            onPointerCancel={stopDpad}
            className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-all ${
              activeDir === "up"
                ? "bg-cyan-500 border-cyan-300 text-slate-950 scale-95"
                : "bg-slate-900/90 border-white/20 text-white hover:bg-white/15"
            }`}
            title="Move Forward (W)"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
          <div />

          <button
            type="button"
            disabled={disabled}
            onPointerDown={startDpad("left", -1, 0)}
            onPointerUp={stopDpad}
            onPointerLeave={stopDpad}
            onPointerCancel={stopDpad}
            className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-all ${
              activeDir === "left"
                ? "bg-cyan-500 border-cyan-300 text-slate-950 scale-95"
                : "bg-slate-900/90 border-white/20 text-white hover:bg-white/15"
            }`}
            title="Move Left (A)"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={disabled}
            onPointerDown={startDpad("down", 0, -1)}
            onPointerUp={stopDpad}
            onPointerLeave={stopDpad}
            onPointerCancel={stopDpad}
            className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-all ${
              activeDir === "down"
                ? "bg-cyan-500 border-cyan-300 text-slate-950 scale-95"
                : "bg-slate-900/90 border-white/20 text-white hover:bg-white/15"
            }`}
            title="Move Backward (S)"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={disabled}
            onPointerDown={startDpad("right", 1, 0)}
            onPointerUp={stopDpad}
            onPointerLeave={stopDpad}
            onPointerCancel={stopDpad}
            className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-all ${
              activeDir === "right"
                ? "bg-cyan-500 border-cyan-300 text-slate-950 scale-95"
                : "bg-slate-900/90 border-white/20 text-white hover:bg-white/15"
            }`}
            title="Move Right (D)"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Right Console Combat & Action Buttons with Cooldown Progress & Keycap Hints */}
      <div
        className="pointer-events-auto grid grid-cols-3 gap-1.5 sm:gap-2 items-center touch-none bg-slate-950/65 border border-white/15 backdrop-blur-md p-2 rounded-2xl shadow-2xl"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Dodge */}
        <button
          type="button"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onDodge()
          }}
          className="relative overflow-hidden w-12 h-11 sm:w-14 sm:h-12 rounded-xl bg-slate-900/95 border border-sky-400/45 text-white text-[10px] font-black flex flex-col items-center justify-center hover:bg-sky-500/20 active:scale-95"
          title="Dodge (F)"
        >
          {cooldowns.dodge > 0 && (
            <div
              className="absolute inset-x-0 bottom-0 bg-sky-400/25 pointer-events-none"
              style={{ height: `${Math.round(cooldowns.dodge * 100)}%` }}
            />
          )}
          <span className="hidden sm:block absolute top-0.5 right-1 text-[8px] font-mono text-white/45">F</span>
          <Zap className="w-3.5 h-3.5 text-sky-400" />
          <span>Dodge</span>
        </button>

        {/* Jump */}
        <button
          type="button"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onJump()
          }}
          className="relative w-12 h-11 sm:w-14 sm:h-12 rounded-xl bg-slate-900/95 border border-emerald-400/45 text-white text-[10px] font-black flex flex-col items-center justify-center hover:bg-emerald-500/20 active:scale-95"
          title="Jump (Space)"
        >
          <span className="hidden sm:block absolute top-0.5 right-1 text-[8px] font-mono text-white/45">SPC</span>
          <ArrowUp className="w-3.5 h-3.5 text-emerald-400" />
          <span>Jump</span>
        </button>

        {/* Block (Hold) */}
        <button
          type="button"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onBlockChange(true)
          }}
          onPointerUp={(e) => {
            e.stopPropagation()
            onBlockChange(false)
          }}
          onPointerLeave={() => onBlockChange(false)}
          onPointerCancel={() => onBlockChange(false)}
          className={`relative w-12 h-11 sm:w-14 sm:h-12 rounded-xl border text-white text-[10px] font-black flex flex-col items-center justify-center active:scale-95 ${
            isBlocking
              ? "bg-cyan-500 border-cyan-200 text-slate-950 shadow-lg shadow-cyan-500/35"
              : "bg-slate-900/95 border-cyan-400/50 hover:bg-cyan-500/20"
          }`}
          title="Hold to Block -70% DMG (Q)"
        >
          <span className={`hidden sm:block absolute top-0.5 right-1 text-[8px] font-mono ${isBlocking ? "text-slate-950/60" : "text-white/45"}`}>Q</span>
          <Shield className={`w-3.5 h-3.5 ${isBlocking ? "text-slate-950" : "text-cyan-300"}`} />
          <span>Block</span>
        </button>

        {/* Punch */}
        <button
          type="button"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onPunch()
          }}
          className="relative overflow-hidden w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 border-2 border-blue-300/65 text-white text-[10px] font-black flex flex-col items-center justify-center shadow-lg hover:brightness-110 active:scale-95"
          title="Punch 5 DMG (Left Click / J)"
        >
          {cooldowns.punch > 0 && (
            <div
              className="absolute inset-x-0 bottom-0 bg-black/45 pointer-events-none"
              style={{ height: `${Math.round(cooldowns.punch * 100)}%` }}
            />
          )}
          <span className="hidden sm:block absolute top-0.5 right-1 text-[8px] font-mono text-white/70">J</span>
          <Swords className="w-4 h-4" />
          <span>Punch</span>
        </button>

        {/* Kick */}
        <button
          type="button"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onKick()
          }}
          className="relative overflow-hidden w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 border-2 border-amber-300/65 text-white text-[10px] font-black flex flex-col items-center justify-center shadow-lg hover:brightness-110 active:scale-95"
          title="Kick 10 DMG (Right Click / K)"
        >
          {cooldowns.kick > 0 && (
            <div
              className="absolute inset-x-0 bottom-0 bg-black/45 pointer-events-none"
              style={{ height: `${Math.round(cooldowns.kick * 100)}%` }}
            />
          )}
          <span className="hidden sm:block absolute top-0.5 right-1 text-[8px] font-mono text-white/70">K</span>
          <span className="text-xs leading-none">⚡</span>
          <span>Kick</span>
        </button>

        {/* Special */}
        <button
          type="button"
          disabled={disabled || !specialReady}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onSpecial()
          }}
          className={`relative overflow-hidden w-12 h-12 sm:w-14 sm:h-14 rounded-xl border-2 text-white text-[10px] font-black flex flex-col items-center justify-center shadow-lg active:scale-95 ${
            specialReady
              ? "bg-gradient-to-br from-rose-500 to-purple-600 border-rose-300 animate-pulse hover:brightness-110"
              : "bg-slate-900/75 border-white/15 opacity-55 cursor-not-allowed"
          }`}
          title={`Special 20 DMG - ${specialCost} Energy (E)`}
        >
          {cooldowns.special > 0 && (
            <div
              className="absolute inset-x-0 bottom-0 bg-black/55 pointer-events-none"
              style={{ height: `${Math.round(cooldowns.special * 100)}%` }}
            />
          )}
          <span className="hidden sm:block absolute top-0.5 right-1 text-[8px] font-mono text-white/70">E</span>
          <Sparkles className="w-4 h-4" />
          <span>Special</span>
        </button>
      </div>
    </div>
  )
}
