"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  Mic, MicOff, Volume2, VolumeX, PhoneOff, Users, Loader2,
  Sparkles, Settings, Radio, Wifi, WifiOff, AlertCircle, ChevronDown,
  PhoneCall, Signal, Plus, Bot, Headphones, Sliders, CheckCircle2,
  X, Volume1, Shuffle, Swords, SkipForward
} from "lucide-react"

// ─── ICE Configuration: UDP-first STUN pool + TURN fallback ────────────────
const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun3.l.google.com:19302" },
    { urls: "stun:stun4.l.google.com:19302" },
    {
      urls: "turn:openrelay.metered.ca:80",
      username: "openrelayproject",
      credential: "openrelayproject",
    },
    {
      urls: "turn:openrelay.metered.ca:443",
      username: "openrelayproject",
      credential: "openrelayproject",
    },
    {
      urls: "turn:openrelay.metered.ca:443?transport=tcp",
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
  iceCandidatePoolSize: 10,
  bundlePolicy: "max-bundle",
  rtcpMuxPolicy: "require",
}

// ─── Channels ────────────────────────────────────────────────────────────────
export interface Channel {
  id: string
  name: string
  desc: string
  emoji: string
  isCustom?: boolean
  createdBy?: string
}

const DEFAULT_CHANNELS: Channel[] = [
  { id: "global-lounge",   name: "Global Lounge",   desc: "Open voice for all arena students",   emoji: "🌐" },
  { id: "coding-room-1",   name: "Coding Room 1",   desc: "P2P pair programming & debugging",   emoji: "💻" },
  { id: "math-discussion", name: "Math Arena",      desc: "Algebra, Calculus & Logic debate",     emoji: "📐" },
  { id: "gk-trivia",       name: "GK Trivia Hub",   desc: "Casual general knowledge voice chat",  emoji: "🧠" },
  { id: "interview-prep",  name: "Interview Room",  desc: "Mock technical interview practice",   emoji: "🎯" },
]

// ─── Types ────────────────────────────────────────────────────────────────────
type VoiceMatchMode = "random" | "1v1"

interface VoiceMatchPartner {
  userId: string
  name: string
  avatar: string
  rank?: string
}

interface VoiceRoomProps {
  user: { id: string; name: string; avatar: string; arenaRank?: string }
  initialMatchMode?: VoiceMatchMode | null
}

interface Peer {
  id: string
  userId: string
  name: string
  avatar: string
  rank?: string
  isMuted?: boolean
  isSpeaking?: boolean
  iceState?: RTCIceConnectionState
}

type ConnectionStatus = "idle" | "connecting" | "connected" | "failed" | "permission-denied" | "no-device"

// ─── Sound FX Synthesizer (Zero External Dependencies) ────────────────────────
function playSoundEffect(type: "join" | "leave" | "mute" | "unmute", ctx: AudioContext | null) {
  if (!ctx || ctx.state === "suspended") return
  try {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    const now = ctx.currentTime

    if (type === "join") {
      osc.frequency.setValueAtTime(320, now)
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.15)
      gain.gain.setValueAtTime(0.08, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25)
      osc.start(now)
      osc.stop(now + 0.25)
    } else if (type === "leave") {
      osc.frequency.setValueAtTime(500, now)
      osc.frequency.exponentialRampToValueAtTime(250, now + 0.18)
      gain.gain.setValueAtTime(0.08, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25)
      osc.start(now)
      osc.stop(now + 0.25)
    } else if (type === "mute") {
      osc.frequency.setValueAtTime(400, now)
      osc.frequency.setValueAtTime(300, now + 0.08)
      gain.gain.setValueAtTime(0.06, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
      osc.start(now)
      osc.stop(now + 0.16)
    } else if (type === "unmute") {
      osc.frequency.setValueAtTime(300, now)
      osc.frequency.setValueAtTime(450, now + 0.08)
      gain.gain.setValueAtTime(0.06, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
      osc.start(now)
      osc.stop(now + 0.16)
    }
  } catch {}
}

// ─── Audio level helper ───────────────────────────────────────────────────────
function createAnalyser(stream: MediaStream, ctx: AudioContext): AnalyserNode {
  const src = ctx.createMediaStreamSource(stream)
  const an = ctx.createAnalyser()
  an.fftSize = 256
  an.smoothingTimeConstant = 0.65
  src.connect(an)
  return an
}

function getLevel(an: AnalyserNode): number {
  const data = new Uint8Array(an.frequencyBinCount)
  an.getByteFrequencyData(data)
  const avg = data.reduce((s, v) => s + v, 0) / data.length
  return Math.min(100, Math.round(avg * 1.6))
}

// ─── Main Component ───────────────────────────────────────────────────────────
export function VoiceRoom({ user, initialMatchMode = null }: VoiceRoomProps) {
  const [channels, setChannels]             = useState<Channel[]>(DEFAULT_CHANNELS)
  const [activeChannel, setActiveChannel]   = useState<Channel>(DEFAULT_CHANNELS[0])
  const [matchMode, setMatchMode]           = useState<VoiceMatchMode | "group">(initialMatchMode || "group")
  const [isMatchingVoice, setIsMatchingVoice] = useState(false)
  const [matchingMode, setMatchingMode]     = useState<VoiceMatchMode>("random")
  const [matchSeconds, setMatchSeconds]     = useState(0)
  const [matchedPartner, setMatchedPartner] = useState<VoiceMatchPartner | null>(null)
  const [queueCounts, setQueueCounts]       = useState<{ random: number; "1v1": number }>({ random: 0, "1v1": 0 })
  const [status, setStatus]                 = useState<ConnectionStatus>("idle")
  const [joined, setJoined]                 = useState(false)
  const [isMuted, setIsMuted]               = useState(false)
  const [isDeafened, setIsDeafened]         = useState(false)
  const [isPTT, setIsPTT]                   = useState(false)
  const [pttActive, setPttActive]           = useState(false)
  const [peers, setPeers]                   = useState<Peer[]>([])
  const [speakingLevels, setSpeakingLevels] = useState<Record<string, number>>({})
  const [peerVolumes, setPeerVolumes]       = useState<Record<string, number>>({})
  const [channelCounts, setChannelCounts]   = useState<Record<string, number>>({})
  const [latency, setLatency]               = useState<number | null>(null)
  const [showSettings, setShowSettings]     = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [newRoomName, setNewRoomName]       = useState("")
  const [newRoomEmoji, setNewRoomEmoji]     = useState("🚀")
  const [micDevices, setMicDevices]         = useState<MediaDeviceInfo[]>([])
  const [selectedMic, setSelectedMic]       = useState<string>("")
  const [errorMsg, setErrorMsg]             = useState<string | null>(null)

  // Mic test VU meter in settings
  const [isTestingMic, setIsTestingMic]     = useState(false)
  const [testMicLevel, setTestMicLevel]     = useState(0)

  // AI Study Companion mode for solo students
  const [aiCompanionEnabled, setAiCompanionEnabled] = useState(false)

  // Audio constraints
  const [echoCancellation, setEchoCancellation] = useState(true)
  const [noiseSuppression, setNoiseSuppression]   = useState(true)
  const [autoGainControl, setAutoGainControl]     = useState(true)

  // Signaling state
  const [signalingStatus, setSignalingStatus]     = useState<string>("Connecting...")
  const [signalingOk, setSignalingOk]             = useState<boolean>(false)

  // Unique peer identifier per session/tab
  const myPeerIdRef = useRef<string>("")
  if (!myPeerIdRef.current) {
    myPeerIdRef.current = `peer_${user.id}_${Math.random().toString(36).substring(2, 8)}`
  }
  const myPeerId = myPeerIdRef.current

  // Refs
  const eventSourceRef    = useRef<EventSource | null>(null)
  const activeChannelRef  = useRef<Channel>(DEFAULT_CHANNELS[0])
  const dataChannelsRef   = useRef<Record<string, RTCDataChannel>>({})
  const localStreamRef    = useRef<MediaStream | null>(null)
  const testStreamRef     = useRef<MediaStream | null>(null)
  const testAnalyserRef   = useRef<AnalyserNode | null>(null)
  const peerConns         = useRef<Record<string, RTCPeerConnection>>({})
  const remoteAudios      = useRef<Record<string, HTMLAudioElement>>({})
  const gainNodes         = useRef<Record<string, GainNode>>({})
  const audioCtxRef       = useRef<AudioContext | null>(null)
  const localAnalyser     = useRef<AnalyserNode | null>(null)
  const remoteAnalysers   = useRef<Record<string, AnalyserNode>>({})
  const animFrameRef      = useRef<number>(0)
  const pingIntervalRef   = useRef<NodeJS.Timeout | null>(null)
  const matchPollRef      = useRef<NodeJS.Timeout | null>(null)
  const matchTimerRef     = useRef<NodeJS.Timeout | null>(null)
  const pendingCandidates = useRef<Record<string, RTCIceCandidateInit[]>>({})
  const makingOfferRef    = useRef<Record<string, boolean>>({})
  const iceRestartTimers  = useRef<Record<string, NodeJS.Timeout>>({})
  const joinedRef         = useRef(false)
  const joiningRef        = useRef(false)
  const peersRef          = useRef<Peer[]>([])
  const isMutedRef        = useRef(false)
  const isDeafenedRef     = useRef(false)
  const isPTTRef          = useRef(false)
  const pttActiveRef      = useRef(false)
  const peerVolumesRef    = useRef<Record<string, number>>({})
  const sseConnectedRef   = useRef(false)

  useEffect(() => {
    activeChannelRef.current = activeChannel
  }, [activeChannel])

  useEffect(() => { joinedRef.current = joined }, [joined])
  useEffect(() => { peersRef.current = peers }, [peers])
  useEffect(() => { isMutedRef.current = isMuted }, [isMuted])
  useEffect(() => { isDeafenedRef.current = isDeafened }, [isDeafened])
  useEffect(() => { isPTTRef.current = isPTT }, [isPTT])
  useEffect(() => { pttActiveRef.current = pttActive }, [pttActive])
  useEffect(() => { peerVolumesRef.current = peerVolumes }, [peerVolumes])

  const resumeAudioPlayback = useCallback(() => {
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {})
    }
    Object.values(remoteAudios.current).forEach((audio) => {
      if (audio && audio.paused && audio.srcObject) {
        audio.play().catch(() => {})
      }
    })
  }, [])

  // ── gRPC Signaling Transmitter ──────────────────────────────────────────────
  const sendSignal = useCallback(async (type: "offer" | "answer" | "candidate", data: { targetId: string; offer?: RTCSessionDescriptionInit; answer?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) => {
    try {
      await fetch("/api/arena/voice-fastapi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "signal",
          roomId: activeChannelRef.current.id,
          fromId: myPeerId,
          targetId: data.targetId,
          type,
          payload: type === "candidate" ? data.candidate : type === "offer" ? data.offer : data.answer,
        }),
      })
    } catch (err) {
      console.warn("[Voice HTTP/2] Signal error:", err)
    }
  }, [myPeerId])

  // ── Flush Queued ICE Candidates ─────────────────────────────────────────────
  const flushCandidates = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const list = pendingCandidates.current[peerId] || []
    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c))
      } catch {}
    }
    pendingCandidates.current[peerId] = []
  }, [])

  // ── Setup Peer Data Channel ─────────────────────────────────────────────────
  const setupDataChannel = useCallback((dc: RTCDataChannel, peerId: string) => {
    dataChannelsRef.current[peerId] = dc
    dc.onmessage = e => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === "speaking") {
          setSpeakingLevels(prev => ({ ...prev, [peerId]: msg.isSpeaking ? (msg.level || 30) : 0 }))
          setPeers(prev => prev.map(p => p.id === peerId ? { ...p, isSpeaking: msg.isSpeaking } : p))
        } else if (msg.type === "mute") {
          setPeers(prev => prev.map(p => p.id === peerId ? { ...p, isMuted: msg.isMuted } : p))
        }
      } catch {}
    }
    dc.onclose = () => {
      delete dataChannelsRef.current[peerId]
    }
  }, [])

  // ── Create RTCPeerConnection ────────────────────────────────────────────────
  const createPC = useCallback((peerId: string, isInitiator = false): RTCPeerConnection => {
    const existing = peerConns.current[peerId]
    if (existing) {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => {
          if (!existing.getSenders().some((s) => s.track?.id === t.id)) {
            existing.addTrack(t, localStreamRef.current!)
          }
        })
      }
      return existing
    }

    const pc = new RTCPeerConnection(ICE_SERVERS)
    peerConns.current[peerId] = pc
    pendingCandidates.current[peerId] = []

    // Add local mic audio tracks if stream exists
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => {
        pc.addTrack(t, localStreamRef.current!)
      })
    }

    if (isInitiator) {
      try {
        const dc = pc.createDataChannel("voice-meta")
        setupDataChannel(dc, peerId)
      } catch {}
    } else {
      pc.ondatachannel = e => {
        setupDataChannel(e.channel, peerId)
      }
    }

    pc.onicecandidate = e => {
      if (e.candidate) {
        sendSignal("candidate", { targetId: peerId, candidate: e.candidate.toJSON() })
      }
    }

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState
      setPeers(prev => prev.map(p => p.id === peerId ? { ...p, iceState: state } : p))

      if (state === "connected" || state === "completed") {
        if (iceRestartTimers.current[peerId]) {
          clearTimeout(iceRestartTimers.current[peerId])
          delete iceRestartTimers.current[peerId]
        }
        resumeAudioPlayback()
        return
      }

      if (state === "failed" || state === "disconnected") {
        if (!iceRestartTimers.current[peerId]) {
          const delay = state === "failed" ? 400 : 3000
          iceRestartTimers.current[peerId] = setTimeout(async () => {
            delete iceRestartTimers.current[peerId]
            const currentPc = peerConns.current[peerId]
            if (!currentPc || currentPc !== pc) return
            if (currentPc.iceConnectionState !== "failed" && currentPc.iceConnectionState !== "disconnected") return
            if (myPeerId > peerId && currentPc.signalingState === "stable") {
              try {
                makingOfferRef.current[peerId] = true
                currentPc.restartIce?.()
                const offer = await currentPc.createOffer({ iceRestart: true, offerToReceiveAudio: true })
                await currentPc.setLocalDescription(offer)
                await sendSignal("offer", { targetId: peerId, offer })
              } catch (err) {
                console.warn("[Voice] ICE restart offer failed:", err)
              } finally {
                makingOfferRef.current[peerId] = false
              }
            }
          }, delay)
        }
      }
    }

    // Direct, crystal-clear audio playback without Web Audio destination echo/blocking
    pc.ontrack = e => {
      const stream = e.streams?.[0] || new MediaStream([e.track])
      const deafened = isDeafenedRef.current
      const vol = peerVolumesRef.current[peerId] ?? 100

      // Native HTMLAudioElement handles playback (supports echo cancellation & hardware mixer)
      let audio = remoteAudios.current[peerId]
      if (!audio) {
        audio = new Audio()
        audio.autoplay = true
        ;(audio as any).playsInline = true
        audio.muted = deafened
        audio.volume = deafened ? 0 : Math.min(1, Math.max(0, vol / 100))
        audio.srcObject = stream
        audio.play().catch(err => console.warn("[Voice] Playback waiting for interaction:", err))
        remoteAudios.current[peerId] = audio
      } else {
        audio.muted = deafened
        audio.volume = deafened ? 0 : Math.min(1, Math.max(0, vol / 100))
        if (audio.srcObject !== stream) {
          audio.srcObject = stream
        }
        audio.play().catch(() => {})
      }

      // Analyser for VU meter only (does not route to speakers to avoid echo)
      const ctx = audioCtxRef.current
      if (ctx) {
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {})
        }
        if (!remoteAnalysers.current[peerId]) {
          try {
            const src = ctx.createMediaStreamSource(stream)
            const an = ctx.createAnalyser()
            an.fftSize = 256
            an.smoothingTimeConstant = 0.65
            src.connect(an)
            remoteAnalysers.current[peerId] = an
          } catch (err) {
            console.warn("[Voice] Web Audio analyser connection error:", err)
          }
        }
      }
    }

    return pc
  }, [myPeerId, resumeAudioPlayback, sendSignal, setupDataChannel])

  // Deterministic WebRTC connection initiation (prevents simultaneous-join glare)
  const ensurePeerConnection = useCallback(async (remotePeerId: string) => {
    if (!remotePeerId || remotePeerId === myPeerId) return
    const alreadyExists = Boolean(peerConns.current[remotePeerId])
    const isInitiator = myPeerId > remotePeerId
    const pc = createPC(remotePeerId, isInitiator)
    if (alreadyExists) return

    if (isInitiator) {
      try {
        makingOfferRef.current[remotePeerId] = true
        const offer = await pc.createOffer({ offerToReceiveAudio: true })
        await pc.setLocalDescription(offer)
        await sendSignal("offer", { targetId: remotePeerId, offer })
      } catch (err) {
        console.error("[Voice gRPC] Offer initiation error:", remotePeerId, err)
      } finally {
        makingOfferRef.current[remotePeerId] = false
      }
    } else {
      // Safety fallback: if higher-ID peer never initiated within 2.5s, initiate from our side
      setTimeout(async () => {
        const currentPc = peerConns.current[remotePeerId]
        if (!currentPc || currentPc !== pc || !joinedRef.current) return
        if (currentPc.remoteDescription || currentPc.signalingState !== "stable") return
        try {
          makingOfferRef.current[remotePeerId] = true
          const offer = await currentPc.createOffer({ offerToReceiveAudio: true })
          await currentPc.setLocalDescription(offer)
          await sendSignal("offer", { targetId: remotePeerId, offer })
        } catch {} finally {
          makingOfferRef.current[remotePeerId] = false
        }
      }, 2500)
    }
  }, [createPC, myPeerId, sendSignal])

  // ── WebRTC Signal Handlers (Perfect Negotiation) ────────────────────────────
  const handleReceiveOffer = useCallback(async (fromId: string, offer: RTCSessionDescriptionInit) => {
    try {
      if (!offer || !offer.sdp) return
      const pc = createPC(fromId, false)
      const polite = myPeerId < fromId
      const offerCollision = Boolean(makingOfferRef.current[fromId]) || pc.signalingState !== "stable"

      if (offerCollision) {
        if (!polite) {
          return
        }
        await pc.setLocalDescription({ type: "rollback" } as RTCSessionDescriptionInit)
      }

      await pc.setRemoteDescription(new RTCSessionDescription(offer))
      await flushCandidates(fromId, pc)
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      await sendSignal("answer", { targetId: fromId, answer })
    } catch (err) {
      console.error("[Voice] Receive offer error:", err)
    }
  }, [createPC, flushCandidates, myPeerId, sendSignal])

  const handleReceiveAnswer = useCallback(async (fromId: string, answer: RTCSessionDescriptionInit) => {
    try {
      if (!answer || !answer.sdp) return
      const pc = peerConns.current[fromId]
      if (pc && pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(answer))
        await flushCandidates(fromId, pc)
      }
    } catch (err) {
      console.error("[Voice] Receive answer error:", err)
    }
  }, [flushCandidates])

  const handleReceiveCandidate = useCallback(async (fromId: string, candidate: RTCIceCandidateInit) => {
    if (!candidate) return
    const pc = peerConns.current[fromId]
    if (!pc || !pc.remoteDescription) {
      if (!pendingCandidates.current[fromId]) pendingCandidates.current[fromId] = []
      pendingCandidates.current[fromId].push(candidate)
      return
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate))
    } catch {}
  }, [])

  // ── FastAPI HTTP/2 Room Metadata & Counts Sync ──────────────────────────────
  const fetchRoomMeta = useCallback(async () => {
    try {
      const [res, matchRes] = await Promise.all([
        fetch("/api/arena/voice-fastapi?action=counts"),
        fetch("/api/arena/voice-match").catch(() => null),
      ])
      const data = await res.json()
      if (data?.success) {
        setSignalingStatus(data?.protocol === "FastAPI-HTTP2" ? "Online (FastAPI HTTP/2)" : "Online (HTTP/2 Stream)")
        setSignalingOk(true)
      }
      if (data?.counts) setChannelCounts(data.counts)
      if (Array.isArray(data?.customRooms) && data.customRooms.length > 0) {
        setChannels(() => {
          const merged = [...DEFAULT_CHANNELS]
          data.customRooms.forEach((c: any) => {
            if (!merged.some(m => m.id === c.id)) {
              merged.push({ ...c, isCustom: true })
            }
          })
          return merged
        })
      }
      if (matchRes && matchRes.ok) {
        const mData = await matchRes.json().catch(() => null)
        if (mData?.queues) {
          setQueueCounts({
            random: Number(mData.queues.random) || 0,
            "1v1": Number(mData.queues["1v1"]) || 0,
          })
        }
      }
    } catch (err) {
      console.warn("[Voice HTTP/2] Counts fetch error:", err)
      setSignalingStatus("Reconnecting (HTTP/2)")
      setSignalingOk(false)
    }
  }, [])

  useEffect(() => {
    fetchRoomMeta()
    const timer = setInterval(fetchRoomMeta, 8000)
    return () => {
      clearInterval(timer)
      eventSourceRef.current?.close()
      eventSourceRef.current = null
    }
  }, [fetchRoomMeta])

  // ── gRPC Server-Streaming + Polling Hybrid Signal Listener ──────────────────
  const removePeerCleanup = useCallback((peerId: string) => {
    setPeers(prev => prev.filter(p => p.id !== peerId))
    if (iceRestartTimers.current[peerId]) {
      clearTimeout(iceRestartTimers.current[peerId])
      delete iceRestartTimers.current[peerId]
    }
    delete makingOfferRef.current[peerId]
    peerConns.current[peerId]?.close()
    delete peerConns.current[peerId]
    if (remoteAudios.current[peerId]) {
      remoteAudios.current[peerId].pause()
      remoteAudios.current[peerId].srcObject = null
      delete remoteAudios.current[peerId]
    }
    delete gainNodes.current[peerId]
    delete remoteAnalysers.current[peerId]
    delete pendingCandidates.current[peerId]
    delete dataChannelsRef.current[peerId]
  }, [])

  const handlersRef = useRef({
    ensurePeerConnection,
    handleReceiveOffer,
    handleReceiveAnswer,
    handleReceiveCandidate,
    removePeerCleanup,
    fetchRoomMeta,
  })
  handlersRef.current = {
    ensurePeerConnection,
    handleReceiveOffer,
    handleReceiveAnswer,
    handleReceiveCandidate,
    removePeerCleanup,
    fetchRoomMeta,
  }

  useEffect(() => {
    if (!joined) return

    const roomId = activeChannel.id
    const joinedAt = Date.now()
    let cancelled = false
    let pollInFlight = false

    const applyPeerList = (rawPeers: any[], allowPrune: boolean) => {
      if (!Array.isArray(rawPeers)) return
      const activeIds = new Set(rawPeers.map((p: any) => p.id).filter(Boolean))
      if (allowPrune) {
        Object.keys(peerConns.current).forEach(pId => {
          if (!activeIds.has(pId)) handlersRef.current.removePeerCleanup(pId)
        })
      }
      setPeers(prev => {
        const map = new Map(prev.map(p => [p.id, p]))
        const next: Peer[] = []
        rawPeers.forEach((p: any) => {
          if (!p?.id || p.id === myPeerId) return
          const existing = map.get(p.id)
          next.push({
            id: p.id,
            userId: p.userId,
            name: p.name || "Student",
            avatar: p.avatar || `https://api.dicebear.com/8.x/initials/svg?seed=${encodeURIComponent(p.name || "S")}`,
            rank: p.rank || "Unranked",
            isMuted: p.isMuted ?? existing?.isMuted ?? false,
            isSpeaking: p.isSpeaking ?? existing?.isSpeaking ?? false,
            iceState: peerConns.current[p.id]?.iceConnectionState || existing?.iceState,
          })
        })
        return next
      })
      rawPeers.forEach((p: any) => {
        if (p?.id && p.id !== myPeerId) {
          handlersRef.current.ensurePeerConnection(p.id)
        }
      })
    }

    const processSignal = async (sig: any) => {
      if (!sig || !sig.fromId || sig.fromId === myPeerId) return
      if (sig.type === "offer") {
        await handlersRef.current.handleReceiveOffer(sig.fromId, sig.payload)
      } else if (sig.type === "answer") {
        await handlersRef.current.handleReceiveAnswer(sig.fromId, sig.payload)
      } else if (sig.type === "candidate") {
        await handlersRef.current.handleReceiveCandidate(sig.fromId, sig.payload)
      }
    }

    eventSourceRef.current?.close()
    sseConnectedRef.current = false
    const es = new EventSource(
      `/api/arena/voice-fastapi?action=stream&roomId=${encodeURIComponent(roomId)}&peerId=${encodeURIComponent(myPeerId)}`
    )
    eventSourceRef.current = es

    es.addEventListener("connected", (e: MessageEvent) => {
      sseConnectedRef.current = true
      try {
        const info = JSON.parse(e.data)
        setSignalingStatus(info?.protocol?.includes("FastAPI") ? "Online (FastAPI HTTP/2)" : "Online (HTTP/2 Stream)")
      } catch {
        setSignalingStatus("Online (FastAPI HTTP/2)")
      }
      setSignalingOk(true)
    })

    es.addEventListener("peers_snapshot", (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data)
        applyPeerList(data.peers, Date.now() - joinedAt > 2500)
      } catch {}
    })

    es.addEventListener("peer_joined", (e: MessageEvent) => {
      try {
        const { peer: u } = JSON.parse(e.data)
        if (!u?.id || u.id === myPeerId) return
        setPeers(prev => {
          if (prev.some(p => p.id === u.id)) return prev
          return [...prev, {
            id: u.id,
            userId: u.userId,
            name: u.name || "Student",
            avatar: u.avatar || `https://api.dicebear.com/8.x/initials/svg?seed=${encodeURIComponent(u.name || "S")}`,
            rank: u.rank || "Unranked",
            isMuted: Boolean(u.isMuted),
            iceState: peerConns.current[u.id]?.iceConnectionState,
          }]
        })
        handlersRef.current.ensurePeerConnection(u.id)
        playSoundEffect("join", audioCtxRef.current)
        handlersRef.current.fetchRoomMeta()
      } catch {}
    })

    es.addEventListener("peer_left", (e: MessageEvent) => {
      try {
        const { peerId: leftId } = JSON.parse(e.data)
        if (!leftId) return
        handlersRef.current.removePeerCleanup(leftId)
        playSoundEffect("leave", audioCtxRef.current)
        handlersRef.current.fetchRoomMeta()
      } catch {}
    })

    es.addEventListener("peer_state", (e: MessageEvent) => {
      try {
        const { peer: u } = JSON.parse(e.data)
        if (!u?.id) return
        setPeers(prev => prev.map(p => p.id === u.id ? { ...p, isMuted: u.isMuted, isSpeaking: u.isSpeaking } : p))
        setSpeakingLevels(prev => ({ ...prev, [u.id]: u.isSpeaking ? (u.speakingLevel || 30) : 0 }))
      } catch {}
    })

    es.addEventListener("signal", async (e: MessageEvent) => {
      try {
        const sig = JSON.parse(e.data)
        await processSignal(sig)
      } catch {}
    })

    es.onerror = () => {
      sseConnectedRef.current = false
      setSignalingStatus("Online (HTTP/2 Poll)")
    }

    // Resilient polling fallback (handles serverless container isolation & SSE timeouts)
    const runPoll = async () => {
      if (cancelled || pollInFlight) return
      pollInFlight = true
      try {
        const res = await fetch(
          `/api/arena/voice-fastapi?action=poll&roomId=${encodeURIComponent(roomId)}&peerId=${encodeURIComponent(myPeerId)}`
        )
        if (!res.ok) return
        const data = await res.json().catch(() => null)
        if (!data?.success || cancelled) return
        setSignalingOk(true)
        if (!sseConnectedRef.current) {
          setSignalingStatus(data?.protocol === "FastAPI-HTTP2" ? "Online (FastAPI HTTP/2)" : "Online (HTTP/2 Poll)")
        }
        if (Array.isArray(data.peers)) {
          applyPeerList(data.peers, Date.now() - joinedAt > 2500)
        }
        if (Array.isArray(data.signals)) {
          for (const sig of data.signals) {
            if (cancelled) break
            await processSignal(sig)
          }
        }
      } catch {} finally {
        pollInFlight = false
      }
    }

    const pollInterval = setInterval(runPoll, 1500)

    return () => {
      cancelled = true
      sseConnectedRef.current = false
      clearInterval(pollInterval)
      es.close()
      if (eventSourceRef.current === es) {
        eventSourceRef.current = null
      }
    }
  }, [joined, activeChannel.id, myPeerId])

  // Resume audio elements & Web Audio context on any pointer interaction while in call
  useEffect(() => {
    if (!joined) return
    const onInteract = () => resumeAudioPlayback()
    window.addEventListener("pointerdown", onInteract, { passive: true })
    return () => window.removeEventListener("pointerdown", onInteract)
  }, [joined, resumeAudioPlayback])

  // ── Audio Level Animation Loop ──────────────────────────────────────────────
  useEffect(() => {
    if (!joined) return
    let lastSpeakingSent = false
    let lastSentAt = 0

    const tick = () => {
      const levels: Record<string, number> = {}
      const muted = isMutedRef.current
      const ptt = isPTTRef.current
      const pttOn = pttActiveRef.current
      const myLevel = (localAnalyser.current && !muted && (!ptt || pttOn)) ? getLevel(localAnalyser.current) : 0
      levels[user.id] = myLevel

      peersRef.current.forEach(p => {
        levels[p.id] = remoteAnalysers.current[p.id] ? getLevel(remoteAnalysers.current[p.id]) : 0
      })
      setSpeakingLevels(levels)

      // Broadcast speaking state if threshold crossed (throttled)
      const isSpeaking = myLevel > 18
      const now = Date.now()
      if (isSpeaking !== lastSpeakingSent && now - lastSentAt > 300) {
        lastSpeakingSent = isSpeaking
        lastSentAt = now
        Object.values(dataChannelsRef.current).forEach(dc => {
          if (dc.readyState === "open") {
            try { dc.send(JSON.stringify({ type: "speaking", isSpeaking, level: myLevel })) } catch {}
          }
        })
        fetch("/api/arena/voice-fastapi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "peer-state",
            roomId: activeChannelRef.current.id,
            peerId: myPeerId,
            isSpeaking,
            speakingLevel: myLevel,
          }),
        }).catch(() => {})
      }

      animFrameRef.current = requestAnimationFrame(tick)
    }

    animFrameRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animFrameRef.current)
  }, [joined, user.id, myPeerId])

  // ── gRPC Latency Ping ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!joined) return
    const runPing = async () => {
      try {
        const sentAt = Date.now()
        const res = await fetch("/api/arena/voice-fastapi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "ping", sentAt }),
        })
        if (res.ok) {
          setLatency(Date.now() - sentAt)
        }
      } catch {}
    }
    runPing()
    pingIntervalRef.current = setInterval(runPing, 3000)
    return () => {
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current)
    }
  }, [joined])

  // ── Push-to-Talk & Keyboard Shortcuts (M, D, Space) ─────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in an input
      if (["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName)) return

      if (joined) {
        if (e.key === "m" || e.key === "M") {
          e.preventDefault()
          toggleMute()
        } else if (e.key === "d" || e.key === "D") {
          e.preventDefault()
          setIsDeafened(d => !d)
        } else if (isPTT && e.code === "Space" && !e.repeat) {
          e.preventDefault()
          setPttActive(true)
          localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = true })
        }
      }
    }

    const handleKeyUp = (e: KeyboardEvent) => {
      if (joined && isPTT && e.code === "Space") {
        e.preventDefault()
        setPttActive(false)
        localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = false })
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("keyup", handleKeyUp)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("keyup", handleKeyUp)
    }
  }, [joined, isPTT, isMuted])

  // ── Deafen & Volume: Adjust HTMLAudioElement volume & mute for all peers ──
  useEffect(() => {
    Object.entries(remoteAudios.current).forEach(([pId, audio]) => {
      if (audio) {
        audio.muted = isDeafened
        const vol = peerVolumes[pId] ?? 100
        audio.volume = isDeafened ? 0 : Math.min(1, Math.max(0, vol / 100))
      }
    })
    Object.entries(gainNodes.current).forEach(([pId, gNode]) => {
      const vol = peerVolumes[pId] ?? 100
      gNode.gain.value = isDeafened ? 0 : vol / 100
    })
  }, [isDeafened, peerVolumes])

  // ── Enumerate Devices ───────────────────────────────────────────────────────
  useEffect(() => {
    navigator.mediaDevices?.enumerateDevices()
      .then(devices => {
        setMicDevices(devices.filter(d => d.kind === "audioinput"))
      })
      .catch(() => {})
  }, [])

  // ── Mic Testing VU Loop in Settings ─────────────────────────────────────────
  const startMicTest = async () => {
    try {
      if (testStreamRef.current) {
        testStreamRef.current.getTracks().forEach(t => t.stop())
      }
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: selectedMic && selectedMic !== "default" ? { ideal: selectedMic } : undefined,
            echoCancellation,
            noiseSuppression,
            autoGainControl,
          }
        })
      } catch (err: any) {
        if (err?.name === "OverconstrainedError") {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } else {
          throw err
        }
      }
      testStreamRef.current = stream
      const ctx = audioCtxRef.current || new (window.AudioContext || (window as any).webkitAudioContext)()
      audioCtxRef.current = ctx
      if (ctx.state === "suspended") await ctx.resume()

      const analyser = createAnalyser(stream, ctx)
      testAnalyserRef.current = analyser
      setIsTestingMic(true)

      const checkLoop = () => {
        if (!testAnalyserRef.current) return
        setTestMicLevel(getLevel(testAnalyserRef.current))
        requestAnimationFrame(checkLoop)
      }
      requestAnimationFrame(checkLoop)
    } catch {
      setIsTestingMic(false)
    }
  }

  const stopMicTest = () => {
    testStreamRef.current?.getTracks().forEach(t => t.stop())
    testStreamRef.current = null
    testAnalyserRef.current = null
    setIsTestingMic(false)
    setTestMicLevel(0)
  }

  // ── Join Voice Room via gRPC ────────────────────────────────────────────────
  const handleJoin = async (channel = activeChannel) => {
    if (joiningRef.current) return
    joiningRef.current = true
    activeChannelRef.current = channel
    setStatus("connecting")
    setErrorMsg(null)
    stopMicTest()

    try {
      const ctx = audioCtxRef.current && audioCtxRef.current.state !== "closed"
        ? audioCtxRef.current
        : new (window.AudioContext || (window as any).webkitAudioContext)()
      audioCtxRef.current = ctx
      if (ctx.state === "suspended") {
        await ctx.resume()
      }

      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: selectedMic && selectedMic !== "default" ? { ideal: selectedMic } : undefined,
            echoCancellation,
            noiseSuppression,
            autoGainControl,
          },
        })
      } catch (err: any) {
        if (err?.name === "OverconstrainedError") {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } else {
          throw err
        }
      }
      localStreamRef.current = stream
      localAnalyser.current = createAnalyser(stream, ctx)

      setIsMuted(false)
      isMutedRef.current = false
      if (isPTT) {
        stream.getAudioTracks().forEach(t => { t.enabled = false })
      }

      // Ensure local tracks are attached to all existing peer connections
      Object.values(peerConns.current).forEach(pc => {
        stream.getTracks().forEach(track => {
          const senders = pc.getSenders()
          if (!senders.some(s => s.track?.id === track.id)) {
            pc.addTrack(track, stream)
          }
        })
      })

      joinedRef.current = true
      setJoined(true)

      // Join Voice Room via gRPC Gateway
      try {
        const res = await fetch("/api/arena/voice-fastapi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "join",
            roomId: channel.id,
            peerId: myPeerId,
            userId: user.id,
            name: user.name,
            avatar: user.avatar,
            rank: user.arenaRank || "Unranked",
            isMuted: false,
          }),
        })
        const data = await res.json()
        if (data.success && Array.isArray(data.peers)) {
          setPeers(data.peers.map((u: any) => ({
            id: u.id,
            userId: u.userId,
            name: u.name,
            avatar: u.avatar || `https://api.dicebear.com/8.x/initials/svg?seed=${encodeURIComponent(u.name || "S")}`,
            rank: u.rank || "Unranked",
            isMuted: Boolean(u.isMuted),
            iceState: peerConns.current[u.id]?.iceConnectionState,
          })))

          // Deterministic WebRTC negotiation with each existing peer in room
          for (const p of data.peers) {
            if (p?.id && p.id !== myPeerId) {
              ensurePeerConnection(p.id)
            }
          }
        }
      } catch (err) {
        console.warn("[Voice gRPC] Join error:", err)
      }

      setStatus("connected")
      setErrorMsg(null)
      playSoundEffect("join", audioCtxRef.current)
      fetchRoomMeta()
    } catch (err: any) {
      joinedRef.current = false
      setJoined(false)
      const msg =
        err?.name === "NotAllowedError" ? "Microphone permission denied. Allow mic access in your browser." :
        err?.name === "NotFoundError"   ? "No microphone found. Please plug in or connect a microphone." :
                                          "Could not initialize audio device. Please check settings."
      setErrorMsg(msg)
      setStatus(err?.name === "NotAllowedError" ? "permission-denied" : "no-device")
    } finally {
      joiningRef.current = false
    }
  }

  // ── Leave Voice Room via gRPC ───────────────────────────────────────────────
  const handleLeave = useCallback(async () => {
    joinedRef.current = false
    cancelAnimationFrame(animFrameRef.current)
    if (pingIntervalRef.current) clearInterval(pingIntervalRef.current)
    eventSourceRef.current?.close()
    eventSourceRef.current = null
    sseConnectedRef.current = false

    Object.values(iceRestartTimers.current).forEach(t => clearTimeout(t))
    iceRestartTimers.current = {}
    makingOfferRef.current = {}

    playSoundEffect("leave", audioCtxRef.current)

    localStreamRef.current?.getTracks().forEach(t => t.stop())
    localStreamRef.current = null
    localAnalyser.current = null

    Object.values(peerConns.current).forEach(pc => pc.close())
    peerConns.current = {}
    Object.values(remoteAudios.current).forEach(a => { a.pause(); a.srcObject = null })
    remoteAudios.current = {}
    gainNodes.current = {}
    remoteAnalysers.current = {}
    pendingCandidates.current = {}
    dataChannelsRef.current = {}

    try {
      await fetch("/api/arena/voice-fastapi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "leave",
          peerId: myPeerId,
          roomId: activeChannelRef.current.id,
          userId: user.id,
        }),
      })
    } catch {}

    setPeers([])
    setJoined(false)
    setStatus("idle")
    setIsMuted(false)
    isMutedRef.current = false
    setIsDeafened(false)
    setPttActive(false)
    setSpeakingLevels({})
    setLatency(null)
    setMatchedPartner(null)
    fetchRoomMeta()
  }, [fetchRoomMeta, myPeerId, user.id])

  // ── Toggle Mute ─────────────────────────────────────────────────────────────
  const toggleMute = () => {
    resumeAudioPlayback()
    if (!localStreamRef.current) return
    const next = !isMutedRef.current
    isMutedRef.current = next
    setIsMuted(next)
    localStreamRef.current.getAudioTracks().forEach(t => { t.enabled = !next })

    Object.values(dataChannelsRef.current).forEach(dc => {
      if (dc.readyState === "open") {
        try { dc.send(JSON.stringify({ type: "mute", isMuted: next })) } catch {}
      }
    })

    fetch("/api/arena/voice-fastapi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "peer-state",
        roomId: activeChannelRef.current.id,
        peerId: myPeerId,
        isMuted: next,
      }),
    }).catch(() => {})
    playSoundEffect(next ? "mute" : "unmute", audioCtxRef.current)
  }

  // ── Cancel Random / 1v1 Voice Search ────────────────────────────────────────
  const stopMatchTimers = useCallback(() => {
    if (matchPollRef.current) {
      clearInterval(matchPollRef.current)
      matchPollRef.current = null
    }
    if (matchTimerRef.current) {
      clearInterval(matchTimerRef.current)
      matchTimerRef.current = null
    }
  }, [])

  const cancelVoiceMatch = useCallback(async () => {
    stopMatchTimers()
    setIsMatchingVoice(false)
    setMatchSeconds(0)
    try {
      await fetch("/api/arena/voice-match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", userId: user.id, peerId: myPeerId }),
      })
    } catch {}
  }, [myPeerId, stopMatchTimers, user.id])

  // ── Switch Channel ──────────────────────────────────────────────────────────
  const switchChannel = async (ch: Channel) => {
    if (ch.id === activeChannel.id) return
    if (isMatchingVoice) {
      await cancelVoiceMatch()
    }
    if (joined) {
      await handleLeave()
    }
    setMatchedPartner(null)
    setMatchMode("group")
    setActiveChannel(ch)
    await handleJoin(ch)
  }

  // Clean up mic, connections, and room presence on tab close or component unmount
  useEffect(() => {
    const sendBeaconLeave = () => {
      if (!joinedRef.current) return
      try {
        fetch("/api/arena/voice-fastapi", {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "leave",
            peerId: myPeerId,
            roomId: activeChannelRef.current.id,
            userId: user.id,
          }),
        }).catch(() => {})
      } catch {}
    }

    window.addEventListener("pagehide", sendBeaconLeave)
    return () => {
      window.removeEventListener("pagehide", sendBeaconLeave)
      stopMatchTimers()
      if (joinedRef.current) {
        sendBeaconLeave()
        localStreamRef.current?.getTracks().forEach(t => t.stop())
        localStreamRef.current = null
        Object.values(peerConns.current).forEach(pc => pc.close())
        peerConns.current = {}
        Object.values(remoteAudios.current).forEach(a => { a.pause(); a.srcObject = null })
        remoteAudios.current = {}
        eventSourceRef.current?.close()
        eventSourceRef.current = null
      }
      stopMicTest()
    }
  }, [myPeerId, stopMatchTimers, user.id])

  // ── Start Random / 1v1 Voice Matchmaking ────────────────────────────────────
  const startVoiceMatch = async (mode: VoiceMatchMode, excludeUserId?: string) => {
    setErrorMsg(null)
    stopMatchTimers()
    if (joined) {
      await handleLeave()
    }
    setMatchingMode(mode)
    setMatchMode(mode)
    setMatchedPartner(null)
    setMatchSeconds(0)
    setIsMatchingVoice(true)

    const connectMatchedRoom = async (roomId: string, partner: VoiceMatchPartner) => {
      stopMatchTimers()
      setIsMatchingVoice(false)
      setMatchedPartner(partner)
      const directChannel: Channel = {
        id: roomId,
        name: mode === "1v1" ? `1v1 Voice • ${partner.name}` : `Random Voice • ${partner.name}`,
        desc:
          mode === "1v1"
            ? `Private 1v1 full-duplex HTTP/2 FastAPI voice duel with ${partner.name}`
            : `Live random 1-on-1 HTTP/2 FastAPI voice conversation with ${partner.name}`,
        emoji: mode === "1v1" ? "⚔️" : "🎲",
      }
      setActiveChannel(directChannel)
      await handleJoin(directChannel)
    }

    try {
      const res = await fetch("/api/arena/voice-match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "enqueue",
          mode,
          userId: user.id,
          peerId: myPeerId,
          name: user.name,
          avatar: user.avatar,
          rank: user.arenaRank || "Unranked",
          excludeUserId: excludeUserId || "",
        }),
      })
      const data = await res.json().catch(() => null)
      if (!data?.success) {
        setIsMatchingVoice(false)
        setErrorMsg(data?.error || "Could not start voice matchmaking.")
        return
      }
      if (data.queues) {
        setQueueCounts({
          random: Number(data.queues.random) || 0,
          "1v1": Number(data.queues["1v1"]) || 0,
        })
      }

      if (data.status === "matched" && data.roomId && data.partner) {
        await connectMatchedRoom(data.roomId, data.partner)
        return
      }

      matchTimerRef.current = setInterval(() => {
        setMatchSeconds((s) => s + 1)
      }, 1000)

      let inFlight = false
      matchPollRef.current = setInterval(async () => {
        if (inFlight) return
        inFlight = true
        try {
          const pollRes = await fetch("/api/arena/voice-match", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "poll",
              mode,
              userId: user.id,
              peerId: myPeerId,
              name: user.name,
              avatar: user.avatar,
              rank: user.arenaRank || "Unranked",
            }),
          })
          const pollData = await pollRes.json().catch(() => null)
          if (pollData?.queues) {
            setQueueCounts({
              random: Number(pollData.queues.random) || 0,
              "1v1": Number(pollData.queues["1v1"]) || 0,
            })
          }
          if (pollData?.status === "matched" && pollData.roomId && pollData.partner) {
            await connectMatchedRoom(pollData.roomId, pollData.partner)
          } else if (pollData?.status === "expired") {
            stopMatchTimers()
            setIsMatchingVoice(false)
          }
        } catch {} finally {
          inFlight = false
        }
      }, 1200)
    } catch {
      stopMatchTimers()
      setIsMatchingVoice(false)
      setErrorMsg("Unable to reach voice matchmaking server.")
    }
  }

  // ── Create Custom Voice Room via gRPC ───────────────────────────────────────
  const handleCreateRoom = () => {
    if (!newRoomName.trim()) return
    const id = `custom_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
    const roomObj: Channel = {
      id,
      name: newRoomName.trim(),
      desc: "Student-created custom study room",
      emoji: newRoomEmoji || "🎙️",
      isCustom: true,
      createdBy: user.name,
    }
    fetch("/api/arena/voice-fastapi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create-room", room: roomObj }),
    }).catch(() => {})
    setChannels(prev => [...prev, roomObj])
    setShowCreateModal(false)
    setNewRoomName("")
    if (joined) switchChannel(roomObj)
    else setActiveChannel(roomObj)
  }

  // ── Per-peer Volume Slider ──────────────────────────────────────────────────
  const setPeerVolume = (peerId: string, vol: number) => {
    setPeerVolumes(prev => ({ ...prev, [peerId]: vol }))
    if (remoteAudios.current[peerId]) {
      remoteAudios.current[peerId].volume = isDeafened ? 0 : Math.min(1, Math.max(0, vol / 100))
    }
    if (gainNodes.current[peerId]) {
      gainNodes.current[peerId].gain.value = isDeafened ? 0 : vol / 100
    }
  }

  const latencyColor = latency === null ? "text-white/40" : latency < 75 ? "text-emerald-400" : latency < 180 ? "text-amber-400" : "text-rose-400"

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-5">
      {/* ── Random & 1v1 Voice Matchmaking Quick Connect Bar ───────────────── */}
      <div className="arena-card p-4 sm:p-5 border-2 border-cyan-500/30 bg-gradient-to-r from-indigo-950/60 via-slate-950/90 to-cyan-950/40 rounded-3xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-cyan-500/20 text-cyan-300 border-cyan-400/40 text-[10px] font-black uppercase">
                MULTI-USER HTTP/2 FASTAPI VOICE
              </Badge>
              {matchedPartner && joined && (
                <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-400/40 text-[10px] font-black">
                  LIVE WITH: {matchedPartner.name}
                </Badge>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-black text-white">
              Random User &amp; 1v1 Voice Communication
            </h3>
            <p className="text-xs text-white/60">
              Activate Random or 1v1 mode to pair directly with an online user in a dedicated full-duplex voice room without interrupting other services.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isMatchingVoice ? (
              <div className="flex flex-wrap items-center gap-2 bg-black/55 border border-cyan-400/40 rounded-2xl px-3.5 py-2">
                <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
                <span className="text-xs font-bold text-white">
                  Searching {matchingMode === "1v1" ? "1v1 Partner" : "Random User"} ({matchSeconds}s) • {queueCounts[matchingMode]} in queue
                </span>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={cancelVoiceMatch}
                  className="h-7 px-2.5 text-[11px] font-bold rounded-xl"
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <>
                <Button
                  id="voice-random-btn"
                  onClick={() => startVoiceMatch("random")}
                  className={`h-11 px-4 rounded-2xl font-black text-xs uppercase gap-2 transition-all ${
                    matchMode === "random" && joined
                      ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                      : "bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white shadow-lg shadow-cyan-500/20"
                  }`}
                >
                  <Shuffle className="w-4 h-4" />
                  Random User Voice
                  {queueCounts.random > 0 && (
                    <Badge className="bg-black/35 text-cyan-200 border-none text-[10px] px-1.5">
                      {queueCounts.random}
                    </Badge>
                  )}
                </Button>

                <Button
                  id="voice-1v1-btn"
                  onClick={() => startVoiceMatch("1v1")}
                  className={`h-11 px-4 rounded-2xl font-black text-xs uppercase gap-2 transition-all ${
                    matchMode === "1v1" && joined
                      ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                      : "bg-gradient-to-r from-purple-600 to-rose-600 hover:from-purple-500 hover:to-rose-500 text-white shadow-lg shadow-purple-500/20"
                  }`}
                >
                  <Swords className="w-4 h-4" />
                  1v1 Voice Mode
                  {queueCounts["1v1"] > 0 && (
                    <Badge className="bg-black/35 text-rose-200 border-none text-[10px] px-1.5">
                      {queueCounts["1v1"]}
                    </Badge>
                  )}
                </Button>

                {matchedPartner && joined && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => startVoiceMatch(matchMode === "1v1" ? "1v1" : "random", matchedPartner.userId)}
                    className="h-11 px-3.5 rounded-2xl border-cyan-400/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 font-bold text-xs gap-1.5"
                    title="Connect with next online partner"
                  >
                    <SkipForward className="w-4 h-4" /> Next User
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Top Banner / Channel Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* ── Left: Main Voice Console ──────────────────────────────────────── */}
        <div className="lg:col-span-2 space-y-5">
          <div className="arena-card p-6 flex flex-col items-center justify-center text-center space-y-4 relative overflow-hidden bg-gradient-to-b from-black/60 to-black/90 border-2 border-white/10 rounded-3xl">
            
            {/* Ping / Status Pill */}
            <div className="absolute top-4 right-4 flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${joined ? "bg-emerald-400 animate-pulse" : "bg-white/20"}`} />
              <span className="text-[11px] font-bold text-white/60">
                {joined ? "Online • Low Latency" : "Disconnected"}
              </span>
              {latency !== null && (
                <Badge variant="outline" className={`font-mono text-[10px] font-black border-white/10 ${latencyColor}`}>
                  {latency}ms
                </Badge>
              )}
            </div>

            {/* Glowing Microphone Avatar Icon */}
            <div className={`relative w-24 h-24 rounded-full flex items-center justify-center transition-all duration-300 mt-2
              ${joined 
                ? (speakingLevels[user.id] || 0) > 15
                  ? "bg-emerald-500/20 border-4 border-emerald-400 shadow-[0_0_35px_rgba(52,211,153,0.5)] scale-105"
                  : "bg-emerald-500/10 border-2 border-emerald-500/40"
                : "bg-indigo-500/10 border-2 border-indigo-500/30"
              }`}
            >
              {joined && (speakingLevels[user.id] || 0) > 15 && (
                <span className="absolute inset-0 rounded-full bg-emerald-400/20 animate-ping" />
              )}
              <Mic className={`w-10 h-10 relative z-10 transition-colors ${
                joined ? (isMuted ? "text-rose-400" : "text-emerald-400") : "text-indigo-400"
              }`} />
            </div>

            <div>
              <div className="flex items-center justify-center gap-2 mb-1">
                <span className="text-2xl">{activeChannel.emoji}</span>
                <h3 className="text-2xl sm:text-3xl font-black text-white tracking-wide uppercase">
                  {activeChannel.name}
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-white/60 max-w-md font-medium">
                {activeChannel.desc}
              </p>
              <div className="flex items-center justify-center gap-3 mt-3 text-[11px] font-bold text-white/40 uppercase">
                <span>● WebRTC Full Mesh</span>
                <span>● Opus 48kHz High-Fidelity</span>
                <span>● Multi-User Voice</span>
              </div>
            </div>

            {/* Error Message */}
            {errorMsg && (
              <div className="flex items-start gap-2 bg-rose-500/10 border border-rose-500/30 rounded-2xl p-3.5 text-left w-full max-w-md">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <p className="text-xs text-rose-300 font-medium leading-relaxed">{errorMsg}</p>
              </div>
            )}

            {/* Join / Main Call Controls */}
            {!joined ? (
              <div className="flex flex-col items-center gap-3 w-full max-w-sm pt-2">
                <Button
                  id="voice-join-btn"
                  onClick={() => handleJoin()}
                  disabled={status === "connecting"}
                  className="h-14 w-full bg-indigo-600 hover:bg-indigo-500 text-white font-black text-base uppercase rounded-2xl shadow-xl shadow-indigo-600/30 transition-all hover:scale-102"
                >
                  {status === "connecting" ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin mr-2" /> Connecting Audio Stream...
                    </>
                  ) : (
                    <>
                      <PhoneCall className="w-5 h-5 mr-2" /> Join {activeChannel.name}
                    </>
                  )}
                </Button>

                <button
                  type="button"
                  onClick={() => setShowSettings(s => !s)}
                  className="flex items-center gap-1.5 text-xs text-white/50 hover:text-white transition-colors py-1"
                >
                  <Sliders className="w-3.5 h-3.5 text-indigo-400" /> Audio & Device Settings
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showSettings ? "rotate-180" : ""}`} />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                {/* Mute Button */}
                <Button
                  id="voice-mute-btn"
                  variant={isMuted ? "destructive" : "outline"}
                  className={`h-12 px-5 rounded-2xl border-white/10 font-bold text-xs uppercase gap-2 transition-all ${
                    !isMuted ? "bg-white/5 text-white hover:bg-white/10 border-white/20" : "bg-rose-600 text-white"
                  }`}
                  onClick={toggleMute}
                  title="Press 'M' to toggle mute"
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-emerald-400" />}
                  <span>{isMuted ? "Unmute (M)" : "Mute (M)"}</span>
                </Button>

                {/* Deafen Button */}
                <Button
                  id="voice-deafen-btn"
                  variant={isDeafened ? "destructive" : "outline"}
                  className={`h-12 px-5 rounded-2xl border-white/10 font-bold text-xs uppercase gap-2 transition-all ${
                    !isDeafened ? "bg-white/5 text-white hover:bg-white/10 border-white/20" : "bg-rose-600 text-white"
                  }`}
                  onClick={() => setIsDeafened(d => !d)}
                  title="Press 'D' to toggle deafen"
                >
                  {isDeafened ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-indigo-400" />}
                  <span>{isDeafened ? "Undeafen (D)" : "Deafen (D)"}</span>
                </Button>

                {/* Push-to-Talk (PTT) Button */}
                {isPTT && (
                  <button
                    id="voice-ptt-btn"
                    onPointerDown={() => {
                      setPttActive(true)
                      localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = true })
                    }}
                    onPointerUp={() => {
                      setPttActive(false)
                      localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = false })
                    }}
                    className={`h-12 px-6 rounded-2xl font-black text-xs uppercase transition-all select-none shadow-lg ${
                      pttActive ? "bg-emerald-600 text-white shadow-emerald-500/40 scale-95" : "bg-white/10 text-white hover:bg-white/20"
                    }`}
                  >
                    {pttActive ? "🔴 TRANSMITTING..." : "🎙 PUSH TO TALK (SPACE)"}
                  </button>
                )}

                {/* Audio Settings Toggle */}
                <Button
                  variant="outline"
                  onClick={() => setShowSettings(s => !s)}
                  className="h-12 w-12 rounded-2xl border-white/15 p-0 bg-white/5 text-white/70 hover:text-white"
                  title="Audio Settings"
                >
                  <Settings className="w-4 h-4" />
                </Button>

                {/* Leave Button */}
                <Button
                  id="voice-leave-btn"
                  variant="destructive"
                  className="h-12 px-6 rounded-2xl font-black text-xs uppercase gap-2 shadow-lg shadow-rose-600/30"
                  onClick={handleLeave}
                >
                  <PhoneOff className="w-4 h-4" /> Disconnect
                </Button>
              </div>
            )}

            {/* Audio Settings Collapsible Panel */}
            {showSettings && (
              <div className="w-full max-w-md bg-black/60 rounded-2xl p-5 space-y-4 text-left border-2 border-white/10 animate-in fade-in duration-300">
                <div className="flex items-center justify-between pb-2 border-b border-white/10">
                  <div className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-indigo-400" /> Audio Device & Filters
                  </div>
                  <button onClick={() => setShowSettings(false)} className="text-white/40 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Mic Device Selector */}
                <div className="space-y-1.5">
                  <label className="text-[10px] text-white/50 uppercase font-bold block">Input Microphone</label>
                  <select
                    className="w-full bg-white/5 border border-white/15 rounded-xl text-white text-xs px-3 py-2.5 outline-none font-medium"
                    value={selectedMic}
                    onChange={e => setSelectedMic(e.target.value)}
                  >
                    <option value="" className="bg-zinc-900 text-white">Default Microphone</option>
                    {micDevices.map(d => (
                      <option key={d.deviceId} value={d.deviceId} className="bg-zinc-900 text-white">
                        {d.label || `Microphone ${d.deviceId.slice(0, 8)}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Mic Test VU Meter */}
                <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-white">Microphone Test VU Meter</span>
                    <Button
                      type="button"
                      size="sm"
                      variant={isTestingMic ? "destructive" : "secondary"}
                      onClick={isTestingMic ? stopMicTest : startMicTest}
                      className="h-7 text-[10px] font-black uppercase px-2.5 rounded-lg"
                    >
                      {isTestingMic ? "Stop Test" : "Test Mic"}
                    </Button>
                  </div>
                  <div className="w-full h-2 bg-black/50 rounded-full overflow-hidden border border-white/10">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500 transition-all duration-75"
                      style={{ width: `${isTestingMic ? testMicLevel : (speakingLevels[user.id] || 0)}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-white/40">Speak into your mic to confirm input activity.</div>
                </div>

                {/* Push to Talk Toggle */}
                <div className="flex items-center justify-between pt-1">
                  <div>
                    <div className="text-xs text-white font-bold">Push-to-Talk (PTT)</div>
                    <div className="text-[10px] text-white/40">Hold Spacebar to transmit audio</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPTT(p => !p)}
                    className={`relative w-11 h-6 rounded-full transition-colors ${isPTT ? "bg-indigo-600" : "bg-white/20"}`}
                  >
                    <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${isPTT ? "left-6" : "left-1"}`} />
                  </button>
                </div>

                {/* Audio Filters Checkboxes */}
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="p-2 rounded-xl bg-white/5 border border-white/5">
                    <div className="text-[10px] font-bold text-white/70">Echo Cancel</div>
                    <div className="text-[9px] text-emerald-400 font-bold mt-0.5">Enabled</div>
                  </div>
                  <div className="p-2 rounded-xl bg-white/5 border border-white/5">
                    <div className="text-[10px] font-bold text-white/70">Noise Filter</div>
                    <div className="text-[9px] text-emerald-400 font-bold mt-0.5">Enabled</div>
                  </div>
                  <div className="p-2 rounded-xl bg-white/5 border border-white/5">
                    <div className="text-[10px] font-bold text-white/70">Auto Gain</div>
                    <div className="text-[9px] text-emerald-400 font-bold mt-0.5">Active</div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ── Multiuser Connected Peer Grid ───────────────────────────────── */}
          {joined && (
            <div className="space-y-4 animate-in fade-in duration-300">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black text-white/70 uppercase tracking-widest flex items-center gap-2">
                  <Users className="w-4 h-4 text-indigo-400" />
                  Active Participants ({peers.length + 1})
                </h3>

                {peers.length === 0 && (
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px] border-indigo-500/30 text-indigo-400 font-bold">
                      Waiting for other students...
                    </Badge>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                {/* Self Card */}
                <PeerCard
                  name={`${user.name} (You)`}
                  avatar={user.avatar}
                  rank={user.arenaRank || "Student"}
                  level={speakingLevels[user.id] || 0}
                  isMuted={isPTT ? !pttActive : isMuted}
                  isDeafened={isDeafened}
                  isSelf
                  volume={100}
                />

                {/* Remote Peers Cards */}
                {peers.map(peer => (
                  <PeerCard
                    key={peer.id}
                    name={peer.name}
                    avatar={peer.avatar}
                    rank={peer.rank}
                    level={speakingLevels[peer.id] || 0}
                    isMuted={peer.isMuted || false}
                    iceState={peer.iceState}
                    volume={peerVolumes[peer.id] ?? 100}
                    onVolumeChange={v => setPeerVolume(peer.id, v)}
                  />
                ))}

                {/* AI Study Partner Card (if enabled or alone) */}
                {aiCompanionEnabled && (
                  <div className="arena-card p-4 flex flex-col items-center text-center relative overflow-hidden bg-gradient-to-b from-indigo-950/40 to-black/60 border border-indigo-500/30 rounded-2xl group">
                    <div className="relative mb-3">
                      <div className="w-14 h-14 rounded-full bg-indigo-600/30 border-2 border-indigo-400 flex items-center justify-center text-indigo-400">
                        <Bot className="w-7 h-7" />
                      </div>
                      <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-black" />
                    </div>
                    <div className="text-white font-bold text-xs truncate w-full">AI Study Bot</div>
                    <div className="text-[9px] text-indigo-400 uppercase font-bold mt-0.5">Automated Coach</div>
                    <Badge className="bg-indigo-500/20 text-indigo-300 border-none text-[8px] uppercase font-bold px-2 py-0.5 mt-2">
                      Active Listening
                    </Badge>
                  </div>
                )}
              </div>

              {/* Solo Helper Banner */}
              {peers.length === 0 && (
                <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-white/60">
                  <div className="flex items-center gap-2.5">
                    <Headphones className="w-5 h-5 text-indigo-400 flex-shrink-0" />
                    <span>You are the only member in this room right now. Invite friends or practice with the AI study partner.</span>
                  </div>
                  <Button
                    size="sm"
                    variant={aiCompanionEnabled ? "destructive" : "secondary"}
                    onClick={() => setAiCompanionEnabled(e => !e)}
                    className="text-xs font-bold rounded-xl h-8 shrink-0"
                  >
                    <Bot className="w-3.5 h-3.5 mr-1" />
                    {aiCompanionEnabled ? "Dismiss AI Bot" : "Invite AI Coach"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Right: Voice Channels Sidebar ───────────────────────────────── */}
        <div className="space-y-4">
          <div className="arena-card p-5 space-y-4 border-2 border-white/10 rounded-3xl bg-black/40">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="text-white font-black text-xs uppercase tracking-widest flex items-center gap-2">
                <Signal className="w-4 h-4 text-indigo-400" /> Voice Channels
              </h3>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowCreateModal(true)}
                className="h-7 px-2 text-[10px] font-black uppercase text-indigo-400 hover:bg-indigo-500/10 rounded-lg gap-1"
              >
                <Plus className="w-3 h-3" /> Create
              </Button>
            </div>

            {/* Channels List */}
            <div className="space-y-2">
              {channels.map(ch => {
                const isActive = joined && ch.id === activeChannel.id
                const isSelected = !joined && ch.id === activeChannel.id
                const count = isActive ? (peers.length + 1) : (channelCounts[ch.id] ?? 0)

                return (
                  <button
                    key={ch.id}
                    id={`channel-${ch.id}`}
                    onClick={() => joined ? switchChannel(ch) : setActiveChannel(ch)}
                    className={`w-full p-3.5 rounded-2xl border text-left transition-all group ${
                      isActive
                        ? "border-emerald-500/50 bg-emerald-500/10 shadow-lg shadow-emerald-500/10"
                        : isSelected
                          ? "border-indigo-500/50 bg-indigo-500/10"
                          : "border-white/5 bg-white/5 hover:border-white/20 hover:bg-white/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xl leading-none flex-shrink-0">{ch.emoji}</span>
                        <div className="min-w-0">
                          <div className="text-white font-bold text-xs flex items-center gap-1.5 truncate">
                            {ch.name}
                            {isActive && <Radio className="w-3 h-3 text-emerald-400 animate-pulse shrink-0" />}
                            {isSelected && <Sparkles className="w-3 h-3 text-indigo-400 shrink-0" />}
                          </div>
                          <div className="text-[10px] text-white/40 mt-0.5 truncate">{ch.desc}</div>
                        </div>
                      </div>

                      <Badge className={`text-[10px] font-black shrink-0 px-2 py-0.5 rounded-lg ${
                        count > 0 
                          ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" 
                          : "bg-white/10 text-white/40 border-none"
                      }`}>
                        <Users className="w-2.5 h-2.5 mr-1" /> {count}
                      </Badge>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Connection Diagnostics Card */}
          <div className="arena-card p-4 space-y-3 border-2 border-white/10 rounded-3xl bg-black/40">
            <h3 className="text-white/60 font-black text-[10px] uppercase tracking-widest">WebRTC Diagnostics</h3>
            <div className="space-y-2 text-xs">
              <InfoRow label="Protocol" value="HTTP/2 + FastAPI + WebRTC" icon={<Wifi className="w-3.5 h-3.5" />} ok />
              <InfoRow
                label="Signaling Gateway"
                value={signalingStatus}
                icon={<Radio className="w-3.5 h-3.5" />}
                ok={signalingOk}
              />
              <InfoRow
                label="Audio Latency"
                value={latency !== null ? `${latency} ms` : "Standby"}
                icon={<Signal className="w-3.5 h-3.5" />}
                ok={latency !== null && latency < 180}
              />
              <InfoRow
                label="Active Peers"
                value={peers.length > 0 ? `${peers.length} student${peers.length > 1 ? "s" : ""}` : "0"}
                icon={<Users className="w-3.5 h-3.5" />}
                ok={peers.length > 0}
              />
              <InfoRow label="STUN / TURN" value="5 Global STUN + Metered TURN" icon={<WifiOff className="w-3.5 h-3.5" />} ok />
            </div>
          </div>

          {/* Shortcut Keys Helper */}
          <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 text-[11px] text-white/50 space-y-1">
            <div className="font-bold uppercase text-white/70 text-[10px]">Keyboard Shortcuts</div>
            <div className="flex justify-between"><span>Toggle Mute</span> <kbd className="px-1.5 py-0.5 bg-black/60 rounded border border-white/20 text-white font-mono">M</kbd></div>
            <div className="flex justify-between"><span>Toggle Deafen</span> <kbd className="px-1.5 py-0.5 bg-black/60 rounded border border-white/20 text-white font-mono">D</kbd></div>
            <div className="flex justify-between"><span>Push to Talk</span> <kbd className="px-1.5 py-0.5 bg-black/60 rounded border border-white/20 text-white font-mono">Space</kbd></div>
          </div>
        </div>
      </div>

      {/* ── Create Custom Room Modal ───────────────────────────────────────── */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-zinc-950 border-2 border-white/20 rounded-3xl p-6 w-full max-w-sm space-y-4 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="text-base font-black text-white uppercase tracking-wider flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-400" /> Create Voice Channel
              </h3>
              <button onClick={() => setShowCreateModal(false)} className="text-white/40 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/60">Channel Icon (Emoji)</label>
                <div className="flex gap-2">
                  {["🎙️", "📚", "💻", "🔥", "⚡", "🧠", "🎯"].map(em => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setNewRoomEmoji(em)}
                      className={`w-9 h-9 rounded-xl border text-base flex items-center justify-center transition-all ${
                        newRoomEmoji === em ? "border-indigo-500 bg-indigo-500/20 scale-105" : "border-white/10 bg-white/5"
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-white/60">Channel Name</label>
                <Input
                  placeholder="e.g. DSA Marathon Room"
                  value={newRoomName}
                  onChange={e => setNewRoomName(e.target.value)}
                  className="h-11 rounded-xl bg-white/5 border-white/15 text-white text-xs"
                  autoFocus
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <Button variant="ghost" onClick={() => setShowCreateModal(false)} className="flex-1 rounded-xl text-xs font-bold">
                Cancel
              </Button>
              <Button onClick={handleCreateRoom} disabled={!newRoomName.trim()} className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black uppercase">
                Create Room
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── PeerCard Subcomponent ────────────────────────────────────────────────────
interface PeerCardProps {
  name: string
  avatar: string
  rank?: string
  level: number
  isMuted: boolean
  isDeafened?: boolean
  isSelf?: boolean
  iceState?: RTCIceConnectionState
  volume: number
  onVolumeChange?: (v: number) => void
}

function PeerCard({
  name,
  avatar,
  rank,
  level,
  isMuted,
  isDeafened,
  isSelf,
  iceState,
  volume,
  onVolumeChange
}: PeerCardProps) {
  const speaking = level > 14
  const qualityDot =
    iceState === "connected" || iceState === "completed" ? "bg-emerald-400" :
    iceState === "checking"                              ? "bg-amber-400" :
    iceState                                             ? "bg-rose-400" :
    isSelf                                               ? "bg-emerald-400" :
    "bg-white/20"

  return (
    <div className={`arena-card p-4 flex flex-col items-center text-center relative overflow-hidden rounded-2xl border transition-all duration-200 group ${
      speaking && !isMuted 
        ? "border-emerald-500/60 bg-emerald-950/20 shadow-lg shadow-emerald-500/10" 
        : "border-white/10 bg-black/40 hover:border-white/20"
    }`}>
      {/* Avatar Container */}
      <div className="relative mb-3">
        {speaking && !isMuted && (
          <span
            className="absolute inset-0 rounded-full bg-emerald-500/30 border-2 border-emerald-400 animate-ping"
            style={{ transform: `scale(${1 + level / 160})` }}
          />
        )}
        <img
          src={avatar || `https://api.dicebear.com/8.x/initials/svg?seed=${encodeURIComponent(name)}`}
          alt={name}
          className={`w-14 h-14 rounded-full object-cover relative z-10 transition-all border-2 ${
            speaking && !isMuted 
              ? "border-emerald-400 shadow-[0_0_15px_rgba(52,211,153,0.5)]" 
              : "border-white/20"
          }`}
        />
        <span
          className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-black z-20 ${qualityDot}`}
          title={`ICE: ${iceState || (isSelf ? "Self" : "Idle")}`}
        />
      </div>

      {/* Name & Rank */}
      <div className="text-white font-black text-xs truncate w-full">{name}</div>
      {rank && <div className="text-[9px] text-white/40 uppercase font-bold mt-0.5 truncate">{rank}</div>}

      {/* Live Voice Level Visualizer Bar */}
      <div className="w-full h-1.5 bg-white/10 rounded-full mt-2.5 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-75 ${
            isMuted ? "bg-rose-500/50" : "bg-emerald-400"
          }`}
          style={{ width: `${isMuted ? 0 : level}%` }}
        />
      </div>

      {/* Status Badges */}
      <div className="flex gap-1 mt-2.5 flex-wrap justify-center">
        {isMuted && (
          <Badge className="bg-rose-500/20 text-rose-400 border-none text-[8px] uppercase font-bold px-1.5 py-0.5">
            <MicOff className="w-2.5 h-2.5 mr-0.5" /> Muted
          </Badge>
        )}
        {isDeafened && (
          <Badge className="bg-amber-500/20 text-amber-400 border-none text-[8px] uppercase font-bold px-1.5 py-0.5">
            <VolumeX className="w-2.5 h-2.5 mr-0.5" /> Deaf
          </Badge>
        )}
        {!isMuted && speaking && (
          <Badge className="bg-emerald-500/20 text-emerald-400 border-none text-[8px] uppercase font-bold px-1.5 py-0.5">
            Speaking
          </Badge>
        )}
        {!isMuted && !speaking && !isDeafened && (
          <Badge className="bg-white/10 text-white/40 border-none text-[8px] uppercase font-bold px-1.5 py-0.5">
            Idle
          </Badge>
        )}
      </div>

      {/* Individual Peer Volume Slider */}
      {!isSelf && onVolumeChange && (
        <div className="mt-3 w-full pt-2 border-t border-white/5 opacity-80 group-hover:opacity-100 transition-opacity">
          <div className="flex items-center justify-between text-[8px] text-white/50 uppercase font-bold mb-1">
            <span className="flex items-center gap-1"><Volume1 className="w-2.5 h-2.5" /> Volume</span>
            <span>{volume}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={150}
            value={volume}
            onChange={e => onVolumeChange(Number(e.target.value))}
            className="w-full h-1 accent-indigo-500 cursor-pointer"
          />
        </div>
      )}
    </div>
  )
}

// ─── InfoRow Subcomponent ─────────────────────────────────────────────────────
function InfoRow({
  label,
  value,
  icon,
  ok
}: {
  label: string
  value: string
  icon: React.ReactNode
  ok?: boolean
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-1.5 text-white/50">
        {icon}
        <span>{label}</span>
      </div>
      <span className={`font-mono font-bold text-[11px] ${ok ? "text-emerald-400" : "text-white/40"}`}>
        {value}
      </span>
    </div>
  )
}
