"use client"

import { useCallback, useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { arenaSoundManager } from "@/lib/arena-3d/soundManager"
import {
  CHARACTERS_3D,
  DEFAULT_AUDIO_SETTINGS,
  DEFAULT_KEY_BINDINGS,
  DEFAULT_ROOM_RULES,
  type ArenaDifficulty,
  type AudioSettings,
  type CharacterId,
  type ControlMode,
  type KeyBindings,
  type RoomRulesConfig,
} from "@/lib/arena-3d/types"
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  Gamepad2,
  KeyRound,
  Lock,
  Mic,
  Play,
  RefreshCw,
  RotateCw,
  Settings,
  Shield,
  Smartphone,
  Sparkles,
  Swords,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react"
import { Arena3DErrorBoundary } from "./Arena3DErrorBoundary"
function Arena3DLoader() {
  return (
    <div className="arena-card p-12 flex flex-col items-center justify-center gap-3 text-cyan-300">
      <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
      <span className="text-xs font-black tracking-wider uppercase">Initializing 3D Engine...</span>
    </div>
  )
}

const Arena3DGameView = dynamic(
  () => import("./Arena3DGameView").then((m) => m.Arena3DGameView),
  { ssr: false, loading: () => <Arena3DLoader /> }
)
const CharacterSelector3D = dynamic(
  () => import("./CharacterSelector3D").then((m) => m.CharacterSelector3D),
  { ssr: false, loading: () => <Arena3DLoader /> }
)

interface Arena3DSectionProps {
  user: { id: string; name: string; avatar: string; xp?: number; arenaRank?: string }
  initialRoomCode?: string | null
  initialRoomId?: string | null
  inviteNonce?: number
  onClearInvite?: () => void
  onMatchSaved?: () => void
  onOpenVoiceConnect?: () => void
}

type MenuSubView = "menu" | "characters" | "settings" | "profile"

const KEY_LABELS: Array<{ key: keyof KeyBindings; label: string }> = [
  { key: "forward", label: "Move Forward" },
  { key: "backward", label: "Move Backward" },
  { key: "left", label: "Move Left" },
  { key: "right", label: "Move Right" },
  { key: "jump", label: "Jump" },
  { key: "run", label: "Run / Sprint" },
  { key: "block", label: "Block / Defend" },
  { key: "special", label: "Special Attack" },
  { key: "dodge", label: "Dodge / Dash" },
  { key: "punchKey", label: "Punch (Alt Key + LMB)" },
  { key: "kickKey", label: "Kick (Alt Key + RMB)" },
  { key: "pause", label: "Pause Menu" },
]

export function Arena3DSection({ user, initialRoomCode, initialRoomId, inviteNonce, onClearInvite, onMatchSaved, onOpenVoiceConnect }: Arena3DSectionProps) {
  const [subView, setSubView] = useState<MenuSubView>("menu")
  const [roomRules, setRoomRules] = useState<RoomRulesConfig>({ ...DEFAULT_ROOM_RULES })
  const [roomVisibility, setRoomVisibility] = useState<"public" | "private">("private")
  const [selectedCharacter, setSelectedCharacter] = useState<CharacterId>(() => {
    if (typeof window !== "undefined") {
      return (localStorage.getItem("arena_3d_character") as CharacterId) || "cyber-striker"
    }
    return "cyber-striker"
  })
  const [controlMode, setControlMode] = useState<ControlMode>(() => {
    if (typeof window !== "undefined") {
      return (localStorage.getItem("arena_3d_control_mode") as ControlMode) || "auto"
    }
    return "auto"
  })
  const [keyBindings, setKeyBindings] = useState<KeyBindings>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("arena_3d_keybindings")
        if (raw) return { ...DEFAULT_KEY_BINDINGS, ...JSON.parse(raw) }
      } catch {}
    }
    return { ...DEFAULT_KEY_BINDINGS }
  })
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() =>
    typeof window !== "undefined" ? arenaSoundManager.loadSettings() : { ...DEFAULT_AUDIO_SETTINGS }
  )

  const [joinCode, setJoinCode] = useState("")
  const [offlineBots, setOfflineBots] = useState<number>(2) // 1..3 bots -> 2..4 fighters total
  const [rebindingKey, setRebindingKey] = useState<keyof KeyBindings | null>(null)
  const [flippedCards, setFlippedCards] = useState<Record<"online" | "offline" | "fighter", boolean>>({
    online: false,
    offline: false,
    fighter: false,
  })
  const [showHostRoomBuilder, setShowHostRoomBuilder] = useState(false)
  const [showLiveRooms, setShowLiveRooms] = useState(false)

  const toggleCardFlip = (card: "online" | "offline" | "fighter") => {
    setFlippedCards((prev) => ({ ...prev, [card]: !prev[card] }))
  }

  const [activeMatch, setActiveMatch] = useState<{
    launchMode: "public" | "create_public" | "create_private" | "join_private" | "offline" | "spectate"
    roomCode?: string
    roomId?: string
    botCount?: number
  } | null>(() =>
    initialRoomCode || initialRoomId
      ? {
          launchMode: "join_private",
          roomCode: initialRoomCode || undefined,
          roomId: initialRoomId || undefined,
        }
      : null
  )

  useEffect(() => {
    if (initialRoomCode || initialRoomId) {
      setActiveMatch({
        launchMode: "join_private",
        roomCode: initialRoomCode || undefined,
        roomId: initialRoomId || undefined,
      })
    }
  }, [initialRoomCode, initialRoomId, inviteNonce])

  const [telemetry, setTelemetry] = useState<{
    liveRooms: any[]
    history: any[]
    leaderboard: any[]
    userStats: { matchesPlayed: number; wins: number; draws: number; totalKills: number; totalDamage: number; winRate: number }
  }>({
    liveRooms: [],
    history: [],
    leaderboard: [],
    userStats: { matchesPlayed: 0, wins: 0, draws: 0, totalKills: 0, totalDamage: 0, winRate: 0 },
  })
  const [loadingTelemetry, setLoadingTelemetry] = useState(false)

  const fetchTelemetry = useCallback(async () => {
    setLoadingTelemetry(true)
    try {
      const res = await fetch(`/api/arena/arena-3d?userId=${encodeURIComponent(user.id)}`)
      const data = await res.json()
      if (data?.success) {
        setTelemetry({
          liveRooms: data.liveRooms || [],
          history: data.history || [],
          leaderboard: data.leaderboard || [],
          userStats: data.userStats || { matchesPlayed: 0, wins: 0, draws: 0, totalKills: 0, totalDamage: 0, winRate: 0 },
        })
      }
    } catch {}
    setLoadingTelemetry(false)
  }, [user.id])

  useEffect(() => {
    fetchTelemetry()
  }, [fetchTelemetry])

  // Key rebinding capture listener
  useEffect(() => {
    if (!rebindingKey) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      const updated = { ...keyBindings, [rebindingKey]: e.code }
      setKeyBindings(updated)
      try {
        localStorage.setItem("arena_3d_keybindings", JSON.stringify(updated))
      } catch {}
      setRebindingKey(null)
    }
    window.addEventListener("keydown", onKey, { once: true })
    return () => window.removeEventListener("keydown", onKey)
  }, [keyBindings, rebindingKey])

  const handleSelectCharacter = (id: CharacterId) => {
    setSelectedCharacter(id)
    try {
      localStorage.setItem("arena_3d_character", id)
    } catch {}
  }

  const handleControlModeChange = (mode: ControlMode) => {
    setControlMode(mode)
    try {
      localStorage.setItem("arena_3d_control_mode", mode)
    } catch {}
  }

  const updateAudio = (patch: Partial<AudioSettings>) => {
    arenaSoundManager.updateSettings(patch)
    setAudioSettings(arenaSoundManager.getSettings())
  }

  if (activeMatch) {
    return (
      <Arena3DErrorBoundary
        onReset={() => {
          setActiveMatch(null)
          onClearInvite?.()
        }}
      >
        <Arena3DGameView
          launchMode={activeMatch.launchMode}
          roomCode={activeMatch.roomCode}
          roomId={activeMatch.roomId}
          botCount={activeMatch.botCount}
          roomRules={roomRules}
          user={user}
          characterId={selectedCharacter}
          controlMode={controlMode}
          keyBindings={keyBindings}
          onExit={(saved) => {
            setActiveMatch(null)
            onClearInvite?.()
            fetchTelemetry()
            if (saved) onMatchSaved?.()
          }}
        />
      </Arena3DErrorBoundary>
    )
  }

  const selectedSpec = CHARACTERS_3D.find((c) => c.id === selectedCharacter) || CHARACTERS_3D[0]

  return (
    <div className="space-y-6">
      {/* Top 3D Arena Header & Sub-navigation with Fighting Robo Branding */}
      <div className="arena-card relative overflow-hidden p-4 sm:p-5 border border-rose-500/35 bg-gradient-to-r from-slate-950 via-slate-950/95 to-cyan-950/45 rounded-2xl shadow-xl shadow-rose-950/20">
        <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-rose-500/10 blur-2xl" />
        <div className="pointer-events-none absolute -left-10 -bottom-10 h-36 w-36 rounded-full bg-cyan-500/10 blur-2xl" />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 sm:gap-4">
            <div className="relative w-24 h-16 sm:w-32 sm:h-20 rounded-xl overflow-hidden border border-rose-500/40 bg-slate-950 shadow-lg shadow-rose-500/20 flex-shrink-0">
              <img
                src="/images/fighting-robo-logo.jpg"
                alt="Fighting Robo 3D Battle Arena Logo"
                className="w-full h-full object-cover object-center"
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black text-white tracking-tight uppercase">
                  FIGHTING ROBO <span className="text-cyan-400">• 3D ARENA</span>
                </h2>
                <Badge className="bg-cyan-500/20 text-cyan-300 border-cyan-400/40 text-[10px] font-black">
                  2–4 PLAYERS • ALL DEVICES
                </Badge>
              </div>
              <p className="text-xs text-white/65 mt-1">
                Stronger together. Ready to fight. Real-time 3D combat for mobile, tablet, and desktop.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {onOpenVoiceConnect && (
              <Button
                size="sm"
                variant="outline"
                onClick={onOpenVoiceConnect}
                className="text-xs font-bold rounded-xl gap-1.5 border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 hover:text-white"
              >
                <Mic className="w-3.5 h-3.5" />
                Voice: Random &amp; 1v1
              </Button>
            )}
            {[
              { id: "menu", label: "Main Menu", icon: Swords },
              { id: "characters", label: "Fighters", icon: Sparkles },
              { id: "profile", label: "3D Profile", icon: User },
              { id: "settings", label: "Settings", icon: Settings },
            ].map((item) => {
              const Icon = item.icon
              const active = subView === item.id
              return (
                <Button
                  key={item.id}
                  size="sm"
                  variant={active ? "default" : "outline"}
                  onClick={() => setSubView(item.id as MenuSubView)}
                  className={`text-xs font-bold rounded-xl gap-1.5 ${
                    active
                      ? "bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white border-none shadow-md shadow-cyan-500/20"
                      : "border-white/15 bg-black/40 text-white/75 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </Button>
              )
            })}
          </div>
        </div>
      </div>

      {/* MAIN MENU VIEW */}
      {subView === "menu" && (
        <div className="space-y-5">
          {/* Primary 3 Interactive 3D Flip Cards (Mobile / Tablet / Laptop Responsive) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {/* Card 1: Public Online Matchmaking */}
            <div
              onClick={() => toggleCardFlip("online")}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  toggleCardFlip("online")
                }
              }}
              aria-label="Toggle Online Multiplayer card details"
              className="group cursor-pointer [perspective:1200px] min-h-[268px]"
            >
              <div
                className="relative h-full w-full transition-transform duration-500 [transform-style:preserve-3d]"
                style={{
                  transform: flippedCards.online ? "rotateY(180deg)" : "rotateY(0deg)",
                }}
              >
                {/* Front Face */}
                <div className="arena-card p-5 border border-cyan-500/35 bg-gradient-to-br from-cyan-950/35 via-slate-950/90 to-black/80 rounded-2xl flex flex-col justify-between gap-4 min-h-[268px] [backface-visibility:hidden] shadow-lg shadow-cyan-950/20">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px] font-black">
                        ONLINE MULTIPLAYER
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300/80">
                        <RotateCw className="w-3 h-3" /> Flip
                      </span>
                    </div>
                    <h3 className="text-lg font-black text-white">Play Public 3D Match</h3>
                    <p className="text-xs text-white/65 mt-1.5 leading-relaxed">
                      Auto-match into a 2–4 player public 3D arena room with live fighters and synced physics.
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[11px] text-white/55 px-1">
                      <span>Ready Timer: 10s</span>
                      <span>2–4 Players</span>
                    </div>
                    <Button
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveMatch({ launchMode: "public" })
                      }}
                      className="w-full h-11 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-black rounded-xl gap-2"
                    >
                      <Play className="w-4 h-4 fill-current" /> Play Online Match
                    </Button>
                  </div>
                </div>

                {/* Back Face */}
                <div
                  className="arena-card p-5 border border-cyan-400/45 bg-gradient-to-br from-slate-950 via-cyan-950/40 to-indigo-950/40 rounded-2xl flex flex-col justify-between gap-4 min-h-[268px] absolute inset-0 [backface-visibility:hidden]"
                  style={{ transform: "rotateY(180deg)" }}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="text-[11px] font-black uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                        <Gamepad2 className="w-3.5 h-3.5" /> Matchmaking Intel
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-white/60">
                        <RotateCw className="w-3 h-3" /> Back
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-white/75 leading-relaxed">
                      <li>• <strong>Auto Match:</strong> Pairs you into an active lobby or hosts a new arena.</li>
                      <li>• <strong>10s Countdown:</strong> Starts automatically once fighters mark Ready.</li>
                      <li>• <strong>Server Sync:</strong> Server-authoritative hits, specials &amp; elimination.</li>
                      <li>• <strong>Drop-in Spectator:</strong> Watch live battles anytime from Live Rooms.</li>
                    </ul>
                  </div>
                  <Button
                    onClick={(e) => {
                      e.stopPropagation()
                      setActiveMatch({ launchMode: "public" })
                    }}
                    className="w-full h-11 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black rounded-xl gap-2"
                  >
                    <Play className="w-4 h-4 fill-current" /> Enter Public Queue
                  </Button>
                </div>
              </div>
            </div>

            {/* Card 2: Offline Practice vs AI */}
            <div
              onClick={() => toggleCardFlip("offline")}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  toggleCardFlip("offline")
                }
              }}
              aria-label="Toggle Offline Practice vs AI card details"
              className="group cursor-pointer [perspective:1200px] min-h-[268px]"
            >
              <div
                className="relative h-full w-full transition-transform duration-500 [transform-style:preserve-3d]"
                style={{
                  transform: flippedCards.offline ? "rotateY(180deg)" : "rotateY(0deg)",
                }}
              >
                {/* Front Face */}
                <div className="arena-card p-5 border border-purple-500/35 bg-gradient-to-br from-purple-950/35 via-slate-950/90 to-black/80 rounded-2xl flex flex-col justify-between gap-4 min-h-[268px] [backface-visibility:hidden] shadow-lg shadow-purple-950/20">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <Badge className="bg-purple-500/20 text-purple-300 border-purple-500/40 text-[10px] font-black">
                        OFFLINE / SOLO PRACTICE
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-300/80">
                        <RotateCw className="w-3 h-3" /> Flip
                      </span>
                    </div>
                    <h3 className="text-lg font-black text-white">Practice vs AI Fighters</h3>
                    <p className="text-xs text-white/65 mt-1.5 leading-relaxed">
                      Sharpen combos, block timing, and specials against smart AI bots anytime.
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-between text-xs text-white/75"
                    >
                      <span className="flex items-center gap-1.5 font-bold">
                        <Bot className="w-3.5 h-3.5 text-purple-400" /> Opponents:
                      </span>
                      <div className="flex gap-1">
                        {[1, 2, 3].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setOfflineBots(n)
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-colors ${
                              offlineBots === n
                                ? "bg-purple-600 border-purple-400 text-white"
                                : "bg-white/5 border-white/15 text-white/65 hover:text-white"
                            }`}
                          >
                            {n + 1}P ({n} AI)
                          </button>
                        ))}
                      </div>
                    </div>
                    <Button
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveMatch({ launchMode: "offline", botCount: offlineBots })
                      }}
                      className="w-full h-11 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white font-black rounded-xl gap-2"
                    >
                      <Swords className="w-4 h-4" /> Start Offline Arena
                    </Button>
                  </div>
                </div>

                {/* Back Face */}
                <div
                  className="arena-card p-5 border border-purple-400/45 bg-gradient-to-br from-slate-950 via-purple-950/40 to-pink-950/35 rounded-2xl flex flex-col justify-between gap-4 min-h-[268px] absolute inset-0 [backface-visibility:hidden]"
                  style={{ transform: "rotateY(180deg)" }}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="text-[11px] font-black uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                        <Bot className="w-3.5 h-3.5" /> Solo Bot Lab
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-white/60">
                        <RotateCw className="w-3 h-3" /> Back
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-white/75 leading-relaxed">
                      <li>• <strong>Identical Physics:</strong> Bots obey the exact same cooldowns &amp; HP rules.</li>
                      <li>• <strong>Zero Wait:</strong> Instant launch with 1, 2, or 3 AI opponents.</li>
                      <li>• <strong>Practice Shield:</strong> Test 70% block reduction against AI specials.</li>
                      <li>• <strong>Controls Test:</strong> Try WASD/Mouse or Touch Pad before ranked matches.</li>
                    </ul>
                  </div>
                  <Button
                    onClick={(e) => {
                      e.stopPropagation()
                      setActiveMatch({ launchMode: "offline", botCount: offlineBots })
                    }}
                    className="w-full h-11 bg-gradient-to-r from-purple-500 to-pink-600 hover:from-purple-400 hover:to-pink-500 text-white font-black rounded-xl gap-2"
                  >
                    <Swords className="w-4 h-4" /> Fight {offlineBots} AI Bot{offlineBots > 1 ? "s" : ""}
                  </Button>
                </div>
              </div>
            </div>

            {/* Card 3: Fighting Robo Showcase, Selected Fighter & Combat Rules */}
            <div
              onClick={() => toggleCardFlip("fighter")}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  toggleCardFlip("fighter")
                }
              }}
              aria-label="Toggle Selected Fighter and Combat Rules card"
              className="group cursor-pointer [perspective:1200px] min-h-[268px] md:col-span-2 lg:col-span-1"
            >
              <div
                className="relative h-full w-full transition-transform duration-500 [transform-style:preserve-3d]"
                style={{
                  transform: flippedCards.fighter ? "rotateY(180deg)" : "rotateY(0deg)",
                }}
              >
                {/* Front Face */}
                <div className="arena-card p-5 border border-rose-500/35 bg-gradient-to-br from-rose-950/25 via-slate-950/90 to-black/80 rounded-2xl flex flex-col justify-between gap-4 min-h-[268px] [backface-visibility:hidden] shadow-lg shadow-rose-950/20">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px] font-black">
                        ACTIVE FIGHTER
                      </Badge>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-300/80">
                        <RotateCw className="w-3 h-3" /> Flip for Rules
                      </span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-xl bg-white/5 border border-white/10">
                      <div
                        className="w-12 h-12 rounded-xl flex items-center justify-center font-black text-white text-lg border border-white/20 flex-shrink-0"
                        style={{
                          background: `linear-gradient(135deg, ${selectedSpec.primaryColor}, ${selectedSpec.accentColor})`,
                        }}
                      >
                        {selectedSpec.name[0]}
                      </div>
                      <div className="min-w-0">
                        <div className="font-black text-white text-sm truncate">{selectedSpec.name}</div>
                        <div className="text-xs text-white/60 truncate">{selectedSpec.title}</div>
                        <div className="text-[11px] text-cyan-300 font-semibold mt-0.5 truncate">
                          Special: {selectedSpec.specialName}
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-white/55 mt-3">
                      Punch 5 DMG • Kick 10 DMG • Special 20 DMG • Block reduces 70%.
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation()
                        setSubView("characters")
                      }}
                      className="flex-1 h-11 border-white/20 bg-white/5 hover:bg-white/15 text-white font-black rounded-xl gap-2 text-xs"
                    >
                      <Sparkles className="w-4 h-4 text-cyan-400" /> Change Fighter
                    </Button>
                    <Button
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleCardFlip("fighter")
                      }}
                      className="h-11 px-3.5 border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 font-bold rounded-xl text-xs"
                    >
                      Rules
                    </Button>
                  </div>
                </div>

                {/* Back Face: Fighting Robo Combat Rules */}
                <div
                  className="arena-card p-5 border border-rose-400/45 bg-gradient-to-br from-slate-950 via-rose-950/35 to-black/90 rounded-2xl flex flex-col justify-between gap-3 min-h-[268px] absolute inset-0 [backface-visibility:hidden]"
                  style={{ transform: "rotateY(180deg)" }}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="text-[11px] font-black uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5" /> Arena Combat Rules
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-white/60">
                        <RotateCw className="w-3 h-3" /> Fighter
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-white/75 leading-relaxed">
                      <li>• <strong>Players:</strong> 2–4 fighters per match (100 HP base)</li>
                      <li>• <strong>Attacks:</strong> Punch 5 • Kick 10 • Special 20 (40 Energy)</li>
                      <li>• <strong>Block (Q / Hold):</strong> Cuts incoming damage by 70%</li>
                      <li>• <strong>Winner:</strong> Last survivor, or highest HP → Kills → Draw</li>
                      <li>• <strong>All Devices:</strong> WASD + Mouse (PC) / Touch Pad (Mobile)</li>
                    </ul>
                  </div>
                  <Button
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation()
                      setSubView("characters")
                    }}
                    className="w-full h-10 border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-white font-black rounded-xl text-xs gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-rose-300" /> Choose From 3D Roster
                  </Button>
                </div>
              </div>
            </div>
          </div>

            {/* Host Room Builder (Foldable: Public & Private, Team Mode, Level, Timing & Rules) */}
            <div className="arena-card border border-amber-500/30 bg-gradient-to-br from-amber-950/15 to-black/70 rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowHostRoomBuilder((prev) => !prev)}
                className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center flex-shrink-0">
                    <Lock className="w-4 h-4 text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-black text-white truncate">
                      Host Create Room &amp; Decide Rules
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      {roomVisibility === "private" ? "Private" : "Public"} • {roomRules.teamMode} • {roomRules.startingHp} HP • Join by Room Code
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <Badge className="hidden sm:inline-flex bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px] font-bold">
                    {showHostRoomBuilder ? "Hide Options" : "Configure"}
                  </Badge>
                  {showHostRoomBuilder ? (
                    <ChevronUp className="w-4 h-4 text-white/60" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-white/60" />
                  )}
                </div>
              </button>

              {showHostRoomBuilder && (
                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/10 space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-white/60 uppercase tracking-wider">
                      Room Visibility &amp; Combat Presets
                    </span>
                    <div className="flex gap-1.5">
                      {(["public", "private"] as const).map((vis) => (
                        <button
                          key={vis}
                          type="button"
                          onClick={() => setRoomVisibility(vis)}
                          className={`px-3 py-1 rounded-lg text-[11px] font-black uppercase border ${
                            roomVisibility === vis
                              ? "bg-amber-500 border-amber-300 text-slate-950"
                              : "bg-white/5 border-white/15 text-white/65"
                          }`}
                        >
                          {vis} Room
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="space-y-1 text-white/70">
                  <span className="font-bold">Mode</span>
                  <select
                    value={roomRules.teamMode}
                    onChange={(e) => setRoomRules((r) => ({ ...r, teamMode: e.target.value as "ffa" | "team" }))}
                    className="w-full h-9 bg-black/60 border border-white/15 rounded-xl px-2.5 text-white"
                  >
                    <option value="ffa">Free-For-All (Solo)</option>
                    <option value="team">Team Battle (Alpha vs Beta)</option>
                  </select>
                </label>

                <label className="space-y-1 text-white/70">
                  <span className="font-bold">Level / Difficulty</span>
                  <select
                    value={roomRules.difficulty}
                    onChange={(e) => setRoomRules((r) => ({ ...r, difficulty: e.target.value as ArenaDifficulty }))}
                    className="w-full h-9 bg-black/60 border border-white/15 rounded-xl px-2.5 text-white"
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                    <option value="expert">Expert</option>
                    <option value="master">Master</option>
                    <option value="grandmaster">Grandmaster</option>
                  </select>
                </label>

                <label className="space-y-1 text-white/70">
                  <span className="font-bold">Match Timing</span>
                  <select
                    value={roomRules.matchDurationSeconds}
                    onChange={(e) => setRoomRules((r) => ({ ...r, matchDurationSeconds: Number(e.target.value) }))}
                    className="w-full h-9 bg-black/60 border border-white/15 rounded-xl px-2.5 text-white"
                  >
                    <option value={60}>60 sec (Blitz)</option>
                    <option value={120}>120 sec (Fast)</option>
                    <option value={180}>180 sec (Standard)</option>
                    <option value={300}>300 sec (Marathon)</option>
                  </select>
                </label>

                <label className="space-y-1 text-white/70">
                  <span className="font-bold">Countdown</span>
                  <select
                    value={roomRules.countdownSeconds}
                    onChange={(e) => setRoomRules((r) => ({ ...r, countdownSeconds: Number(e.target.value) }))}
                    className="w-full h-9 bg-black/60 border border-white/15 rounded-xl px-2.5 text-white"
                  >
                    <option value={3}>3 sec</option>
                    <option value={5}>5 sec</option>
                    <option value={10}>10 sec</option>
                  </select>
                </label>

                <label className="space-y-1 text-white/70">
                  <span className="font-bold">Max Players</span>
                  <select
                    value={roomRules.maxPlayers}
                    onChange={(e) => setRoomRules((r) => ({ ...r, maxPlayers: Number(e.target.value) }))}
                    className="w-full h-9 bg-black/60 border border-white/15 rounded-xl px-2.5 text-white"
                  >
                    <option value={2}>2 Players (1v1)</option>
                    <option value={4}>4 Players (2v2 / FFA)</option>
                    <option value={6}>6 Players (3v3 / FFA)</option>
                  </select>
                </label>

                <label className="space-y-1 text-white/70">
                  <span className="font-bold">Starting HP</span>
                  <select
                    value={roomRules.startingHp}
                    onChange={(e) => setRoomRules((r) => ({ ...r, startingHp: Number(e.target.value) }))}
                    className="w-full h-9 bg-black/60 border border-white/15 rounded-xl px-2.5 text-white"
                  >
                    <option value={100}>100 HP</option>
                    <option value={150}>150 HP</option>
                    <option value={200}>200 HP</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-white/75">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={roomRules.allowBots}
                    onChange={(e) => setRoomRules((r) => ({ ...r, allowBots: e.target.checked }))}
                    className="accent-cyan-500"
                  />
                  Allow AI Fighters
                </label>
                {roomRules.teamMode === "team" && (
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={roomRules.friendlyFire}
                      onChange={(e) => setRoomRules((r) => ({ ...r, friendlyFire: e.target.checked }))}
                      className="accent-rose-500"
                    />
                    Team Friendly Fire
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <Button
                  onClick={() =>
                    setActiveMatch({
                      launchMode: roomVisibility === "private" ? "create_private" : "create_public",
                    })
                  }
                  className="h-11 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-black rounded-xl"
                >
                  + Create {roomVisibility === "private" ? "Private" : "Public"} Room
                </Button>

                <div className="flex gap-2">
                  <Input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="Room Code (e.g. 3D-AB12)"
                    className="h-11 bg-black/50 border-white/15 text-white font-mono text-xs uppercase rounded-xl"
                  />
                  <Button
                    disabled={!joinCode.trim()}
                    onClick={() => setActiveMatch({ launchMode: "join_private", roomCode: joinCode.trim() })}
                    className="h-11 px-4 bg-indigo-600 hover:bg-indigo-500 text-white font-black rounded-xl"
                  >
                    Join
                  </Button>
                </div>
              </div>
            </div>
              )}
            </div>

            {/* Live Public Rooms & Spectator Browser (Foldable) */}
            <div className="arena-card border border-white/10 rounded-2xl overflow-hidden">
              <div className="p-4 sm:p-5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowLiveRooms((prev) => !prev)}
                  className="flex-1 flex items-center justify-between gap-3 text-left min-w-0"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center flex-shrink-0">
                      <Users className="w-4 h-4 text-emerald-400" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-white">Live Public Rooms</span>
                        <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] font-black">
                          {telemetry.liveRooms.length} Active
                        </Badge>
                      </div>
                      <div className="text-[11px] text-white/55 truncate">
                        Join open rooms or spectate ongoing 3D matches
                      </div>
                    </div>
                  </div>
                  {showLiveRooms ? (
                    <ChevronUp className="w-4 h-4 text-white/60 flex-shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-white/60 flex-shrink-0" />
                  )}
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setShowLiveRooms(true)
                    fetchTelemetry()
                  }}
                  disabled={loadingTelemetry}
                  className="text-xs text-white/65 hover:text-white gap-1 h-8 px-2.5 flex-shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingTelemetry ? "animate-spin" : ""}`} /> Refresh
                </Button>
              </div>

              {showLiveRooms && (
                <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/10">
                  {telemetry.liveRooms.length === 0 ? (
                    <p className="text-xs text-white/45 py-3 text-center">
                      No active public rooms right now — click <strong>Play Online Match</strong> to host one instantly!
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {telemetry.liveRooms.map((r) => (
                        <div
                          key={r.roomId}
                          className="flex items-center justify-between p-3 rounded-xl bg-white/5 border border-white/10"
                        >
                          <div>
                            <div className="text-xs font-mono font-black text-cyan-300">{r.roomCode}</div>
                            <div className="text-[11px] text-white/60">
                              {r.playerCount}/{r.maxPlayers} Fighters • {r.status.toUpperCase()}
                            </div>
                          </div>
                          {r.status === "waiting" ? (
                            <Button
                              size="sm"
                              onClick={() => setActiveMatch({ launchMode: "public", roomId: r.roomId })}
                              className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-500"
                            >
                              Join
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setActiveMatch({ launchMode: "spectate", roomId: r.roomId })}
                              className="h-8 text-xs font-bold border-purple-400/40 text-purple-300 gap-1"
                            >
                              <Eye className="w-3 h-3" /> Spectate
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
        </div>
      )}

      {/* CHARACTER SELECTION VIEW */}
      {subView === "characters" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-black text-white">Select Your 3D Fighter</h3>
            <Button onClick={() => setSubView("menu")} className="bg-cyan-600 hover:bg-cyan-500 text-xs font-black rounded-xl">
              Confirm &amp; Back to Menu
            </Button>
          </div>
          <CharacterSelector3D selectedId={selectedCharacter} onSelect={handleSelectCharacter} />
        </div>
      )}

      {/* PROFILE & HISTORY VIEW */}
      {subView === "profile" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="arena-card p-5 border border-white/10 rounded-2xl space-y-4">
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <User className="w-4 h-4 text-cyan-400" /> {user.name} — 3D Combat Stats
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { label: "Matches", value: telemetry.userStats.matchesPlayed, color: "text-white" },
                { label: "Wins", value: telemetry.userStats.wins, color: "text-emerald-400" },
                { label: "Win Rate", value: `${telemetry.userStats.winRate}%`, color: "text-cyan-400" },
                { label: "Total Kills", value: telemetry.userStats.totalKills, color: "text-amber-400" },
                { label: "Total Damage", value: telemetry.userStats.totalDamage, color: "text-rose-400" },
                { label: "Draws", value: telemetry.userStats.draws, color: "text-indigo-300" },
              ].map((st) => (
                <div key={st.label} className="p-3 rounded-xl bg-white/5 border border-white/10 text-center">
                  <div className="text-[10px] uppercase font-bold text-white/50">{st.label}</div>
                  <div className={`text-xl font-black mt-0.5 ${st.color}`}>{st.value}</div>
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-2">
              <h4 className="text-xs font-black uppercase text-white/60">Recent 3D Match History</h4>
              {telemetry.history.length === 0 ? (
                <p className="text-xs text-white/45 py-4 text-center">No 3D Arena matches recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {telemetry.history.map((m: any) => {
                    const me = (m.participants || []).find((p: any) => p.userId === user.id)
                    return (
                      <div key={m.roomId} className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 border border-white/10 text-xs">
                        <div>
                          <div className="font-bold text-white">
                            {m.isDraw ? "Draw" : me?.placement === 1 ? "Victory (#1)" : `Placed #${me?.placement || "-"}`}
                            <span className="text-white/40 ml-2 uppercase text-[10px]">({m.mode})</span>
                          </div>
                          <div className="text-[11px] text-white/50">
                            Kills: {me?.kills || 0} • Damage: {me?.damageDealt || 0} • {m.durationSeconds || 0}s
                          </div>
                        </div>
                        <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">
                          +{me?.xpGained || 0} XP
                        </Badge>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 3D Live Leaderboard */}
          <div className="arena-card p-5 border border-white/10 rounded-2xl space-y-4">
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" /> 3D Arena Leaderboard
            </h3>
            {telemetry.leaderboard.length === 0 ? (
              <p className="text-xs text-white/45 py-6 text-center">Play an online or offline 3D match to claim #1!</p>
            ) : (
              <div className="space-y-2">
                {telemetry.leaderboard.map((row: any, idx: number) => (
                  <div key={row._id || idx} className="flex items-center justify-between p-3 rounded-xl bg-white/5 border border-white/10 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="w-6 h-6 rounded-lg bg-amber-500/15 text-amber-300 font-black flex items-center justify-center">
                        {idx === 0 ? <Crown className="w-3.5 h-3.5" /> : idx + 1}
                      </span>
                      <div>
                        <div className="font-bold text-white">{row.name}</div>
                        <div className="text-[10px] text-white/50">{row.matches} matches • {row.damageDealt} DMG</div>
                      </div>
                    </div>
                    <div className="text-right font-black">
                      <span className="text-emerald-400">{row.wins}W</span>
                      <span className="text-white/30 mx-1">/</span>
                      <span className="text-rose-400">{row.kills}K</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SETTINGS VIEW (Audio + Auto Device Controls + Configurable Keybindings) */}
      {subView === "settings" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Audio & Device Mode */}
          <div className="arena-card p-5 border border-white/10 rounded-2xl space-y-5">
            <h3 className="text-base font-black text-white flex items-center gap-2">
              {audioSettings.muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-cyan-400" />}
              Audio &amp; Device Controls
            </h3>

            <div className="space-y-3 text-xs">
              {[
                { key: "masterVolume" as const, label: "Master Volume" },
                { key: "musicVolume" as const, label: "Background Music Volume" },
                { key: "sfxVolume" as const, label: "Combat Sound Effects Volume" },
              ].map((slider) => (
                <div key={slider.key} className="space-y-1">
                  <div className="flex justify-between text-white/80 font-bold">
                    <span>{slider.label}</span>
                    <span>{Math.round(audioSettings[slider.key] * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(audioSettings[slider.key] * 100)}
                    onChange={(e) => updateAudio({ [slider.key]: Number(e.target.value) / 100 })}
                    className="w-full accent-cyan-500 cursor-pointer"
                  />
                </div>
              ))}

              <div className="flex items-center justify-between pt-1 gap-2">
                <span className="font-bold text-white/80">Audio Controls</span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      arenaSoundManager.unlockAudio()
                      arenaSoundManager.play("punch")
                      setTimeout(() => arenaSoundManager.play("hit"), 160)
                    }}
                    className="text-xs font-bold rounded-xl border-cyan-500/40 text-cyan-300"
                  >
                    Test Sound
                  </Button>
                  <Button
                    size="sm"
                    variant={audioSettings.muted ? "destructive" : "outline"}
                    onClick={() => updateAudio({ muted: !audioSettings.muted })}
                    className="text-xs font-bold rounded-xl"
                  >
                    {audioSettings.muted ? "Muted" : "Audio Active"}
                  </Button>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-emerald-400" /> Device Input Mode
              </div>
              <p className="text-[11px] text-white/55">
                &ldquo;Auto&rdquo; automatically activates touch joystick &amp; combat buttons on phones/tablets and keyboard/mouse on desktops.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(["auto", "desktop", "touch"] as ControlMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleControlModeChange(m)}
                    className={`py-2 px-3 rounded-xl text-xs font-black uppercase border ${
                      controlMode === m
                        ? "bg-cyan-600 border-cyan-400 text-white"
                        : "bg-white/5 border-white/15 text-white/65"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Configurable Keybindings */}
          <div className="arena-card p-5 border border-white/10 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-400" /> Configurable Controls
              </h3>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setKeyBindings({ ...DEFAULT_KEY_BINDINGS })
                  try {
                    localStorage.setItem("arena_3d_keybindings", JSON.stringify(DEFAULT_KEY_BINDINGS))
                  } catch {}
                }}
                className="text-xs text-white/60 hover:text-white"
              >
                Reset Defaults
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {KEY_LABELS.map((item) => {
                const isEditing = rebindingKey === item.key
                return (
                  <div key={item.key} className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 border border-white/10">
                    <span className="text-white/80 font-semibold">{item.label}</span>
                    <button
                      type="button"
                      onClick={() => setRebindingKey(item.key)}
                      className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-black border ${
                        isEditing
                          ? "bg-amber-500/30 border-amber-400 text-amber-200 animate-pulse"
                          : "bg-black/50 border-white/20 text-cyan-300 hover:border-cyan-400"
                      }`}
                    >
                      {isEditing ? "Press key..." : keyBindings[item.key]}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
