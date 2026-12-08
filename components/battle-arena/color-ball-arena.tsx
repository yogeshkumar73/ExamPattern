"use client"

import React, { useEffect, useRef, useState, useCallback } from "react"
import { Crosshair, Flame, Eye, Sparkles, ShieldAlert, CheckCircle2 } from "lucide-react"

interface ColorBall {
  id: number
  optionText: string
  label: string
  color: string
  textColor: string
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  isCorrect: boolean
  scale: number
  popped: boolean
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  color: string
  alpha: number
  radius: number
  life: number
}

interface ColorBallArenaProps {
  options: string[]
  correctAnswer: string
  onHitAnswer: (answer: string) => void
  disabled?: boolean
  difficulty?: string
  questionTitle?: string
  isVisualMatch?: boolean
  targetHex?: string
  currentScore?: number
  penaltyAmount?: number
  lastScoreDelta?: { delta: number; correct: boolean } | null
}

// Comprehensive color resolver mapping color names, RGB & Hex codes
const COLOR_MAP: Record<string, string> = {
  red: "#EF4444",
  "crimson red": "#EF4444",
  "pure red": "#FF0000",
  green: "#22C55E",
  "emerald green": "#22C55E",
  "pure green": "#00FF00",
  blue: "#3B82F6",
  "electric blue": "#3B82F6",
  "pure blue": "#0000FF",
  yellow: "#EAB308",
  "pure yellow": "#FFFF00",
  orange: "#F97316",
  "blaze orange": "#F97316",
  purple: "#A855F7",
  violet: "#8B5CF6",
  "neon violet": "#8B5CF6",
  cyan: "#06B6D4",
  "cyber cyan": "#06B6D4",
  "pure cyan": "#00FFFF",
  magenta: "#EC4899",
  "hot magenta": "#EC4899",
  "pure magenta": "#FF00FF",
  white: "#F8FAFC",
  "pure white": "#FFFFFF",
  black: "#0F172A",
  "pure black": "#000000",
  gray: "#64748B",
  "medium gray": "#808080",
  pink: "#F43F5E",
  maroon: "#881337",
  navy: "#1E3A8A",
  teal: "#0D9488",
  "teal wave": "#14B8A6",
  olive: "#65A30D",
  coral: "#FB7185",
  "rose coral": "#F43F5E",
  emerald: "#10B981",
  cobalt: "#2563EB",
  azure: "#38BDF8",
  crimson: "#BE123C",
  amber: "#F59E0B",
  "solar amber": "#F59E0B",
  gold: "#FACC15",
  lime: "#84CC16",
  "lime pulse": "#84CC16",
  tangerine: "#FB923C",
  brown: "#78350F",
  rust: "#9A3412",
  turquoise: "#14B8A6",
  indigo: "#6366F1",
  "royal indigo": "#6366F1",
  scarlet: "#DC2626",
  peach: "#FDBA74",
  ochre: "#D97706",
}

const FALLBACK_WHEEL = [
  "#EF4444", // Red
  "#3B82F6", // Blue
  "#22C55E", // Green
  "#F59E0B", // Amber
  "#EC4899", // Pink
  "#8B5CF6", // Purple
  "#06B6D4", // Cyan
  "#F97316", // Orange
]

function hasExplicitColor(text: string): boolean {
  if (!text) return false
  if (/#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b/.test(text)) return true
  if (/rgb\s*\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)/i.test(text)) return true
  const lower = text.toLowerCase()
  return Object.keys(COLOR_MAP).some((key) => new RegExp(`\\b${key}\\b`, "i").test(lower))
}

function resolveColor(text: string, index: number): string {
  const hexMatch = text.match(/#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b/)
  if (hexMatch) return hexMatch[0]

  const rgbMatch = text.match(/rgb\s*\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)/i)
  if (rgbMatch) return rgbMatch[0]

  const lower = text.toLowerCase()
  for (const [key, hex] of Object.entries(COLOR_MAP)) {
    const regex = new RegExp(`\\b${key}\\b`, "i")
    if (regex.test(lower)) {
      return hex
    }
  }

  return FALLBACK_WHEEL[index % FALLBACK_WHEEL.length]
}

function getContrastColor(hexColor: string): string {
  if (hexColor.startsWith("#") && hexColor.length === 7) {
    const r = parseInt(hexColor.slice(1, 3), 16)
    const g = parseInt(hexColor.slice(3, 5), 16)
    const b = parseInt(hexColor.slice(5, 7), 16)
    const yiq = (r * 299 + g * 587 + b * 114) / 1000
    return yiq >= 155 ? "#000000" : "#FFFFFF"
  }
  return "#FFFFFF"
}

export function ColorBallArena({
  options,
  correctAnswer,
  onHitAnswer,
  disabled = false,
  difficulty = "beginner",
  isVisualMatch = false,
  targetHex,
  currentScore = 0,
  penaltyAmount = 20,
  lastScoreDelta = null,
}: ColorBallArenaProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animFrameRef = useRef<number | null>(null)

  const ballsRef = useRef<ColorBall[]>([])
  const particlesRef = useRef<Particle[]>([])
  const [hitFeedback, setHitFeedback] = useState<{ text: string; color: string; x: number; y: number } | null>(null)
  const [wrongFlash, setWrongFlash] = useState(false)
  const [combo, setCombo] = useState(0)
  const [isHoveringBall, setIsHoveringBall] = useState(false)
  const [canvasHeight, setCanvasHeight] = useState(260)

  const correctIndex = Math.max(0, options.findIndex((o) => o === correctAnswer))
  const canShowSwatch = Boolean(isVisualMatch || targetHex || hasExplicitColor(correctAnswer))
  const targetColor = targetHex || resolveColor(correctAnswer, correctIndex)
  const targetContrast = getContrastColor(targetColor)

  // Initialize or re-initialize balls when options change
  useEffect(() => {
    if (!options || options.length === 0) return

    const container = containerRef.current
    const width = container ? container.clientWidth : 600
    const height = width < 480 ? 230 : width < 768 ? 250 : 270
    setCanvasHeight(height)

    const speedMultiplier =
      difficulty === "grandmaster"
        ? 2.15
        : difficulty === "master"
        ? 1.85
        : difficulty === "expert"
        ? 1.55
        : difficulty === "advanced"
        ? 1.25
        : difficulty === "intermediate"
        ? 1.05
        : 0.85

    const baseRadius = width < 420 ? 31 : width < 640 ? 35 : 40

    const newBalls: ColorBall[] = options.map((opt, i) => {
      const ballColor = resolveColor(opt, i)
      const angle = (Math.PI * 2 * i) / options.length + Math.random() * 0.45
      const speed = (1.1 + Math.random() * 0.7) * speedMultiplier

      const padding = baseRadius + 16
      const usableW = Math.max(120, width - padding * 2)
      const colStep = usableW / Math.max(1, options.length)
      const startX = padding + i * colStep + Math.random() * Math.max(10, colStep * 0.5)
      const startY = padding + Math.random() * Math.max(40, height - padding * 2)

      return {
        id: i,
        optionText: opt,
        label: String.fromCharCode(65 + i),
        color: ballColor,
        textColor: getContrastColor(ballColor),
        x: Math.min(width - padding, Math.max(padding, startX)),
        y: Math.min(height - padding, Math.max(padding, startY)),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: baseRadius,
        isCorrect: opt === correctAnswer,
        scale: 1,
        popped: false,
      }
    })

    ballsRef.current = newBalls
    particlesRef.current = []
    setHitFeedback(null)
    setWrongFlash(false)
  }, [options, correctAnswer, difficulty])

  const spawnParticles = (x: number, y: number, color: string, count: number = 24) => {
    const newParticles: Particle[] = []
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5
      const speed = 2 + Math.random() * 5
      newParticles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color,
        alpha: 1,
        radius: 2.5 + Math.random() * 3,
        life: 1,
      })
    }
    particlesRef.current.push(...newParticles)
  }

  const handleHitBall = useCallback(
    (ball: ColorBall, clickX: number, clickY: number) => {
      if (disabled || ball.popped) return

      spawnParticles(ball.x, ball.y, ball.color, 30)

      if (ball.isCorrect) {
        ball.popped = true
        setCombo((prev) => prev + 1)
        setHitFeedback({
          text: "💥 MATCH! +SCORE",
          color: "#22C55E",
          x: clickX,
          y: clickY,
        })
        onHitAnswer(ball.optionText)
      } else {
        setCombo(0)
        setWrongFlash(true)
        setHitFeedback({
          text: `❌ WRONG! -${penaltyAmount} PTS`,
          color: "#EF4444",
          x: clickX,
          y: clickY,
        })
        setTimeout(() => setWrongFlash(false), 550)
        onHitAnswer(ball.optionText)
      }

      setTimeout(() => {
        setHitFeedback(null)
      }, 1100)
    },
    [disabled, onHitAnswer, penaltyAmount]
  )

  // Canvas render & physics loop
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    let lastTime = performance.now()

    const render = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1)
      lastTime = now

      const width = canvas.width
      const height = canvas.height

      ctx.clearRect(0, 0, width, height)

      // Subtle arena grid
      ctx.strokeStyle = "rgba(255, 255, 255, 0.035)"
      ctx.lineWidth = 1
      const gridSize = 32
      for (let x = 0; x < width; x += gridSize) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, height)
        ctx.stroke()
      }
      for (let y = 0; y < height; y += gridSize) {
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(width, y)
        ctx.stroke()
      }

      // Particles
      const particles = particlesRef.current
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]
        p.x += p.vx
        p.y += p.vy
        p.vx *= 0.96
        p.vy *= 0.96
        p.life -= dt * 1.5
        p.alpha = Math.max(0, p.life)

        if (p.alpha <= 0) {
          particles.splice(i, 1)
          continue
        }

        ctx.save()
        ctx.globalAlpha = p.alpha
        ctx.fillStyle = p.color
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Balls
      const balls = ballsRef.current
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i]
        if (b.popped) continue

        b.x += b.vx
        b.y += b.vy

        if (b.x - b.radius < 4) {
          b.x = b.radius + 4
          b.vx = Math.abs(b.vx)
        } else if (b.x + b.radius > width - 4) {
          b.x = width - b.radius - 4
          b.vx = -Math.abs(b.vx)
        }

        if (b.y - b.radius < 4) {
          b.y = b.radius + 4
          b.vy = Math.abs(b.vy)
        } else if (b.y + b.radius > height - 4) {
          b.y = height - b.radius - 4
          b.vy = -Math.abs(b.vy)
        }

        for (let j = i + 1; j < balls.length; j++) {
          const b2 = balls[j]
          if (b2.popped) continue
          const dx = b2.x - b.x
          const dy = b2.y - b.y
          const dist = Math.sqrt(dx * dx + dy * dy)
          const minDist = b.radius + b2.radius

          if (dist < minDist && dist > 0) {
            const overlap = (minDist - dist) * 0.5
            const nx = dx / dist
            const ny = dy / dist

            b.x -= nx * overlap
            b.y -= ny * overlap
            b2.x += nx * overlap
            b2.y += ny * overlap

            const tempVx = b.vx
            const tempVy = b.vy
            b.vx = b2.vx
            b.vy = b2.vy
            b2.vx = tempVx
            b2.vy = tempVy
          }
        }

        ctx.save()
        ctx.shadowColor = b.color
        ctx.shadowBlur = 18

        const grad = ctx.createRadialGradient(
          b.x - b.radius * 0.35,
          b.y - b.radius * 0.35,
          b.radius * 0.1,
          b.x,
          b.y,
          b.radius
        )
        grad.addColorStop(0, "#FFFFFF")
        grad.addColorStop(0.28, b.color)
        grad.addColorStop(1, b.color)

        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2)
        ctx.fill()

        ctx.shadowBlur = 0
        ctx.strokeStyle = "rgba(255, 255, 255, 0.45)"
        ctx.lineWidth = 2
        ctx.stroke()

        ctx.fillStyle = "rgba(255, 255, 255, 0.65)"
        ctx.beginPath()
        ctx.ellipse(
          b.x - b.radius * 0.3,
          b.y - b.radius * 0.35,
          b.radius * 0.28,
          b.radius * 0.16,
          -Math.PI / 4,
          0,
          Math.PI * 2
        )
        ctx.fill()

        ctx.fillStyle = b.textColor
        ctx.font = "bold 14px system-ui, sans-serif"
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        ctx.fillText(b.label, b.x, b.y - (b.radius >= 35 ? 7 : 0))

        if (b.radius >= 35) {
          ctx.font = "bold 9px system-ui, sans-serif"
          const shortWord = b.optionText.replace(/\s*\(.*\)/, "")
          const displayLabel = shortWord.length > 10 ? shortWord.slice(0, 9) + "…" : shortWord
          ctx.fillText(displayLabel, b.x, b.y + 11)
        }

        ctx.restore()
      }

      animFrameRef.current = requestAnimationFrame(render)
    }

    animFrameRef.current = requestAnimationFrame(render)
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current)
    }
  }, [])

  // Responsive canvas sizing with ResizeObserver for mobile, tablet, laptop
  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    const updateSize = () => {
      const width = container.clientWidth
      const nextHeight = width < 480 ? 230 : width < 768 ? 250 : 270
      canvas.width = width
      canvas.height = nextHeight
      setCanvasHeight(nextHeight)

      for (const b of ballsRef.current) {
        b.x = Math.min(Math.max(b.radius + 4, b.x), Math.max(b.radius + 4, width - b.radius - 4))
        b.y = Math.min(Math.max(b.radius + 4, b.y), Math.max(b.radius + 4, nextHeight - b.radius - 4))
      }
    }

    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: (clientX - rect.left) * (canvas.width / rect.width),
      y: (clientY - rect.top) * (canvas.height / rect.height),
      uiX: clientX - rect.left,
      uiY: clientY - rect.top,
    }
  }

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (disabled) return
    const pt = getCanvasPoint(e.clientX, e.clientY)
    if (!pt) return

    const balls = ballsRef.current
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i]
      if (b.popped) continue
      const dist = Math.hypot(pt.x - b.x, pt.y - b.y)
      if (dist <= b.radius + 10) {
        handleHitBall(b, pt.uiX, pt.uiY)
        return
      }
    }

    spawnParticles(pt.x, pt.y, "#94A3B8", 10)
    setHitFeedback({
      text: "MISS! TAP A COLOR BALL",
      color: "#94A3B8",
      x: pt.uiX,
      y: pt.uiY,
    })
    setTimeout(() => setHitFeedback(null), 700)
  }

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e.clientX, e.clientY)
    if (!pt) return

    const hovering = ballsRef.current.some(
      (b) => !b.popped && Math.hypot(pt.x - b.x, pt.y - b.y) <= b.radius + 6
    )
    setIsHoveringBall(hovering)
  }

  return (
    <div className="space-y-3">
      {/* Target Color & Live Score Rule Header */}
      <div className="p-3 sm:p-4 rounded-xl border border-rose-500/35 bg-gradient-to-r from-rose-950/35 via-slate-950/90 to-indigo-950/30 backdrop-blur-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
        <div className="flex items-center gap-3 min-w-0">
          {canShowSwatch ? (
            <div className="relative flex-shrink-0">
              <div
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl border-2 border-white/50 shadow-lg flex items-center justify-center"
                style={{
                  backgroundColor: targetColor,
                  boxShadow: `0 0 22px ${targetColor}90`,
                }}
              >
                <Eye className="w-4 h-4 opacity-80" style={{ color: targetContrast }} />
              </div>
              <div
                className="absolute -inset-1 rounded-2xl opacity-35 animate-ping pointer-events-none"
                style={{ backgroundColor: targetColor }}
              />
            </div>
          ) : (
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-rose-500 via-purple-500 to-cyan-500 border border-white/30 flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-black uppercase tracking-wider text-rose-300 flex items-center gap-1">
                <Crosshair className="w-3.5 h-3.5 text-rose-400" />
                {canShowSwatch ? "MATCH THIS TARGET COLOR" : "COLOR THEORY STRIKE"}
              </span>
            </div>
            <p className="text-xs text-white/75 mt-0.5">
              {canShowSwatch
                ? "Tap the bouncing ball with this exact color!"
                : "Read the question above and hit the matching answer ball!"}
            </p>
          </div>
        </div>

        {/* Live Score, Penalty Rule & Combo HUD */}
        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <div className="px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/15 text-xs font-black text-white flex items-center gap-1.5">
            <span className="text-white/50 font-semibold">Score:</span>
            <span className={currentScore < 0 ? "text-rose-400" : "text-emerald-400"}>
              {currentScore} pts
            </span>
            {lastScoreDelta && (
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-black ${
                  lastScoreDelta.correct
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {lastScoreDelta.delta > 0 ? `+${lastScoreDelta.delta}` : lastScoreDelta.delta}
              </span>
            )}
          </div>

          {combo > 0 && (
            <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-black">
              <Flame className="w-3.5 h-3.5 text-amber-400" /> {combo}x
            </div>
          )}

          <div className="hidden md:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[10px] font-bold">
            <span className="text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> Match: +Pts
            </span>
            <span className="text-white/25">|</span>
            <span className="text-rose-400 flex items-center gap-1">
              <ShieldAlert className="w-3 h-3" /> Wrong: -{penaltyAmount}
            </span>
          </div>
        </div>
      </div>

      {/* Hit the Ball Interactive Canvas Arena */}
      <div
        ref={containerRef}
        className={`relative w-full rounded-2xl overflow-hidden border transition-colors bg-gradient-to-b from-slate-950 via-black to-slate-950 shadow-2xl ${
          wrongFlash ? "border-rose-500 ring-2 ring-rose-500/50" : "border-white/15"
        }`}
        style={{ height: `${canvasHeight}px` }}
      >
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onMouseMove={handleCanvasMouseMove}
          className={`w-full h-full block select-none touch-manipulation ${
            disabled
              ? "cursor-not-allowed opacity-60"
              : isHoveringBall
              ? "cursor-pointer"
              : "cursor-crosshair"
          }`}
        />

        {/* Floating Hit Feedback Text */}
        {hitFeedback && (
          <div
            className="absolute pointer-events-none font-black text-xs sm:text-sm px-3 py-1 rounded-full shadow-2xl border animate-in zoom-in-75 fade-in duration-150 whitespace-nowrap"
            style={{
              left: `${Math.min(Math.max(hitFeedback.x, 70), (containerRef.current?.clientWidth || 300) - 70)}px`,
              top: `${Math.max(28, hitFeedback.y - 26)}px`,
              transform: "translate(-50%, -50%)",
              backgroundColor: "#090a10",
              borderColor: hitFeedback.color,
              color: hitFeedback.color,
              boxShadow: `0 0 22px ${hitFeedback.color}70`,
            }}
          >
            {hitFeedback.text}
          </div>
        )}

        {/* Bottom Arena Rule Hint */}
        <div className="absolute bottom-2 inset-x-3 flex items-center justify-between text-[10px] sm:text-[11px] text-white/45 pointer-events-none">
          <span className="flex items-center gap-1">
            <Crosshair className="w-3 h-3 text-white/60" /> Tap matching color ball (+Score) • Wrong ball (-{penaltyAmount} pts)
          </span>
          <span className="font-mono text-[10px] text-white/35 uppercase hidden sm:inline">
            {difficulty}
          </span>
        </div>
      </div>

      {/* Responsive Quick Strike Buttons (Mobile / Tablet / Keyboard friendly) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-0.5">
        {options.map((opt, i) => {
          const ballColor = resolveColor(opt, i)
          return (
            <button
              key={i}
              type="button"
              disabled={disabled}
              onClick={() => {
                const b = ballsRef.current[i]
                if (b && containerRef.current) {
                  handleHitBall(b, b.x, b.y)
                } else {
                  onHitAnswer(opt)
                }
              }}
              className="min-h-[44px] p-2.5 rounded-xl border border-white/10 hover:border-white/30 bg-white/[0.04] hover:bg-white/10 transition-all text-left flex items-center gap-2.5 group active:scale-95 disabled:opacity-50 touch-manipulation"
            >
              <span
                className="w-6 h-6 rounded-full border border-white/40 shadow flex-shrink-0 flex items-center justify-center text-[11px] font-black"
                style={{
                  backgroundColor: ballColor,
                  color: getContrastColor(ballColor),
                  boxShadow: `0 0 10px ${ballColor}65`,
                }}
              >
                {String.fromCharCode(65 + i)}
              </span>
              <span className="text-xs text-white/90 font-semibold truncate flex-1 group-hover:text-white">
                {opt}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default ColorBallArena
