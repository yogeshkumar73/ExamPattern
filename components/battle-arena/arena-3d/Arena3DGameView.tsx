"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Arena3DSceneController } from "@/lib/arena-3d/arenaScene"
import {
  ARENA_3D_RULES,
  clampEnergy,
  clampHp,
  computeDamage,
  isTargetInAttackRange,
  resolveArenaCollisions,
  resolveWinnerByRules,
} from "@/lib/arena-3d/rules"
import { arenaSoundManager } from "@/lib/arena-3d/soundManager"
import {
  CHARACTERS_3D,
  DEFAULT_ROOM_RULES,
  type Arena3DRoomSnapshot,
  type AttackType,
  type CharacterId,
  type ControlMode,
  type DamageEvent,
  type FighterState,
  type KeyBindings,
  type MatchResultSummary,
  type RoomRulesConfig,
} from "@/lib/arena-3d/types"
import {
  Bot,
  Check,
  Clock,
  Copy,
  Crown,
  Link2,
  Loader2,
  LogOut,
  Medal,
  Play,
  RotateCcw,
  Send,
  Shield,
  Skull,
  Swords,
  Trophy,
  Users,
} from "lucide-react"
import { Arena3DHud, type FloatingDamagePopup } from "./Arena3DHud"
import { Arena3DVoiceBar } from "./Arena3DVoiceBar"
import { TouchControlsOverlay } from "./TouchControlsOverlay"

interface Arena3DGameViewProps {
  launchMode: "public" | "create_public" | "create_private" | "join_private" | "offline" | "spectate"
  roomCode?: string
  roomId?: string
  botCount?: number
  roomRules?: RoomRulesConfig
  user: { id: string; name: string; avatar: string }
  characterId: CharacterId
  controlMode: ControlMode
  keyBindings: KeyBindings
  onExit: (matchSaved?: boolean) => void
}

function detectTouchSupport(mode: ControlMode): boolean {
  if (mode === "touch") return true
  if (mode === "desktop") return false
  if (typeof window === "undefined") return false
  const coarse = window.matchMedia?.("(pointer: coarse)")?.matches
  const touchPoints = (navigator?.maxTouchPoints || 0) > 0
  return Boolean(coarse || touchPoints || window.innerWidth < 900)
}

export function Arena3DGameView({
  launchMode,
  roomCode,
  roomId,
  botCount = 2,
  roomRules = DEFAULT_ROOM_RULES,
  user,
  characterId,
  controlMode,
  keyBindings,
  onExit,
}: Arena3DGameViewProps) {
  const isOffline = launchMode === "offline"
  const canvasHostRef = useRef<HTMLDivElement | null>(null)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const sceneCtrlRef = useRef<Arena3DSceneController | null>(null)
  const eventSourceRef = useRef<EventSource | null>(null)

  const [room, setRoom] = useState<Arena3DRoomSnapshot | null>(null)
  const [localPlayerId, setLocalPlayerId] = useState<string | null>(null)
  const [isSpectator, setIsSpectator] = useState(launchMode === "spectate")
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [matchResult, setMatchResult] = useState<MatchResultSummary | null>(null)
  const [damageEvents, setDamageEvents] = useState<DamageEvent[]>([])
  const [floatingPopups, setFloatingPopups] = useState<FloatingDamagePopup[]>([])
  const [killFeed, setKillFeed] = useState<Array<{ id: string; text: string; timestamp: number }>>([])
  const [comboCount, setComboCount] = useState(0)
  const [targetInfo, setTargetInfo] = useState<{ name: string; dist: number; inRange: boolean } | null>(null)
  const [cooldowns, setCooldowns] = useState({ punch: 0, kick: 0, special: 0, dodge: 0 })
  const [engineStatus, setEngineStatus] = useState<{ mode: "python-ws" | "online-sse" | "local"; pingMs: number | null; fps: number }>({
    mode: isOffline ? "local" : "online-sse",
    pingMs: null,
    fps: 60,
  })
  const [autoAim, setAutoAim] = useState(true)
  const [isPaused, setIsPaused] = useState(false)
  const [isMuted, setIsMuted] = useState(() => arenaSoundManager.getSettings().muted)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isRotateMode, setIsRotateMode] = useState(false)
  const [isLandscapeCompact, setIsLandscapeCompact] = useState(false)
  const [showConsolePad, setShowConsolePad] = useState(() => controlMode !== "desktop")
  const [copiedCode, setCopiedCode] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [lobbyNotice, setLobbyNotice] = useState<string | null>(null)
  const [startingMatch, setStartingMatch] = useState(false)

  // Invite students panel state
  const [students, setStudents] = useState<Array<{ id: string; name: string; email?: string }>>([])
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set())
  const [inviteStatus, setInviteStatus] = useState<string | null>(null)

  // Live simulation refs
  const roomRef = useRef<Arena3DRoomSnapshot | null>(null)
  const localPlayerIdRef = useRef<string | null>(null)
  const localPhysRef = useRef({
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rotY: 0,
    isBlocking: false,
    isSprinting: false,
    dodgeUntil: 0,
    dodgeDirX: 0,
    dodgeDirZ: 0,
    lastDodgeAt: 0,
    lastAttackAt: { punch: 0, kick: 0, special: 0 } as Record<AttackType, number>,
    attackSeq: 0,
  })
  const keysDownRef = useRef<Set<string>>(new Set())
  const touchMoveRef = useRef({ dx: 0, dz: 0, sprinting: false })
  const isPausedRef = useRef(false)
  const triggerAttackRef = useRef<(type: AttackType) => void>(() => {})
  const savedMatchRef = useRef(false)
  const autoAimRef = useRef(true)
  const comboRef = useRef({ count: 0, lastHitAt: 0 })
  const pythonWsRef = useRef<WebSocket | null>(null)
  const pythonActiveRef = useRef(false)
  const pythonAttemptRef = useRef(0)
  const inputSeqRef = useRef(0)
  const offlineBotsMetaRef = useRef<
    Record<string, { lastAttackAt: Record<AttackType, number>; lastDodgeAt: number; strafeDir: number; nextDecisionAt: number }>
  >({})
  const offlineStartTimeRef = useRef<number>(0)

  useEffect(() => {
    autoAimRef.current = autoAim
  }, [autoAim])

  const computeStereoPan = useCallback((wx: number, wz: number): number => {
    const ctrl = sceneCtrlRef.current
    const myId = localPlayerIdRef.current
    const me = myId ? roomRef.current?.players.find((p) => p.playerId === myId) : undefined
    if (!ctrl || !me) return 0
    const dx = wx - me.x
    const dz = wz - me.z
    const yaw = ctrl.getCameraYaw()
    // Camera right vector
    const rightX = Math.cos(yaw)
    const rightZ = -Math.sin(yaw)
    const lateral = dx * rightX + dz * rightZ
    return Math.max(-0.85, Math.min(0.85, lateral / 8))
  }, [])

  const pushFloatingPopup = useCallback((x: number, y: number, z: number, dmg: number, blocked: boolean, isSpecial?: boolean) => {
    const ctrl = sceneCtrlRef.current
    if (!ctrl) return
    const proj = ctrl.projectWorldToScreen(x, y + 1.1, z)
    if (!proj.visible) return
    const id = `fp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const text = blocked ? `BLOCKED -${dmg}` : isSpecial ? `⚡ -${dmg}!` : `-${dmg}`
    const now = Date.now()
    setFloatingPopups((prev) => [...prev.filter((p) => now - p.createdAt < 750).slice(-6), { id, x: proj.x, y: proj.y, text, blocked, isSpecial, createdAt: now }])
    setTimeout(() => {
      setFloatingPopups((prev) => prev.filter((p) => p.id !== id))
    }, 760)
  }, [])

  const registerLocalHitCombo = useCallback(() => {
    const now = Date.now()
    if (now - comboRef.current.lastHitAt < 2300) {
      comboRef.current.count += 1
    } else {
      comboRef.current.count = 1
    }
    comboRef.current.lastHitAt = now
    setComboCount(comboRef.current.count)
    if (comboRef.current.count >= 2) {
      arenaSoundManager.playCombo(comboRef.current.count)
    }
  }, [])

  useEffect(() => {
    isPausedRef.current = isPaused
    if (pythonActiveRef.current && pythonWsRef.current?.readyState === WebSocket.OPEN) {
      pythonWsRef.current.send(JSON.stringify({ type: "pause", paused: isPaused }))
    }
  }, [isPaused])

  useEffect(() => {
    setShowConsolePad(controlMode === "touch" || controlMode === "auto" || detectTouchSupport(controlMode))
  }, [controlMode])

  useEffect(() => {
    wrapperRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [])

  useEffect(() => {
    const onFs = () => {
      const fsActive = Boolean(document.fullscreenElement)
      setIsFullscreen(fsActive)
      if (!fsActive) setIsRotateMode(false)
      setTimeout(() => sceneCtrlRef.current?.forceResize(), 120)
    }
    const updateOrientationState = () => {
      if (typeof window === "undefined") return
      const landscape = window.innerWidth > window.innerHeight
      setIsLandscapeCompact(landscape && window.innerHeight <= 560)
      setTimeout(() => sceneCtrlRef.current?.forceResize(), 140)
    }
    updateOrientationState()
    document.addEventListener("fullscreenchange", onFs)
    window.addEventListener("orientationchange", updateOrientationState)
    window.addEventListener("resize", updateOrientationState)
    return () => {
      document.removeEventListener("fullscreenchange", onFs)
      window.removeEventListener("orientationchange", updateOrientationState)
      window.removeEventListener("resize", updateOrientationState)
      try {
        ;(screen.orientation as any)?.unlock?.()
      } catch {}
    }
  }, [])

  const persistOfflineMatchSummary = useCallback(async (summary: MatchResultSummary) => {
    if (savedMatchRef.current) return
    savedMatchRef.current = true
    try {
      await fetch("/api/arena/arena-3d", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(summary),
      })
    } catch {}
  }, [])

  const initOfflineRoom = useCallback(() => {
    savedMatchRef.current = false
    setMatchResult(null)
    setDamageEvents([])
    setKillFeed([])
    const clampedBots = Math.max(1, Math.min(3, botCount))
    const myId = `p3d_local_${user.id}`
    const roster: FighterState[] = []

    const sp0 = ARENA_3D_RULES.SPAWN_POINTS[0]
    roster.push({
      playerId: myId,
      userId: user.id,
      name: user.name,
      avatar: user.avatar,
      characterId,
      team: roomRules.teamMode === "team" ? "alpha" : "solo",
      isBot: false,
      status: "ready",
      ready: true,
      disconnected: false,
      x: sp0.x,
      y: 0,
      z: sp0.z,
      vx: 0,
      vy: 0,
      vz: 0,
      rotY: sp0.rotY,
      hp: roomRules.startingHp,
      maxHp: roomRules.startingHp,
      energy: ARENA_3D_RULES.MAX_ENERGY,
      maxEnergy: ARENA_3D_RULES.MAX_ENERGY,
      isBlocking: false,
      isSprinting: false,
      action: "idle",
      actionUntil: 0,
      kills: 0,
      damageDealt: 0,
      eliminated: false,
      eliminatedAt: null,
    })

    const botPool = CHARACTERS_3D.filter((c) => c.id !== characterId)
    offlineBotsMetaRef.current = {}
    for (let i = 0; i < clampedBots; i++) {
      const botChar = botPool[i % botPool.length]
      const sp = ARENA_3D_RULES.SPAWN_POINTS[(i + 1) % ARENA_3D_RULES.SPAWN_POINTS.length]
      const botId = `bot_${i + 1}`
      roster.push({
        playerId: botId,
        userId: botId,
        name: `${botChar.name} (AI)`,
        avatar: "",
        characterId: botChar.id,
        team: roomRules.teamMode === "team" ? (i % 2 === 0 ? "beta" : "alpha") : "solo",
        isBot: true,
        status: "ready",
        ready: true,
        disconnected: false,
        x: sp.x,
        y: 0,
        z: sp.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rotY: sp.rotY,
        hp: roomRules.startingHp,
        maxHp: roomRules.startingHp,
        energy: ARENA_3D_RULES.MAX_ENERGY,
        maxEnergy: ARENA_3D_RULES.MAX_ENERGY,
        isBlocking: false,
        isSprinting: false,
        action: "idle",
        actionUntil: 0,
        kills: 0,
        damageDealt: 0,
        eliminated: false,
        eliminatedAt: null,
      })
      offlineBotsMetaRef.current[botId] = {
        lastAttackAt: { punch: 0, kick: 0, special: 0 },
        lastDodgeAt: 0,
        strafeDir: i % 2 === 0 ? 1 : -1,
        nextDecisionAt: 0,
      }
    }

    localPhysRef.current = {
      ...localPhysRef.current,
      x: sp0.x,
      y: 0,
      z: sp0.z,
      vx: 0,
      vy: 0,
      vz: 0,
      rotY: sp0.rotY,
      isBlocking: false,
      isSprinting: false,
    }

    const snap: Arena3DRoomSnapshot = {
      roomId: `offline_${Date.now()}`,
      roomCode: "OFFLINE",
      isPrivate: true,
      hostPlayerId: myId,
      status: "countdown",
      countdownSeconds: 3,
      matchTimerSeconds: roomRules.matchDurationSeconds,
      maxPlayers: clampedBots + 1,
      minPlayers: 2,
      players: roster,
      spectatorCount: 0,
      winnerId: null,
      winnerName: null,
      winnerTeam: null,
      isDraw: false,
      winReason: null,
      rules: roomRules,
    }
    localPlayerIdRef.current = myId
    setLocalPlayerId(myId)
    roomRef.current = snap
    setRoom(snap)
    setComboCount(0)
    setFloatingPopups([])
    pythonActiveRef.current = false
    pythonWsRef.current?.close()
    pythonWsRef.current = null
    const attemptId = ++pythonAttemptRef.current

    // Attempt lightweight Python FastAPI + NumPy 30Hz WebSocket controller
    const connectPythonEngine = async () => {
      try {
        const res = await fetch("/api/arena/arena-3d/python-control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_solo",
            userId: user.id,
            name: user.name,
            characterId,
            botCount: clampedBots,
            rules: { ...roomRules, countdownSeconds: 3 },
          }),
        })
        const data = await res.json().catch(() => null)
        if (attemptId !== pythonAttemptRef.current) return
        if (!data?.success || !data?.roomId || !data?.playerId || !data?.room) return

        const host = typeof window !== "undefined" ? window.location.hostname : "127.0.0.1"
        const wsOrigin = (data.wsBase as string | undefined)?.replace("127.0.0.1", host) || `ws://${host}:8001`
        const ws = new WebSocket(`${wsOrigin}/api/v1/arena-3d/ws/${encodeURIComponent(data.roomId)}/${encodeURIComponent(data.playerId)}`)
        pythonWsRef.current = ws

        let pingTimer: ReturnType<typeof setInterval> | null = null

        ws.onopen = () => {
          if (attemptId !== pythonAttemptRef.current) {
            ws.close()
            return
          }
          pythonActiveRef.current = true
          localPlayerIdRef.current = data.playerId
          setLocalPlayerId(data.playerId)
          roomRef.current = data.room
          setRoom(data.room)
          const pyMe = data.room.players?.find((p: FighterState) => p.playerId === data.playerId)
          if (pyMe) {
            localPhysRef.current.x = pyMe.x
            localPhysRef.current.y = pyMe.y
            localPhysRef.current.z = pyMe.z
            localPhysRef.current.rotY = pyMe.rotY
          }
          setEngineStatus((prev) => ({ ...prev, mode: "python-ws" }))
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "ping", ts: Date.now() }))
            }
          }, 2000)
        }

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data)
            if (msg.type === "pong" && typeof msg.ts === "number") {
              setEngineStatus((prev) => ({ ...prev, mode: "python-ws", pingMs: Math.max(1, Date.now() - msg.ts) }))
              return
            }
            if (msg.type === "countdown") {
              arenaSoundManager.play("countdown")
              if (roomRef.current) {
                roomRef.current.status = "countdown"
                roomRef.current.countdownSeconds = msg.seconds
                setRoom({ ...roomRef.current })
              }
              return
            }
            if (msg.type === "match_start" && msg.room) {
              roomRef.current = msg.room
              setRoom(msg.room)
              arenaSoundManager.play("round_start")
              arenaSoundManager.startMusic()
              return
            }
            if (msg.type === "sfx") {
              arenaSoundManager.play(msg.key, {
                characterId: msg.characterId,
                pan: typeof msg.x === "number" ? computeStereoPan(msg.x, typeof msg.z === "number" ? msg.z : 0) : 0,
              })
              return
            }
            if (msg.type === "attack_fx" && msg.payload) {
              const p = msg.payload
              sceneCtrlRef.current?.spawnAttackFx(p.x, p.y, p.z, p.rotY, p.attackType, p.characterId)
              if (p.attackerId !== localPlayerIdRef.current) {
                arenaSoundManager.play(p.attackType, {
                  characterId: p.characterId,
                  pan: computeStereoPan(p.x, p.z),
                })
              }
              return
            }
            if (msg.type === "hit" && msg.payload) {
              const h = msg.payload
              sceneCtrlRef.current?.spawnHitSparks(h.x, h.y, h.z, h.blocked)
              sceneCtrlRef.current?.triggerHitFlash(h.targetId)
              pushFloatingPopup(h.x, h.y, h.z, h.damage, h.blocked, h.attackType === "special")
              arenaSoundManager.play(h.blocked ? "block" : "hit", {
                characterId: h.targetCharacterId,
                pan: computeStereoPan(h.x, h.z),
              })
              if (h.attackerId === localPlayerIdRef.current && !h.blocked) {
                registerLocalHitCombo()
              }
              setDamageEvents((prev) => [...prev.slice(-5), h as DamageEvent])
              return
            }
            if (msg.type === "elimination" && msg.payload) {
              const e = msg.payload
              arenaSoundManager.play("elimination")
              setKillFeed((prev) => [
                ...prev.slice(-4),
                { id: `kf_${e.timestamp}_${Math.random()}`, text: `${e.attackerName} eliminated ${e.targetName}`, timestamp: e.timestamp },
              ])
              return
            }
            if (msg.type === "match_end" && msg.payload) {
              if (msg.room) {
                roomRef.current = msg.room
                setRoom(msg.room)
              }
              arenaSoundManager.stopMusic()
              arenaSoundManager.play("victory")
              setMatchResult(msg.payload as MatchResultSummary)
              persistOfflineMatchSummary(msg.payload as MatchResultSummary)
              return
            }
            if (msg.type === "state_tick" && msg.room) {
              const nextRoom = msg.room as Arena3DRoomSnapshot
              // Keep local player predicted coordinates smooth while reconciling large drifts
              const myPid = localPlayerIdRef.current
              const prevMe = roomRef.current?.players.find((p) => p.playerId === myPid)
              const serverMe = nextRoom.players.find((p) => p.playerId === myPid)
              if (serverMe && nextRoom.status === "active") {
                const drift = Math.hypot(serverMe.x - localPhysRef.current.x, serverMe.z - localPhysRef.current.z)
                if (drift > 1.65) {
                  localPhysRef.current.x = serverMe.x
                  localPhysRef.current.z = serverMe.z
                } else {
                  localPhysRef.current.x += (serverMe.x - localPhysRef.current.x) * 0.25
                  localPhysRef.current.z += (serverMe.z - localPhysRef.current.z) * 0.25
                }
                localPhysRef.current.y += (serverMe.y - localPhysRef.current.y) * 0.35
                serverMe.x = localPhysRef.current.x
                serverMe.y = localPhysRef.current.y
                serverMe.z = localPhysRef.current.z
                serverMe.rotY = localPhysRef.current.rotY
                const nowMs = Date.now()
                if (prevMe && prevMe.actionUntil > nowMs && (serverMe.action === "idle" || serverMe.action === "walk" || serverMe.action === "run")) {
                  serverMe.action = prevMe.action
                  serverMe.actionUntil = prevMe.actionUntil
                }
              }
              roomRef.current = nextRoom
            }
          } catch {}
        }

        ws.onclose = () => {
          if (pingTimer) clearInterval(pingTimer)
          pythonActiveRef.current = false
          setEngineStatus((prev) => ({ ...prev, mode: "local", pingMs: null }))
        }
        ws.onerror = () => {
          if (pingTimer) clearInterval(pingTimer)
          pythonActiveRef.current = false
        }
      } catch {}
    }

    connectPythonEngine()
  }, [botCount, characterId, computeStereoPan, persistOfflineMatchSummary, pushFloatingPopup, registerLocalHitCombo, roomRules, user.avatar, user.id, user.name])

  // Load registered students for Invite Notifications
  useEffect(() => {
    if (isOffline) return
    fetch(`/api/notifications?action=recipients&userId=${encodeURIComponent(user.id)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.recipients)) {
          setStudents(
            d.recipients
              .filter((s: any) => String(s._id || s.id) !== user.id)
              .map((s: any) => ({ id: String(s._id || s.id), name: s.name || "Student", email: s.email }))
          )
        }
      })
      .catch(() => {})
  }, [isOffline, user.id])

  // Connect Online Room via Full-Duplex HTTP/2 SSE + FastAPI Bridge (/api/arena/arena-3d/live)
  useEffect(() => {
    arenaSoundManager.init()

    if (isOffline) {
      initOfflineRoom()
      return () => {
        pythonAttemptRef.current += 1
        pythonActiveRef.current = false
        pythonWsRef.current?.close()
        pythonWsRef.current = null
        arenaSoundManager.stopMusic()
      }
    }

    let cancelled = false
    let joinedPlayerId: string | null = null
    let joinedRoomId: string | null = null

    const connectRoom = async () => {
      try {
        setErrorMsg(null)
        const isCreate = launchMode === "create_private" || launchMode === "create_public"
        const res = await fetch("/api/arena/arena-3d/live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isCreate
              ? {
                  action: "create",
                  isPrivate: launchMode === "create_private",
                  userId: user.id,
                  name: user.name,
                  avatar: user.avatar,
                  characterId,
                  rules: roomRules,
                }
              : {
                  action: "join",
                  mode: launchMode,
                  roomId,
                  roomCode,
                  userId: user.id,
                  name: user.name,
                  avatar: user.avatar,
                  characterId,
                  rules: roomRules,
                  spectate: launchMode === "spectate",
                }
          ),
        })

        const data = await res.json().catch(() => null)
        if (cancelled) return

        if (!res.ok || !data?.success || !data?.room) {
          setErrorMsg(data?.error || "Unable to open 3D Arena room.")
          return
        }

        joinedPlayerId = data.playerId || null
        joinedRoomId = data.room.roomId
        localPlayerIdRef.current = joinedPlayerId
        setLocalPlayerId(joinedPlayerId)
        setIsSpectator(Boolean(data.isSpectator))
        roomRef.current = data.room
        setRoom(data.room)

        const me = data.room.players.find((p: FighterState) => p.playerId === joinedPlayerId)
        if (me) {
          localPhysRef.current.x = me.x
          localPhysRef.current.y = me.y
          localPhysRef.current.z = me.z
          localPhysRef.current.rotY = me.rotY
        }

        const applyRoomSnapshot = (snap: Arena3DRoomSnapshot) => {
          const prevStatus = roomRef.current?.status
          roomRef.current = snap
          setRoom(snap)
          const myFighter = snap.players.find((p) => p.playerId === localPlayerIdRef.current)
          if (myFighter && snap.status === "active") {
            if (prevStatus !== "active") {
              localPhysRef.current.x = myFighter.x
              localPhysRef.current.y = myFighter.y
              localPhysRef.current.z = myFighter.z
              localPhysRef.current.rotY = myFighter.rotY
              arenaSoundManager.startMusic()
            } else {
              const drift = Math.hypot(myFighter.x - localPhysRef.current.x, myFighter.z - localPhysRef.current.z)
              if (drift > 2.4) {
                localPhysRef.current.x = myFighter.x
                localPhysRef.current.z = myFighter.z
              }
            }
          }
        }

        const seenEventKeys = new Set<string>()
        const handleRoomEvent = (eventType: string, payload: any, eventId?: string) => {
          const key = eventId || `${eventType}_${payload?.id || payload?.timestamp || payload?.seconds || ""}_${payload?.attackerId || ""}`
          if (eventId && seenEventKeys.has(eventId)) return
          if (eventId) seenEventKeys.add(eventId)
          else if (eventType !== "countdown" && seenEventKeys.has(key)) return
          else seenEventKeys.add(key)

          if (eventType === "countdown") {
            arenaSoundManager.play("countdown")
            setRoom((prev) => (prev ? { ...prev, status: "countdown", countdownSeconds: payload.seconds } : prev))
          } else if (eventType === "match_start") {
            applyRoomSnapshot(payload as Arena3DRoomSnapshot)
            arenaSoundManager.play("round_start")
            arenaSoundManager.startMusic()
          } else if (eventType === "attack_fx") {
            const attacker = roomRef.current?.players.find((p) => p.playerId === payload.attackerId)
            sceneCtrlRef.current?.spawnAttackFx(payload.x, payload.y, payload.z, payload.rotY, payload.type, attacker?.characterId)
            if (payload.attackerId !== localPlayerIdRef.current) {
              arenaSoundManager.play(payload.type, {
                characterId: attacker?.characterId,
                pan: computeStereoPan(payload.x, payload.z),
              })
            }
          } else if (eventType === "hit") {
            const target = roomRef.current?.players.find((p) => p.playerId === payload.targetId)
            sceneCtrlRef.current?.spawnHitSparks(payload.x, payload.y, payload.z, payload.blocked)
            sceneCtrlRef.current?.triggerHitFlash(payload.targetId)
            pushFloatingPopup(payload.x, payload.y, payload.z, payload.damage, payload.blocked, payload.attackType === "special")
            arenaSoundManager.play(payload.blocked ? "block" : "hit", {
              characterId: target?.characterId,
              pan: computeStereoPan(payload.x, payload.z),
            })
            if (payload.attackerId === localPlayerIdRef.current && !payload.blocked) {
              registerLocalHitCombo()
            }
            setDamageEvents((prev) => [...prev.slice(-5), payload as DamageEvent])
          } else if (eventType === "elimination") {
            arenaSoundManager.play("elimination")
            setKillFeed((prev) => [
              ...prev.slice(-4),
              { id: `kf_${payload.timestamp}_${Math.random()}`, text: `${payload.attackerName} eliminated ${payload.targetName}`, timestamp: payload.timestamp },
            ])
          } else if (eventType === "match_end") {
            arenaSoundManager.stopMusic()
            arenaSoundManager.play("victory")
            setMatchResult(payload as MatchResultSummary)
          }
        }

        // Open Full-Duplex SSE Multicast Stream for real-time room & combat events
        eventSourceRef.current?.close()
        const es = new EventSource(
          `/api/arena/arena-3d/live?action=stream&roomId=${encodeURIComponent(data.room.roomId)}&playerId=${encodeURIComponent(joinedPlayerId || "spectator")}`
        )
        eventSourceRef.current = es

        es.addEventListener("room_state", (e: MessageEvent) => {
          try {
            applyRoomSnapshot(JSON.parse(e.data))
          } catch {}
        })

        es.addEventListener("countdown", (e: MessageEvent) => {
          try { handleRoomEvent("countdown", JSON.parse(e.data)) } catch {}
        })

        es.addEventListener("match_start", (e: MessageEvent) => {
          try { handleRoomEvent("match_start", JSON.parse(e.data)) } catch {}
        })

        es.addEventListener("attack_fx", (e: MessageEvent) => {
          try { handleRoomEvent("attack_fx", JSON.parse(e.data)) } catch {}
        })

        es.addEventListener("hit", (e: MessageEvent) => {
          try {
            const ev = JSON.parse(e.data)
            handleRoomEvent("hit", ev, ev?.id)
          } catch {}
        })

        es.addEventListener("elimination", (e: MessageEvent) => {
          try { handleRoomEvent("elimination", JSON.parse(e.data)) } catch {}
        })

        es.addEventListener("match_end", (e: MessageEvent) => {
          try { handleRoomEvent("match_end", JSON.parse(e.data)) } catch {}
        })

        // Resilient adaptive polling fallback (keeps serverless multi-instance rooms synced even if SSE drops)
        let lastEventTs = Date.now()
        let pollInFlight = false
        let pollTimer: ReturnType<typeof setTimeout> | null = null

        const schedulePoll = () => {
          if (cancelled) return
          const st = roomRef.current?.status
          if (st === "finished") return
          const delay = st === "active" || st === "countdown" ? 260 : 900
          pollTimer = setTimeout(async () => {
            if (cancelled) return
            if (!pollInFlight) {
              pollInFlight = true
              try {
                const pollRes = await fetch(
                  `/api/arena/arena-3d/live?action=poll&roomId=${encodeURIComponent(data.room.roomId)}&sinceTs=${lastEventTs}`
                )
                const pollData = await pollRes.json().catch(() => null)
                if (!cancelled && pollData?.success && pollData.room) {
                  applyRoomSnapshot(pollData.room)
                  if (Array.isArray(pollData.events)) {
                    for (const ev of pollData.events) {
                      if (ev?.ts && ev.ts > lastEventTs) lastEventTs = ev.ts
                      handleRoomEvent(ev.type, ev.data, ev.id)
                    }
                  }
                }
              } catch {} finally {
                pollInFlight = false
              }
            }
            schedulePoll()
          }, delay)
        }
        schedulePoll()

        const origCleanupEs = () => {
          if (pollTimer) clearTimeout(pollTimer)
        }
        es.addEventListener("error", () => {
          // Polling continues automatically
        })
        ;(es as any).__stopPoll = origCleanupEs
      } catch {
        if (!cancelled) {
          setErrorMsg("Failed to initialize 3D Arena room.")
        }
      }
    }

    connectRoom()

    return () => {
      cancelled = true
      arenaSoundManager.stopMusic()
      ;(eventSourceRef.current as any)?.__stopPoll?.()
      eventSourceRef.current?.close()
      eventSourceRef.current = null
      if (joinedRoomId && joinedPlayerId) {
        fetch("/api/arena/arena-3d/live", {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "leave", roomId: joinedRoomId, playerId: joinedPlayerId }),
        }).catch(() => {})
      }
    }
  }, [characterId, initOfflineRoom, isOffline, launchMode, roomCode, roomId, roomRules, user.avatar, user.id, user.name])

  // Three.js Scene setup with WebGL exception guard + click-vs-drag camera orbit
  useEffect(() => {
    const host = canvasHostRef.current
    if (!host) return
    let ctrl: Arena3DSceneController | null = null
    try {
      ctrl = new Arena3DSceneController(host)
      sceneCtrlRef.current = ctrl
    } catch (err) {
      console.error("[Arena3D] WebGL initialization failed:", err)
      setErrorMsg("3D graphics could not initialize on this browser/GPU. Try enabling hardware acceleration or another browser.")
      return
    }

    const dom = ctrl.getDomElement()
    let dragging = false
    let downX = 0
    let downY = 0
    let lastX = 0
    let lastY = 0
    let movedPx = 0

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 2) return
      dragging = true
      downX = e.clientX
      downY = e.clientY
      lastX = e.clientX
      lastY = e.clientY
      movedPx = 0
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging || !ctrl) return
      const dx = e.clientX - lastX
      const dy = e.clientY - lastY
      movedPx = Math.max(movedPx, Math.hypot(e.clientX - downX, e.clientY - downY))
      lastX = e.clientX
      lastY = e.clientY
      ctrl.adjustCameraOrbit(-dx * 0.006, dy * 0.004)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (dragging && e.button === 0 && movedPx < 6 && !isPausedRef.current && roomRef.current?.status === "active") {
        if (e.target === dom && e.pointerType === "mouse") {
          triggerAttackRef.current("punch")
        }
      }
      dragging = false
    }
    const onContextMenu = (e: MouseEvent) => e.preventDefault()
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      ctrl?.adjustCameraZoom(e.deltaY * 0.008)
    }

    dom.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    dom.addEventListener("contextmenu", onContextMenu)
    dom.addEventListener("wheel", onWheel, { passive: false })

    return () => {
      dom.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      dom.removeEventListener("contextmenu", onContextMenu)
      dom.removeEventListener("wheel", onWheel)
      ctrl?.dispose()
      sceneCtrlRef.current = null
    }
  }, [])

  const postRoomAction = useCallback(async (action: string, extra: Record<string, any> = {}) => {
    const rId = roomRef.current?.roomId
    const pId = localPlayerIdRef.current
    if (!rId) return null
    try {
      const res = await fetch("/api/arena/arena-3d/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, roomId: rId, playerId: pId, ...extra }),
      })
      const data = await res.json().catch(() => null)
      if (data?.room) {
        roomRef.current = data.room
        setRoom(data.room)
      }
      if (!res.ok && action !== "move" && data?.error) {
        setLobbyNotice(data.error)
        setTimeout(() => setLobbyNotice(null), 4000)
      } else if (res.ok && action !== "move") {
        setLobbyNotice(null)
      }
      return data
    } catch {
      return null
    }
  }, [])

  const finishOfflineMatch = useCallback(
    (currentRoom: Arena3DRoomSnapshot) => {
      if (currentRoom.status === "finished") return
      const teamMode = currentRoom.rules?.teamMode || "ffa"
      const outcome = resolveWinnerByRules(currentRoom.players, teamMode)
      currentRoom.status = "finished"
      currentRoom.winnerId = outcome.winnerId
      currentRoom.winnerName = outcome.winnerName
      currentRoom.winnerTeam = (outcome.winnerTeam as any) || null
      currentRoom.isDraw = outcome.isDraw
      currentRoom.winReason = outcome.reason

      const durationSeconds = offlineStartTimeRef.current
        ? Math.max(1, Math.round((Date.now() - offlineStartTimeRef.current) / 1000))
        : 1

      const sorted = [...currentRoom.players].sort((a, b) => {
        if (teamMode === "team" && outcome.winnerTeam) {
          const aw = a.team === outcome.winnerTeam
          const bw = b.team === outcome.winnerTeam
          if (aw !== bw) return aw ? -1 : 1
        }
        if (a.playerId === outcome.winnerId) return -1
        if (b.playerId === outcome.winnerId) return 1
        if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1
        if (b.hp !== a.hp) return b.hp - a.hp
        return b.kills - a.kills
      })

      const summary: MatchResultSummary = {
        roomId: currentRoom.roomId,
        mode: "offline",
        teamMode,
        winnerId: outcome.winnerId,
        winnerName: outcome.winnerName,
        winnerTeam: (outcome.winnerTeam as any) || null,
        isDraw: outcome.isDraw,
        reason: outcome.reason,
        durationSeconds,
        rankings: sorted.map((p, idx) => {
          const isWinner = !outcome.isDraw && (teamMode === "team" ? p.team === outcome.winnerTeam : p.playerId === outcome.winnerId)
          return {
            playerId: p.playerId,
            userId: p.userId,
            name: p.name,
            characterId: p.characterId,
            team: p.team || "solo",
            isBot: p.isBot,
            placement: idx + 1,
            score: Math.round(p.kills * 120 + p.damageDealt * 1.5 + p.hp * 2 + (isWinner ? 200 : 0)),
            kills: p.kills,
            damageDealt: Math.round(p.damageDealt),
            hpRemaining: p.hp,
            eliminated: p.eliminated,
            xpGained: isWinner ? 110 + p.kills * 30 : 40 + p.kills * 20,
            coinsGained: isWinner ? 50 + p.kills * 15 : 15 + p.kills * 5,
          }
        }),
      }

      arenaSoundManager.stopMusic()
      arenaSoundManager.play("victory")
      setRoom({ ...currentRoom })
      setMatchResult(summary)
      persistOfflineMatchSummary(summary)
    },
    [persistOfflineMatchSummary]
  )

  const applyOfflineAttack = useCallback((currentRoom: Arena3DRoomSnapshot, attacker: FighterState, type: AttackType) => {
    const spec = ARENA_3D_RULES.ATTACKS[type]
    const now = Date.now()
    for (const target of currentRoom.players) {
      if (target.playerId === attacker.playerId) continue
      if (currentRoom.rules?.teamMode === "team" && !currentRoom.rules?.friendlyFire && target.team === attacker.team) continue
      if (!isTargetInAttackRange(attacker, target, type)) continue

      const blocked = Boolean(target.isBlocking)
      const dmg = computeDamage(spec.damage, blocked)
      target.hp = clampHp(target.hp - dmg, target.maxHp)
      attacker.damageDealt += dmg
      if (spec.energyGainOnHit > 0) {
        attacker.energy = clampEnergy(attacker.energy + spec.energyGainOnHit)
      }

      sceneCtrlRef.current?.spawnHitSparks(target.x, target.y + 1.2, target.z, blocked)
      sceneCtrlRef.current?.triggerHitFlash(target.playerId)
      pushFloatingPopup(target.x, target.y + 1.2, target.z, dmg, blocked, type === "special")
      arenaSoundManager.play(blocked ? "block" : "hit", {
        characterId: target.characterId,
        pan: computeStereoPan(target.x, target.z),
      })
      if (attacker.playerId === localPlayerIdRef.current && !blocked) {
        registerLocalHitCombo()
      }

      const eliminatedNow = target.hp <= 0
      setDamageEvents((prev) => [
        ...prev.slice(-5),
        {
          id: `hit_${now}_${Math.random()}`,
          attackerId: attacker.playerId,
          attackerName: attacker.name,
          targetId: target.playerId,
          targetName: target.name,
          attackType: type,
          damage: dmg,
          blocked,
          x: target.x,
          y: target.y + 1.2,
          z: target.z,
          eliminated: eliminatedNow,
          timestamp: now,
        },
      ])

      if (eliminatedNow) {
        target.hp = 0
        target.eliminated = true
        target.status = "eliminated"
        target.isBlocking = false
        target.action = "defeat"
        target.actionUntil = now + 60000
        target.eliminatedAt = now
        attacker.kills += 1
        arenaSoundManager.play("elimination")
        setKillFeed((prev) => [
          ...prev.slice(-4),
          { id: `kf_${now}_${Math.random()}`, text: `${attacker.name} eliminated ${target.name}`, timestamp: now },
        ])
      } else {
        target.action = blocked ? "block" : "hit"
        target.actionUntil = now + 220
      }
    }

    if (currentRoom.rules?.teamMode === "team") {
      const aliveAlpha = currentRoom.players.filter((p) => !p.eliminated && p.hp > 0 && p.team === "alpha").length
      const aliveBeta = currentRoom.players.filter((p) => !p.eliminated && p.hp > 0 && p.team === "beta").length
      if (aliveAlpha === 0 || aliveBeta === 0) finishOfflineMatch(currentRoom)
    } else {
      const alive = currentRoom.players.filter((p) => !p.eliminated && p.hp > 0)
      if (alive.length <= 1) finishOfflineMatch(currentRoom)
    }
  }, [computeStereoPan, finishOfflineMatch, pushFloatingPopup, registerLocalHitCombo])

  const triggerAttack = useCallback(
    (type: AttackType) => {
      const currentRoom = roomRef.current
      const myId = localPlayerIdRef.current
      if (!currentRoom || currentRoom.status !== "active" || !myId || isPausedRef.current) return
      const me = currentRoom.players.find((p) => p.playerId === myId)
      if (!me || me.eliminated || me.hp <= 0) return

      const spec = ARENA_3D_RULES.ATTACKS[type]
      const energyCost = type === "special" ? (currentRoom.rules?.specialEnergyCost ?? spec.energyCost) : spec.energyCost
      const now = Date.now()
      if (now - localPhysRef.current.lastAttackAt[type] < spec.cooldownMs) return
      if (me.energy < energyCost) return

      localPhysRef.current.lastAttackAt[type] = now
      localPhysRef.current.attackSeq += 1
      localPhysRef.current.isBlocking = false

      // Auto-face nearest enemy within attack assist range if enabled
      if (autoAimRef.current && type !== "special") {
        let bestTarget: FighterState | null = null
        let bestDist = 4.6
        for (const opp of currentRoom.players) {
          if (opp.playerId === myId || opp.eliminated || opp.hp <= 0) continue
          if (currentRoom.rules?.teamMode === "team" && !currentRoom.rules?.friendlyFire && opp.team === me.team) continue
          const d = Math.hypot(opp.x - localPhysRef.current.x, opp.z - localPhysRef.current.z)
          if (d < bestDist) {
            bestDist = d
            bestTarget = opp
          }
        }
        if (bestTarget) {
          localPhysRef.current.rotY = Math.atan2(
            bestTarget.x - localPhysRef.current.x,
            bestTarget.z - localPhysRef.current.z
          )
          me.rotY = localPhysRef.current.rotY
        }
      }

      me.action = type
      me.actionUntil = now + spec.animMs
      arenaSoundManager.play(type, { characterId: me.characterId })

      if (isOffline && pythonActiveRef.current && pythonWsRef.current?.readyState === WebSocket.OPEN) {
        sceneCtrlRef.current?.spawnAttackFx(
          localPhysRef.current.x,
          localPhysRef.current.y,
          localPhysRef.current.z,
          localPhysRef.current.rotY,
          type,
          me.characterId
        )
        pythonWsRef.current.send(
          JSON.stringify({
            type: "action",
            action: type,
            rotY: localPhysRef.current.rotY,
            seq: localPhysRef.current.attackSeq,
          })
        )
      } else if (isOffline) {
        me.energy = clampEnergy(me.energy - energyCost)
        sceneCtrlRef.current?.spawnAttackFx(
          localPhysRef.current.x,
          localPhysRef.current.y,
          localPhysRef.current.z,
          localPhysRef.current.rotY,
          type,
          me.characterId
        )
        applyOfflineAttack(currentRoom, me, type)
      } else {
        postRoomAction("attack", { type, seq: localPhysRef.current.attackSeq })
      }
    },
    [applyOfflineAttack, isOffline, postRoomAction]
  )

  useEffect(() => {
    triggerAttackRef.current = triggerAttack
  }, [triggerAttack])

  const triggerJump = useCallback(() => {
    const currentRoom = roomRef.current
    const myId = localPlayerIdRef.current
    if (!currentRoom || currentRoom.status !== "active" || !myId || isPausedRef.current) return
    const me = currentRoom.players.find((p) => p.playerId === myId)
    if (!me || me.eliminated || me.hp <= 0) return
    if (localPhysRef.current.y <= 0.05) {
      localPhysRef.current.vy = ARENA_3D_RULES.JUMP_VELOCITY
      arenaSoundManager.play("jump", { characterId: me.characterId })
      if (isOffline && pythonActiveRef.current && pythonWsRef.current?.readyState === WebSocket.OPEN) {
        pythonWsRef.current.send(JSON.stringify({ type: "action", action: "jump" }))
      }
    }
  }, [isOffline])

  const triggerDodge = useCallback(() => {
    const currentRoom = roomRef.current
    const myId = localPlayerIdRef.current
    if (!currentRoom || currentRoom.status !== "active" || !myId || isPausedRef.current) return
    const me = currentRoom.players.find((p) => p.playerId === myId)
    if (!me || me.eliminated || me.hp <= 0) return
    const now = Date.now()
    if (now - localPhysRef.current.lastDodgeAt < ARENA_3D_RULES.DODGE_COOLDOWN_MS) return

    localPhysRef.current.lastDodgeAt = now
    localPhysRef.current.dodgeUntil = now + ARENA_3D_RULES.DODGE_DURATION_MS
    localPhysRef.current.dodgeDirX = Math.sin(localPhysRef.current.rotY)
    localPhysRef.current.dodgeDirZ = Math.cos(localPhysRef.current.rotY)
    me.action = "dodge"
    me.actionUntil = now + ARENA_3D_RULES.DODGE_DURATION_MS
    arenaSoundManager.play("dodge", { characterId: me.characterId })
    if (isOffline && pythonActiveRef.current && pythonWsRef.current?.readyState === WebSocket.OPEN) {
      pythonWsRef.current.send(JSON.stringify({ type: "action", action: "dodge", rotY: localPhysRef.current.rotY }))
    } else if (!isOffline) {
      postRoomAction("dodge")
    }
  }, [isOffline, postRoomAction])

  // Flexible Keyboard & Mouse inputs (with blur/visibility stuck-key cleanup)
  useEffect(() => {
    const clearInputs = () => {
      keysDownRef.current.clear()
      touchMoveRef.current = { dx: 0, dz: 0, sprinting: false }
      localPhysRef.current.isBlocking = false
    }

    const onKeyDown = (e: KeyboardEvent) => {
      try {
        if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)) return
        arenaSoundManager.unlockAudio()
        if (e.code === keyBindings.pause) {
          if (!e.repeat) setIsPaused((p) => !p)
          return
        }
        if (e.code === "KeyR" && !e.repeat) {
          sceneCtrlRef.current?.resetCamera()
          return
        }
        keysDownRef.current.add(e.code)
        if (e.repeat) return

        if (e.code === keyBindings.block) {
          const me = roomRef.current?.players.find((p) => p.playerId === localPlayerIdRef.current)
          arenaSoundManager.play("block", { characterId: me?.characterId })
        } else if (e.code === keyBindings.jump) {
          e.preventDefault()
          triggerJump()
        } else if (e.code === keyBindings.special) triggerAttack("special")
        else if (e.code === keyBindings.punchKey) triggerAttack("punch")
        else if (e.code === keyBindings.kickKey) triggerAttack("kick")
        else if (e.code === keyBindings.dodge) triggerDodge()
      } catch {}
    }
    const onKeyUp = (e: KeyboardEvent) => keysDownRef.current.delete(e.code)

    const host = canvasHostRef.current
    const onMouseDown = (e: MouseEvent) => {
      try {
        arenaSoundManager.unlockAudio()
        if (isPausedRef.current) return
        if (e.target !== sceneCtrlRef.current?.getDomElement()) return
        if (roomRef.current?.status !== "active") return
        // Right-click triggers kick immediately; left-click punch fires on pointerup (<6px drag) so camera orbit works cleanly
        if (e.button === 2) triggerAttack("kick")
      } catch {}
    }

    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", clearInputs)
    document.addEventListener("visibilitychange", clearInputs)
    host?.addEventListener("mousedown", onMouseDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", clearInputs)
      document.removeEventListener("visibilitychange", clearInputs)
      host?.removeEventListener("mousedown", onMouseDown)
    }
  }, [keyBindings, triggerAttack, triggerDodge, triggerJump])

  // 60fps Game Loop (exception-guarded so frame glitches never collapse UI)
  useEffect(() => {
    let raf = 0
    let lastTime = performance.now()
    let lastNetEmit = 0
    let lastPyEmit = 0
    let lastHudSync = 0
    let lastSecTick = Date.now()
    let fpsFrames = 0
    let fpsLastAt = performance.now()
    let currentFps = 60

    const loop = (nowPerf: number) => {
      raf = requestAnimationFrame(loop)
      try {
        const dt = Math.min(0.05, Math.max(0.001, (nowPerf - lastTime) / 1000))
        lastTime = nowPerf
        fpsFrames += 1
        if (nowPerf - fpsLastAt >= 1000) {
          currentFps = Math.round((fpsFrames * 1000) / Math.max(1, nowPerf - fpsLastAt))
          fpsFrames = 0
          fpsLastAt = nowPerf
          setEngineStatus((prev) => (prev.fps === currentFps ? prev : { ...prev, fps: currentFps }))
        }

        const currentRoom = roomRef.current
        const ctrl = sceneCtrlRef.current
        if (!currentRoom || !ctrl) return

        const nowMs = Date.now()
        const pyControlled = isOffline && pythonActiveRef.current

      if (isOffline && !pyControlled && !isPausedRef.current) {
        if (currentRoom.status === "countdown") {
          if (nowMs - lastSecTick >= 1000) {
            lastSecTick = nowMs
            currentRoom.countdownSeconds -= 1
            if (currentRoom.countdownSeconds <= 0) {
              currentRoom.status = "active"
              offlineStartTimeRef.current = nowMs
              arenaSoundManager.play("round_start")
              arenaSoundManager.startMusic()
            } else {
              arenaSoundManager.play("countdown")
            }
            setRoom({ ...currentRoom })
          }
        } else if (currentRoom.status === "active") {
          if (nowMs - lastSecTick >= 1000) {
            lastSecTick = nowMs
            currentRoom.matchTimerSeconds = Math.max(0, currentRoom.matchTimerSeconds - 1)
            if (currentRoom.matchTimerSeconds <= 0) finishOfflineMatch(currentRoom)
            else setRoom({ ...currentRoom })
          }
        }
      }

      const myId = localPlayerIdRef.current
      const me = myId ? currentRoom.players.find((p) => p.playerId === myId) : undefined
      let lockedTarget: FighterState | null = null
      let lockedDist = Infinity

      if (me && !me.eliminated && currentRoom.status === "active" && !isPausedRef.current) {
        const phys = localPhysRef.current
        const keys = keysDownRef.current

        let inputX = 0
        let inputZ = 0
        if (keys.has(keyBindings.forward) || keys.has("ArrowUp")) inputZ += 1
        if (keys.has(keyBindings.backward) || keys.has("ArrowDown")) inputZ -= 1
        if (keys.has(keyBindings.left) || keys.has("ArrowLeft")) inputX -= 1
        if (keys.has(keyBindings.right) || keys.has("ArrowRight")) inputX += 1

        if (touchMoveRef.current.dx !== 0 || touchMoveRef.current.dz !== 0) {
          inputX = touchMoveRef.current.dx
          inputZ = touchMoveRef.current.dz
        }

        const isBlocking = keys.has(keyBindings.block) || phys.isBlocking
        const isSprinting = (keys.has(keyBindings.run) || touchMoveRef.current.sprinting) && !isBlocking

        if (nowMs < phys.dodgeUntil) {
          phys.vx = phys.dodgeDirX * ARENA_3D_RULES.DODGE_SPEED
          phys.vz = phys.dodgeDirZ * ARENA_3D_RULES.DODGE_SPEED
        } else {
          const len = Math.hypot(inputX, inputZ)
          if (len > 0.05) {
            const nx = inputX / len
            const nz = inputZ / len
            const yaw = ctrl.getCameraYaw()
            const worldX = nz * Math.sin(yaw) - nx * Math.cos(yaw)
            const worldZ = nz * Math.cos(yaw) + nx * Math.sin(yaw)
            const speed = isBlocking
              ? ARENA_3D_RULES.BLOCK_SPEED
              : isSprinting
              ? ARENA_3D_RULES.RUN_SPEED
              : ARENA_3D_RULES.WALK_SPEED
            phys.vx = worldX * speed
            phys.vz = worldZ * speed
            phys.rotY = Math.atan2(worldX, worldZ)
          } else {
            phys.vx *= Math.pow(0.001, dt)
            phys.vz *= Math.pow(0.001, dt)
          }
        }

        const nextPos = resolveArenaCollisions(phys.x + phys.vx * dt, phys.z + phys.vz * dt)
        phys.x = nextPos.x
        phys.z = nextPos.z

        phys.vy -= ARENA_3D_RULES.GRAVITY * dt
        phys.y += phys.vy * dt
        if (phys.y <= 0) {
          phys.y = 0
          phys.vy = 0
        }

        me.x = phys.x
        me.y = phys.y
        me.z = phys.z
        me.vx = phys.vx
        me.vy = phys.vy
        me.vz = phys.vz
        me.rotY = phys.rotY
        me.isBlocking = isBlocking && nowMs > me.actionUntil
        me.isSprinting = isSprinting
        if (nowMs > me.actionUntil) {
          if (me.isBlocking) me.action = "block"
          else if (me.y > 0.12) me.action = "jump"
          else if (Math.hypot(phys.vx, phys.vz) > 0.45) {
            me.action = isSprinting ? "run" : "walk"
            arenaSoundManager.playStep(isSprinting, me.characterId)
          } else me.action = "idle"
        }

        // Stream player input vector to Python 30Hz engine over WebSocket
        if (pyControlled && pythonWsRef.current?.readyState === WebSocket.OPEN && nowPerf - lastPyEmit > 32) {
          lastPyEmit = nowPerf
          inputSeqRef.current += 1
          pythonWsRef.current.send(
            JSON.stringify({
              type: "input",
              ix: inputX,
              iz: inputZ,
              yaw: ctrl.getCameraYaw(),
              sprint: isSprinting,
              block: isBlocking,
              seq: inputSeqRef.current,
            })
          )
        } else if (isOffline && !pyControlled) {
          me.energy = clampEnergy(me.energy + ARENA_3D_RULES.ENERGY_REGEN_PER_SEC * dt)
        } else if (!isOffline && nowPerf - lastNetEmit > 85) {
          lastNetEmit = nowPerf
          postRoomAction("move", {
            x: phys.x,
            y: phys.y,
            z: phys.z,
            rotY: phys.rotY,
            isBlocking: me.isBlocking,
            isSprinting: me.isSprinting,
            action: me.action,
          })
        }

        // Closest opponent for Target Lock indicator
        for (const opp of currentRoom.players) {
          if (opp.playerId === myId || opp.eliminated || opp.hp <= 0) continue
          if (currentRoom.rules?.teamMode === "team" && !currentRoom.rules?.friendlyFire && opp.team === me.team) continue
          const d = Math.hypot(opp.x - phys.x, opp.z - phys.z)
          if (d < lockedDist) {
            lockedDist = d
            lockedTarget = opp
          }
        }
      }

      if (isOffline && !pyControlled && currentRoom.status === "active" && !isPausedRef.current) {
        const aliveFighters = currentRoom.players.filter((p) => !p.eliminated && p.hp > 0)
        for (const bot of currentRoom.players) {
          if (!bot.isBot || bot.eliminated || bot.hp <= 0) continue
          const meta = offlineBotsMetaRef.current[bot.playerId]
          if (!meta) continue

          bot.energy = clampEnergy(bot.energy + ARENA_3D_RULES.ENERGY_REGEN_PER_SEC * dt)
          const targets = aliveFighters.filter(
            (t) => t.playerId !== bot.playerId && (currentRoom.rules?.teamMode !== "team" || t.team !== bot.team)
          )
          if (targets.length === 0) continue

          let nearest = targets[0]
          let minD = Math.hypot(nearest.x - bot.x, nearest.z - bot.z)
          for (const t of targets.slice(1)) {
            const d = Math.hypot(t.x - bot.x, t.z - bot.z)
            if (d < minD) {
              minD = d
              nearest = t
            }
          }

          const dx = nearest.x - bot.x
          const dz = nearest.z - bot.z
          bot.rotY = Math.atan2(dx, dz)

          if (nowMs > meta.nextDecisionAt) {
            meta.nextDecisionAt = nowMs + 500 + Math.random() * 500
            if (Math.random() < 0.25) meta.strafeDir *= -1
            bot.isBlocking = minD < 3.2 && nearest.action !== "idle" && Math.random() < 0.35
          }

          if (minD > 2.3) {
            const spd = minD > 6 ? ARENA_3D_RULES.RUN_SPEED * 0.85 : ARENA_3D_RULES.WALK_SPEED
            const pos = resolveArenaCollisions(
              bot.x + (dx / Math.max(0.01, minD)) * spd * dt,
              bot.z + (dz / Math.max(0.01, minD)) * spd * dt
            )
            bot.x = pos.x
            bot.z = pos.z
            if (nowMs > bot.actionUntil) bot.action = spd > 7 ? "run" : "walk"
          } else {
            const sx = (-dz / Math.max(0.01, minD)) * meta.strafeDir * 3.0
            const sz = (dx / Math.max(0.01, minD)) * meta.strafeDir * 3.0
            const pos = resolveArenaCollisions(bot.x + sx * dt, bot.z + sz * dt)
            bot.x = pos.x
            bot.z = pos.z

            if (!bot.isBlocking) {
              const spCost = currentRoom.rules?.specialEnergyCost ?? 40
              if (bot.energy >= spCost && nowMs - meta.lastAttackAt.special >= 2800 && Math.random() < 0.3) {
                meta.lastAttackAt.special = nowMs
                bot.energy = clampEnergy(bot.energy - spCost)
                bot.action = "special"
                bot.actionUntil = nowMs + 520
                ctrl.spawnAttackFx(bot.x, bot.y, bot.z, bot.rotY, "special", bot.characterId)
                arenaSoundManager.play("special", { characterId: bot.characterId, pan: computeStereoPan(bot.x, bot.z) })
                applyOfflineAttack(currentRoom, bot, "special")
              } else if (nowMs - meta.lastAttackAt.kick >= 950 && Math.random() < 0.45) {
                meta.lastAttackAt.kick = nowMs
                bot.action = "kick"
                bot.actionUntil = nowMs + 360
                ctrl.spawnAttackFx(bot.x, bot.y, bot.z, bot.rotY, "kick", bot.characterId)
                arenaSoundManager.play("kick", { characterId: bot.characterId, pan: computeStereoPan(bot.x, bot.z) })
                applyOfflineAttack(currentRoom, bot, "kick")
              } else if (nowMs - meta.lastAttackAt.punch >= 550) {
                meta.lastAttackAt.punch = nowMs
                bot.action = "punch"
                bot.actionUntil = nowMs + 260
                ctrl.spawnAttackFx(bot.x, bot.y, bot.z, bot.rotY, "punch", bot.characterId)
                arenaSoundManager.play("punch", { characterId: bot.characterId, pan: computeStereoPan(bot.x, bot.z) })
                applyOfflineAttack(currentRoom, bot, "punch")
              }
            } else if (nowMs > bot.actionUntil) {
              bot.action = "block"
            }
          }
        }
      }

      ctrl.syncAndRender(currentRoom.players, myId, dt, lockedTarget?.playerId || null)

      // Throttle React HUD sync (~12Hz) so Three.js loop stays locked at 60+ fps
      if (nowPerf - lastHudSync > 80) {
        lastHudSync = nowPerf
        if (pyControlled) {
          setRoom({ ...currentRoom })
        }
        if (lockedTarget) {
          setTargetInfo({
            name: lockedTarget.name,
            dist: lockedDist,
            inRange: lockedDist <= ARENA_3D_RULES.ATTACKS.kick.range,
          })
        } else {
          setTargetInfo(null)
        }
        if (comboRef.current.count > 0 && nowMs - comboRef.current.lastHitAt > 2400) {
          comboRef.current.count = 0
          setComboCount(0)
        }
        const phys = localPhysRef.current
        setCooldowns({
          punch: Math.max(0, 1 - (nowMs - phys.lastAttackAt.punch) / ARENA_3D_RULES.ATTACKS.punch.cooldownMs),
          kick: Math.max(0, 1 - (nowMs - phys.lastAttackAt.kick) / ARENA_3D_RULES.ATTACKS.kick.cooldownMs),
          special: Math.max(0, 1 - (nowMs - phys.lastAttackAt.special) / ARENA_3D_RULES.ATTACKS.special.cooldownMs),
          dodge: Math.max(0, 1 - (nowMs - phys.lastDodgeAt) / ARENA_3D_RULES.DODGE_COOLDOWN_MS),
        })
      }
      } catch {}
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [applyOfflineAttack, computeStereoPan, finishOfflineMatch, isOffline, keyBindings, postRoomAction])

  const sendInvite = async (opts: { recipientIds?: string[]; broadcastAll?: boolean }) => {
    const res = await postRoomAction("invite", {
      senderId: user.id,
      senderName: user.name,
      ...opts,
    })
    if (res?.success) {
      if (opts.recipientIds) {
        setInvitedIds((prev) => {
          const next = new Set(prev)
          opts.recipientIds?.forEach((id) => next.add(id))
          return next
        })
      }
      setInviteStatus(`Sent ${res.sentCount} invite notification(s)!`)
      setTimeout(() => setInviteStatus(null), 3000)
    }
  }

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && wrapperRef.current) await wrapperRef.current.requestFullscreen()
      else if (document.fullscreenElement) await document.exitFullscreen()
    } catch {}
  }

  const toggleRotateMode = async () => {
    const next = !isRotateMode
    setIsRotateMode(next)
    try {
      if (next) {
        if (!document.fullscreenElement && wrapperRef.current?.requestFullscreen) {
          await wrapperRef.current.requestFullscreen().catch(() => {})
        }
        await (screen.orientation as any)?.lock?.("landscape").catch(() => {})
      } else {
        try {
          ;(screen.orientation as any)?.unlock?.()
        } catch {}
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen().catch(() => {})
        }
      }
    } catch {}
    setTimeout(() => sceneCtrlRef.current?.forceResize(), 160)
  }

  const toggleMute = () => {
    const next = !isMuted
    setIsMuted(next)
    arenaSoundManager.updateSettings({ muted: next })
  }

  const me = room?.players.find((p) => p.playerId === localPlayerId) || room?.players.find((p) => p.userId === user.id)
  const isHost = Boolean(
    room &&
      ((localPlayerId && room.hostPlayerId === localPlayerId) ||
        (user.id && room.hostUserId && room.hostUserId === user.id))
  )
  const readyCount = room ? room.players.filter((p) => p.ready).length : 0
  const canStartWithHumans = Boolean(room && room.players.length >= 2)
  const canStartWithBot = Boolean(room && room.players.length < 2 && room.rules?.allowBots !== false)
  const inviteUrl =
    room?.inviteLink ||
    (typeof window !== "undefined" && room
      ? `${window.location.origin}/?step=arena&tab=arena-3d&roomCode=${room.roomCode}&roomId=${room.roomId}&isPublic=${!room.isPrivate}`
      : "")

  return (
    <div
      ref={wrapperRef}
      className={
        isRotateMode || isFullscreen
          ? "fixed inset-0 z-50 w-screen h-[100dvh] overflow-hidden bg-slate-950 shadow-2xl"
          : "relative w-full h-[calc(100dvh-96px)] min-h-[300px] sm:min-h-[460px] max-h-[820px] rounded-2xl overflow-hidden border-2 border-indigo-500/30 bg-slate-950 shadow-2xl"
      }
    >
      {/* Three.js Canvas Host */}
      <div ref={canvasHostRef} className="absolute inset-0" />

      {/* Error State */}
      {errorMsg && (
        <div className="absolute inset-0 z-40 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-zinc-950 border border-rose-500/40 rounded-3xl p-6 max-w-md w-full text-center space-y-4">
            <h3 className="text-lg font-black text-rose-400">Arena Room Notice</h3>
            <p className="text-xs text-white/75">{errorMsg}</p>
            <div className="flex flex-wrap gap-2 justify-center">
              <Button onClick={() => onExit(false)} variant="destructive" className="text-xs font-bold">
                Back to Menu
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Single Persistent Full-Duplex Voice Bar across Lobby -> Countdown -> Active Match */}
      {room && !isOffline && !errorMsg && room.status !== "finished" && (
        <div
          className={`absolute z-40 transition-all ${
            room.status === "waiting"
              ? "top-3 right-3 sm:top-4 sm:right-4"
              : isLandscapeCompact
              ? "top-10 right-2.5 sm:right-4"
              : "top-12 right-2.5 sm:right-4"
          }`}
        >
          <Arena3DVoiceBar
            roomId={room.roomId}
            team={me?.team || "solo"}
            teamMode={room.rules?.teamMode}
            user={user}
          />
        </div>
      )}

      {/* Waiting Lobby Overlay (Online Multiplayer with Host Rules, Starting Section, Team Switch & Student Invites) */}
      {room && room.status === "waiting" && !errorMsg && (
        <div className="absolute inset-0 z-30 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 pt-14 sm:pt-14 overflow-y-auto">
          <div className="bg-slate-950/95 border-2 border-indigo-500/40 rounded-3xl p-4 sm:p-6 max-w-3xl w-full space-y-4 shadow-2xl my-auto">
            {/* Header + Active Room ID / Code / Invite Link */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/40 text-[10px] font-black">
                    {room.isPrivate ? "PRIVATE ROOM" : "PUBLIC ROOM"}
                  </Badge>
                  <Badge className="bg-cyan-500/20 text-cyan-300 border-cyan-500/40 text-[10px] font-black uppercase">
                    {room.rules?.teamMode === "team" ? "TEAM ALPHA vs BETA" : "FREE-FOR-ALL"}
                  </Badge>
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px] font-black uppercase">
                    {room.rules?.difficulty} • {room.rules?.matchDurationSeconds}s
                  </Badge>
                  {isHost && (
                    <Badge className="bg-amber-500/20 text-amber-300 border-amber-400/40 text-[10px] font-black uppercase">
                      <Crown className="w-3 h-3 mr-1" /> HOST
                    </Badge>
                  )}
                </div>
                <h3 className="text-lg sm:text-xl font-black text-white">
                  Active Room Lobby ({room.players.length}/{room.maxPlayers} Fighters)
                </h3>
                <p className="text-[11px] text-white/55 font-mono">Room ID: {room.roomId}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(room.roomCode)
                    setCopiedCode(true)
                    setTimeout(() => setCopiedCode(false), 1800)
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/15 text-xs font-mono font-black text-cyan-300 flex items-center gap-1.5 hover:bg-white/10"
                >
                  {room.roomCode}
                  {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(inviteUrl)
                    setCopiedLink(true)
                    setTimeout(() => setCopiedLink(false), 1800)
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-xs font-bold text-cyan-200 flex items-center gap-1.5 hover:bg-cyan-500/25"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {copiedLink ? "Link Copied!" : "Copy Invite Link"}
                </button>
              </div>
            </div>

            {/* Starting Time & Match Status Section (Visible to Host & All Fighters) */}
            <div className="p-3 rounded-2xl bg-gradient-to-r from-cyan-950/40 via-indigo-950/40 to-slate-900/60 border border-cyan-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-1.5 font-black text-cyan-300">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  <span>Starting Countdown: {room.rules?.countdownSeconds ?? room.countdownSeconds ?? 10}s</span>
                </div>
                <span className="text-white/25 hidden sm:inline">|</span>
                <div className="font-bold text-white/80">
                  Match Duration: <span className="text-emerald-300">{room.rules?.matchDurationSeconds ?? room.matchTimerSeconds ?? 180}s</span>
                </div>
                <span className="text-white/25 hidden sm:inline">|</span>
                <div className="font-bold text-white/80">
                  Ready: <span className="text-amber-300">{readyCount}/{room.players.length}</span>
                </div>
              </div>
              <div className="text-[11px] text-white/65 font-medium">
                {room.players.length < 2
                  ? isHost
                    ? room.rules?.allowBots !== false
                      ? "Waiting for friends — or click Start with AI Fighter"
                      : "Waiting for at least 2 players to join"
                    : "Waiting for host or more fighters..."
                  : "Auto-starts when all fighters are Ready (or Host starts now)"}
              </div>
            </div>

            {lobbyNotice && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 font-semibold">
                {lobbyNotice}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Left: Players & Team Assignment */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-white/75">
                  <span>Fighters in Room</span>
                  {room.rules?.teamMode === "team" && !isSpectator && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => postRoomAction("switch_team", { team: "alpha" })}
                        className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                          me?.team === "alpha" ? "bg-blue-600 border-blue-400 text-white" : "bg-white/5 border-white/15 text-white/60"
                        }`}
                      >
                        Team Alpha
                      </button>
                      <button
                        type="button"
                        onClick={() => postRoomAction("switch_team", { team: "beta" })}
                        className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                          me?.team === "beta" ? "bg-rose-600 border-rose-400 text-white" : "bg-white/5 border-white/15 text-white/60"
                        }`}
                      >
                        Team Beta
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {room.players.map((p) => (
                    <div key={p.playerId} className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 border border-white/10">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-indigo-600/40 border border-indigo-400/40 flex items-center justify-center font-black text-white text-xs">
                          {p.name[0]}
                        </div>
                        <div>
                          <div className="text-xs font-bold text-white flex items-center gap-1.5">
                            {p.name}
                            {p.playerId === room.hostPlayerId && <Crown className="w-3 h-3 text-amber-400" />}
                            {room.rules?.teamMode === "team" && (
                              <Badge className={`text-[9px] border-none ${p.team === "alpha" ? "bg-blue-500/25 text-blue-300" : "bg-rose-500/25 text-rose-300"}`}>
                                {p.team === "alpha" ? "ALPHA" : "BETA"}
                              </Badge>
                            )}
                          </div>
                          <div className="text-[10px] text-white/50">
                            {CHARACTERS_3D.find((c) => c.id === p.characterId)?.name || p.characterId}
                          </div>
                        </div>
                      </div>
                      <Badge className={p.ready ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]" : "bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px]"}>
                        {p.ready ? "READY" : "WAITING"}
                      </Badge>
                    </div>
                  ))}
                </div>

                {isHost && room.rules?.allowBots && room.players.length < room.maxPlayers && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => postRoomAction("add_bot")}
                    className="w-full h-8 text-xs font-bold border-purple-500/40 text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 gap-1.5"
                  >
                    <Bot className="w-3.5 h-3.5" /> + Add AI Fighter
                  </Button>
                )}
              </div>

              {/* Right: Host Rule Tweaks & Send Student Invites */}
              <div className="space-y-3">
                {isHost && (
                  <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2 text-[11px]">
                    <div className="font-black text-white/80 uppercase tracking-wider">Host Rules &amp; Timing</div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-0.5 text-white/60">
                        <span>Mode</span>
                        <select
                          value={room.rules?.teamMode || "ffa"}
                          onChange={(e) => postRoomAction("update_rules", { rules: { teamMode: e.target.value } })}
                          className="w-full bg-black/70 border border-white/20 rounded-lg px-2 py-1 text-white"
                        >
                          <option value="ffa">Free-For-All</option>
                          <option value="team">Team (Alpha vs Beta)</option>
                        </select>
                      </label>
                      <label className="space-y-0.5 text-white/60">
                        <span>Level</span>
                        <select
                          value={room.rules?.difficulty || "intermediate"}
                          onChange={(e) => postRoomAction("update_rules", { rules: { difficulty: e.target.value } })}
                          className="w-full bg-black/70 border border-white/20 rounded-lg px-2 py-1 text-white"
                        >
                          <option value="beginner">Beginner</option>
                          <option value="intermediate">Intermediate</option>
                          <option value="advanced">Advanced</option>
                          <option value="expert">Expert</option>
                          <option value="master">Master</option>
                          <option value="grandmaster">Grandmaster</option>
                        </select>
                      </label>
                      <label className="space-y-0.5 text-white/60">
                        <span>Match Time</span>
                        <select
                          value={room.rules?.matchDurationSeconds || 180}
                          onChange={(e) => postRoomAction("update_rules", { rules: { matchDurationSeconds: Number(e.target.value) } })}
                          className="w-full bg-black/70 border border-white/20 rounded-lg px-2 py-1 text-white"
                        >
                          <option value={60}>60s Blitz</option>
                          <option value={120}>120s Standard</option>
                          <option value={180}>180s Classic</option>
                          <option value={300}>300s Pro</option>
                        </select>
                      </label>
                      <label className="space-y-0.5 text-white/60">
                        <span>Countdown</span>
                        <select
                          value={room.rules?.countdownSeconds || 10}
                          onChange={(e) => postRoomAction("update_rules", { rules: { countdownSeconds: Number(e.target.value) } })}
                          className="w-full bg-black/70 border border-white/20 rounded-lg px-2 py-1 text-white"
                        >
                          <option value={3}>3 sec</option>
                          <option value={5}>5 sec</option>
                          <option value={10}>10 sec</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                {/* Send Invite Notification to Students */}
                <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-cyan-400" /> Invite Students
                    </span>
                    <Button
                      size="sm"
                      onClick={() => sendInvite({ broadcastAll: true })}
                      className="h-6 px-2 text-[10px] font-black bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg gap-1"
                    >
                      <Send className="w-3 h-3" /> Invite All
                    </Button>
                  </div>

                  {inviteStatus && <div className="text-[11px] text-emerald-400 font-bold">{inviteStatus}</div>}

                  <div className="max-h-24 overflow-y-auto space-y-1 pr-1">
                    {students.length === 0 ? (
                      <p className="text-[11px] text-white/45">Share the room code or invite link above for friends to join.</p>
                    ) : (
                      students.slice(0, 8).map((s) => (
                        <div key={s.id} className="flex items-center justify-between text-xs py-1 px-2 rounded-lg bg-black/40">
                          <span className="text-white/85 truncate max-w-[140px]">{s.name}</span>
                          <button
                            type="button"
                            disabled={invitedIds.has(s.id)}
                            onClick={() => sendInvite({ recipientIds: [s.id] })}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              invitedIds.has(s.id)
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-indigo-600 hover:bg-indigo-500 text-white"
                            }`}
                          >
                            {invitedIds.has(s.id) ? "Invited" : "Send Invite"}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              {!isSpectator && (
                <Button
                  onClick={() => postRoomAction("ready", { ready: !me?.ready })}
                  className={`flex-1 min-w-[140px] font-black rounded-xl ${
                    me?.ready ? "bg-amber-600 hover:bg-amber-500" : "bg-emerald-600 hover:bg-emerald-500"
                  } text-white`}
                >
                  {me?.ready ? "Cancel Ready" : "Ready to Fight"}
                </Button>
              )}
              {isHost && (
                <Button
                  disabled={startingMatch || (!canStartWithHumans && !canStartWithBot)}
                  onClick={async () => {
                    setStartingMatch(true)
                    try {
                      await postRoomAction(canStartWithHumans ? "force_start" : "start_with_bot")
                    } finally {
                      setStartingMatch(false)
                    }
                  }}
                  className="flex-1 min-w-[180px] bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-black rounded-xl gap-1.5 disabled:opacity-50"
                >
                  {startingMatch ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  {canStartWithHumans
                    ? `Start Match (${room.rules?.countdownSeconds || 10}s)`
                    : canStartWithBot
                    ? `Start Now (vs AI • ${room.rules?.countdownSeconds || 10}s)`
                    : "Need 2+ Players to Start"}
                </Button>
              )}
              <Button onClick={() => onExit(false)} variant="outline" className="border-white/20 text-white rounded-xl font-bold">
                <LogOut className="w-4 h-4 mr-1.5" /> Leave
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Live HUD + Full-Duplex Voice Bar during Countdown & Active Match */}
      {room && (room.status === "countdown" || room.status === "active") && (
        <>
          <Arena3DHud
            room={room}
            localPlayerId={localPlayerId}
            isSpectator={isSpectator}
            damageEvents={damageEvents}
            floatingPopups={floatingPopups}
            killFeed={killFeed}
            comboCount={comboCount}
            targetInfo={targetInfo}
            engineStatus={engineStatus}
            autoAim={autoAim}
            onToggleAutoAim={() => setAutoAim((v) => !v)}
            isPaused={isPaused}
            isMuted={isMuted}
            isFullscreen={isFullscreen}
            isRotateMode={isRotateMode}
            isLandscapeCompact={isLandscapeCompact}
            showConsolePad={showConsolePad}
            onToggleConsolePad={() => setShowConsolePad((v) => !v)}
            onTogglePause={() => setIsPaused((p) => !p)}
            onToggleMute={toggleMute}
            onToggleFullscreen={toggleFullscreen}
            onToggleRotateMode={toggleRotateMode}
            onLeaveMatch={() => onExit(false)}
          />

          {/* Console Control & Fight Buttons */}
          {showConsolePad && !isSpectator && !me?.eliminated && !isPaused && (
            <TouchControlsOverlay
              onMoveVector={(dx, dz, sprinting) => {
                touchMoveRef.current = { dx, dz, sprinting }
              }}
              onPunch={() => triggerAttack("punch")}
              onKick={() => triggerAttack("kick")}
              onSpecial={() => triggerAttack("special")}
              onJump={triggerJump}
              onDodge={triggerDodge}
              onBlockChange={(blocking) => {
                localPhysRef.current.isBlocking = blocking
                if (blocking) arenaSoundManager.play("block", { characterId: me?.characterId })
              }}
              onResetCamera={() => sceneCtrlRef.current?.resetCamera()}
              energy={me?.energy ?? 0}
              specialCost={room.rules?.specialEnergyCost ?? 40}
              isBlocking={Boolean(me?.isBlocking)}
              cooldowns={cooldowns}
              isLandscapeCompact={isLandscapeCompact}
              disabled={room.status !== "active"}
            />
          )}
        </>
      )}

      {/* Match Result System: Winner + Top 3 Podium + All Players Scoreboard */}
      {matchResult && (
        <div className="absolute inset-0 z-40 bg-black/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-slate-950 border-2 border-amber-500/40 rounded-3xl p-5 sm:p-7 max-w-2xl w-full space-y-5 shadow-2xl animate-in zoom-in-95 my-auto">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center mx-auto text-amber-400">
                {matchResult.isDraw ? <Shield className="w-7 h-7" /> : <Trophy className="w-7 h-7" />}
              </div>
              <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-400/30 text-[10px] uppercase font-black">
                {matchResult.teamMode === "team" ? "TEAM BATTLE • " : ""}
                {matchResult.reason.replace(/_/g, " ")} • {matchResult.durationSeconds}s
              </Badge>
              <h2 className="text-2xl sm:text-3xl font-black text-white">
                {matchResult.isDraw ? "MATCH DRAW!" : `${matchResult.winnerName} WINS!`}
              </h2>
            </div>

            {/* TOP 3 PODIUM */}
            <div className="space-y-2">
              <div className="text-xs font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <Medal className="w-4 h-4" /> Top 3 Champions
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {matchResult.rankings.slice(0, 3).map((r, idx) => {
                  const medalColors = [
                    "border-amber-400/60 bg-amber-500/15 text-amber-300",
                    "border-slate-300/50 bg-slate-400/10 text-slate-200",
                    "border-orange-500/50 bg-orange-500/10 text-orange-300",
                  ]
                  return (
                    <div key={r.playerId} className={`p-3 rounded-2xl border-2 text-center space-y-1 ${medalColors[idx]}`}>
                      <div className="text-xs font-black">
                        {idx === 0 ? "🥇 #1 WINNER" : idx === 1 ? "🥈 #2 RUNNER-UP" : "🥉 #3 THIRD"}
                      </div>
                      <div className="font-black text-white text-sm truncate">{r.name}</div>
                      {r.team && r.team !== "solo" && (
                        <Badge className="text-[9px] uppercase border-none bg-white/10 text-white">{r.team}</Badge>
                      )}
                      <div className="text-xs font-mono font-bold text-cyan-300">{r.score ?? 0} PTS</div>
                      <div className="text-[10px] text-white/65">
                        {r.kills} Kills • {r.damageDealt} DMG • {Math.ceil(r.hpRemaining)} HP
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* ALL PLAYERS SCOREBOARD */}
            <div className="space-y-2">
              <div className="text-xs font-black uppercase tracking-wider text-white/70">All Players Scoreboard</div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {matchResult.rankings.map((r) => (
                  <div
                    key={r.playerId}
                    className={`flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border text-xs ${
                      r.playerId === localPlayerId ? "bg-indigo-500/15 border-indigo-400/50" : "bg-white/5 border-white/10"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-lg bg-black/50 border border-white/15 flex items-center justify-center font-black text-amber-300">
                        #{r.placement}
                      </span>
                      <div>
                        <div className="font-black text-white flex items-center gap-1.5">
                          {r.placement === 1 && !matchResult.isDraw && <Crown className="w-3.5 h-3.5 text-amber-400" />}
                          {r.name}
                          {r.team && r.team !== "solo" && (
                            <span className="text-[10px] uppercase text-cyan-300">[{r.team}]</span>
                          )}
                          {r.eliminated && <Skull className="w-3.5 h-3.5 text-rose-400" />}
                        </div>
                        <div className="text-[11px] text-white/55">
                          Score: <strong className="text-cyan-300">{r.score ?? 0}</strong> • Kills: {r.kills} • DMG: {r.damageDealt} • HP: {Math.ceil(r.hpRemaining)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-bold">
                      <div className="text-emerald-400">+{r.xpGained} XP</div>
                      <div className="text-amber-400">+{r.coinsGained} Coins</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              {isOffline && (
                <Button onClick={initOfflineRoom} className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl gap-1.5">
                  <RotateCcw className="w-4 h-4" /> Rematch AI
                </Button>
              )}
              <Button onClick={() => onExit(true)} className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white font-black rounded-xl">
                Return to 3D Arena Menu
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
