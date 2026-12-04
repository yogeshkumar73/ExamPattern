"use client"

import { useCallback, useEffect, useState } from "react"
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
  Crown,
  Eye,
  Gamepad2,
  KeyRound,
  Lock,
  Mic,
  Play,
  RefreshCw,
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
import { Arena3DGameView } from "./Arena3DGameView"
import { CharacterSelector3D } from "./CharacterSelector3D"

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
      {/* Top 3D Arena Header & Sub-navigation */}
      <div className="arena-card p-4 sm:p-5 border border-cyan-500/30 bg-gradient-to-r from-indigo-950/60 via-slate-950/90 to-cyan-950/40 rounded-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/25 flex-shrink-0">
              <Gamepad2 className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black text-white tracking-tight">
                  3D MULTIPLAYER BATTLE ARENA
                </h2>
                <Badge className="bg-cyan-500/20 text-cyan-300 border-cyan-400/40 text-[10px] font-black">
                  2–4 PLAYERS • ALL DEVICES
                </Badge>
              </div>
              <p className="text-xs text-white/65 mt-0.5">
                Real-time 3D fighting arena with server-authoritative combat, 70% block reduction, and auto mobile/desktop controls.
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
                      ? "bg-cyan-600 hover:bg-cyan-500 text-white border-none"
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
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Left 2 Columns: Play Options */}
          <div className="xl:col-span-2 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Public Online Matchmaking */}
              <div className="arena-card p-5 border border-cyan-500/30 bg-gradient-to-br from-cyan-950/30 to-black/70 rounded-2xl flex flex-col justify-between gap-4">
                <div>
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px] font-black mb-2">
                    ONLINE MULTIPLAYER
                  </Badge>
                  <h3 className="text-lg font-black text-white">Play Public 3D Match</h3>
                  <p className="text-xs text-white/65 mt-1">
                    Auto-match into a 2–4 player public 3D arena room. 10-second countdown begins once fighters are ready.
                  </p>
                </div>
                <Button
                  onClick={() => setActiveMatch({ launchMode: "public" })}
                  className="w-full h-11 bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-black rounded-xl gap-2"
                >
                  <Play className="w-4 h-4 fill-current" /> Play Online Match
                </Button>
              </div>

              {/* Offline Practice vs AI */}
              <div className="arena-card p-5 border border-purple-500/30 bg-gradient-to-br from-purple-950/30 to-black/70 rounded-2xl flex flex-col justify-between gap-4">
                <div>
                  <Badge className="bg-purple-500/20 text-purple-300 border-purple-500/40 text-[10px] font-black mb-2">
                    OFFLINE / SOLO PRACTICE
                  </Badge>
                  <h3 className="text-lg font-black text-white">Practice vs AI Fighters</h3>
                  <p className="text-xs text-white/65 mt-1">
                    Test combos, block timing, and specials against smart AI bots using the exact same combat rules.
                  </p>
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-white/75">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Bot className="w-3.5 h-3.5 text-purple-400" /> Opponents:
                    </span>
                    <div className="flex gap-1">
                      {[1, 2, 3].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setOfflineBots(n)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-black border ${
                            offlineBots === n
                              ? "bg-purple-600 border-purple-400 text-white"
                              : "bg-white/5 border-white/15 text-white/65"
                          }`}
                        >
                          {n + 1}P ({n} AI)
                        </button>
                      ))}
                    </div>
                  </div>
                  <Button
                    onClick={() => setActiveMatch({ launchMode: "offline", botCount: offlineBots })}
                    className="w-full h-11 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 text-white font-black rounded-xl gap-2"
                  >
                    <Swords className="w-4 h-4" /> Start Offline Arena
                  </Button>
                </div>
              </div>
            </div>

            {/* Host Room Builder (Public & Private, Team Mode, Level, Timing & Rules) */}
            <div className="arena-card p-5 border border-amber-500/30 bg-gradient-to-br from-amber-950/15 to-black/70 rounded-2xl space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-400" /> Host Create Room &amp; Decide Rules
                </h3>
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

            {/* Live Public Rooms & Spectator Browser */}
            <div className="arena-card p-5 border border-white/10 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-400" /> Live Public Rooms
                </h3>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={fetchTelemetry}
                  disabled={loadingTelemetry}
                  className="text-xs text-white/60 hover:text-white gap-1 h-7"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingTelemetry ? "animate-spin" : ""}`} /> Refresh
                </Button>
              </div>
              {telemetry.liveRooms.length === 0 ? (
                <p className="text-xs text-white/45 py-3 text-center">
                  No active public rooms right now — click <strong>Play Online Match</strong> to host one instantly!
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
          </div>

          {/* Right Column: Active Fighter & Rules Summary */}
          <div className="space-y-4">
            <div className="arena-card p-5 border border-white/15 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-white/50">Selected Fighter</span>
                <button
                  type="button"
                  onClick={() => setSubView("characters")}
                  className="text-xs font-bold text-cyan-400 hover:underline"
                >
                  Change Fighter
                </button>
              </div>
              <div className="flex items-center gap-3 p-3 rounded-xl bg-white/5 border border-white/10">
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center font-black text-white text-lg border border-white/20"
                  style={{
                    background: `linear-gradient(135deg, ${selectedSpec.primaryColor}, ${selectedSpec.accentColor})`,
                  }}
                >
                  {selectedSpec.name[0]}
                </div>
                <div>
                  <div className="font-black text-white text-sm">{selectedSpec.name}</div>
                  <div className="text-xs text-white/60">{selectedSpec.title}</div>
                  <div className="text-[11px] text-cyan-300 font-semibold mt-0.5">
                    Special: {selectedSpec.specialName}
                  </div>
                </div>
              </div>
            </div>

            <div className="arena-card p-5 border border-white/10 rounded-2xl space-y-2.5 text-xs">
              <h4 className="font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-cyan-400" /> Arena Combat Rules
              </h4>
              <ul className="space-y-1.5 text-white/70">
                <li>• <strong>Players:</strong> 2–4 fighters per match (100 HP each)</li>
                <li>• <strong>Punch:</strong> 5 DMG • <strong>Kick:</strong> 10 DMG • <strong>Special:</strong> 20 DMG (40 Energy)</li>
                <li>• <strong>Block (Q / Hold):</strong> Reduces incoming damage by 70%</li>
                <li>• <strong>Winner:</strong> Last survivor, or highest HP → Kills → Draw</li>
                <li>• <strong>All Devices:</strong> WASD + Mouse on Desktop, Auto Touch Pad on Mobile/Tablet</li>
              </ul>
            </div>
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
