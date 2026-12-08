"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Mic, MicOff, PhoneCall, PhoneOff, Radio, Volume2, VolumeX } from "lucide-react"

interface Arena3DVoiceBarProps {
  roomId: string
  team?: string
  teamMode?: "ffa" | "team"
  user: { id: string; name: string; avatar?: string }
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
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
  iceCandidatePoolSize: 6,
  bundlePolicy: "max-bundle",
  rtcpMuxPolicy: "require",
}

export function Arena3DVoiceBar({ roomId, team = "solo", teamMode = "ffa", user }: Arena3DVoiceBarProps) {
  const [joined, setJoined] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [isDeafened, setIsDeafened] = useState(false)
  const [voiceScope, setVoiceScope] = useState<"room" | "team">("room")
  const [peerCount, setPeerCount] = useState(0)
  const [statusText, setStatusText] = useState("Voice Off")

  const peerIdRef = useRef(`v3d_${user.id}_${Math.random().toString(36).slice(2, 7)}`)
  const localStreamRef = useRef<MediaStream | null>(null)
  const eventSourceRef = useRef<EventSource | null>(null)
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const audiosRef = useRef<Map<string, HTMLAudioElement>>(new Map())
  const pendingRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const makingOfferRef = useRef<Map<string, boolean>>(new Map())
  const iceTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const peerIdsRef = useRef<Set<string>>(new Set())
  const joiningRef = useRef(false)
  const joinedRef = useRef(false)
  const isDeafenedRef = useRef(false)

  useEffect(() => {
    isDeafenedRef.current = isDeafened
  }, [isDeafened])

  const syncPeerIds = useCallback((ids: string[]) => {
    peerIdsRef.current = new Set(ids.filter((id) => id && id !== peerIdRef.current))
    setPeerCount(peerIdsRef.current.size)
  }, [])

  const channelId =
    teamMode === "team" && voiceScope === "team" ? `a3d_voice_${roomId}_${team}` : `a3d_voice_${roomId}`

  const sendSignal = useCallback(
    async (type: string, targetId: string, payload: any) => {
      try {
        await fetch("/api/arena/voice-fastapi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "signal",
            roomId: channelId,
            fromId: peerIdRef.current,
            targetId,
            type,
            payload,
          }),
        })
      } catch {}
    },
    [channelId]
  )

  const cleanupPeer = useCallback((targetId: string) => {
    const t = iceTimersRef.current.get(targetId)
    if (t) clearTimeout(t)
    iceTimersRef.current.delete(targetId)
    makingOfferRef.current.delete(targetId)
    pendingRef.current.delete(targetId)
    const pc = pcsRef.current.get(targetId)
    if (pc) {
      try {
        pc.close()
      } catch {}
      pcsRef.current.delete(targetId)
    }
    const audio = audiosRef.current.get(targetId)
    if (audio) {
      try {
        audio.pause()
        audio.srcObject = null
      } catch {}
      audiosRef.current.delete(targetId)
    }
  }, [])

  const createPC = useCallback(
    (targetId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(targetId)
      if (existing && existing.signalingState !== "closed") return existing

      const pc = new RTCPeerConnection(ICE_SERVERS)
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => pc.addTrack(t, localStreamRef.current!))
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) sendSignal("candidate", targetId, e.candidate.toJSON())
      }

      pc.ontrack = (e) => {
        let a = audiosRef.current.get(targetId)
        if (!a) {
          a = new Audio()
          a.autoplay = true
          a.volume = 1.0
          ;(a as any).playsInline = true
          audiosRef.current.set(targetId, a)
        }
        a.srcObject = e.streams[0] || new MediaStream([e.track])
        a.muted = isDeafenedRef.current
        a.play().catch(() => {})
      }

      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState
        if (state === "connected" || state === "completed") {
          const t = iceTimersRef.current.get(targetId)
          if (t) clearTimeout(t)
          iceTimersRef.current.delete(targetId)
          if (joinedRef.current) setStatusText("Voice Connected")
        } else if (state === "failed" || state === "disconnected") {
          if (!iceTimersRef.current.has(targetId)) {
            const timer = setTimeout(() => {
              iceTimersRef.current.delete(targetId)
              if (pc.signalingState !== "closed") {
                try {
                  pc.restartIce()
                } catch {}
              }
            }, state === "failed" ? 500 : 2800)
            iceTimersRef.current.set(targetId, timer)
          }
        } else if (state === "closed") {
          cleanupPeer(targetId)
        }
      }

      pcsRef.current.set(targetId, pc)
      return pc
    },
    [cleanupPeer, sendSignal]
  )

  const flushCandidates = async (targetId: string, pc: RTCPeerConnection) => {
    const list = pendingRef.current.get(targetId) || []
    pendingRef.current.set(targetId, [])
    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c))
      } catch {}
    }
  }

  const leaveVoice = useCallback(async () => {
    joinedRef.current = false
    joiningRef.current = false
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current)
      pollIntervalRef.current = null
    }
    eventSourceRef.current?.close()
    eventSourceRef.current = null
    localStreamRef.current?.getTracks().forEach((t) => t.stop())
    localStreamRef.current = null
    for (const pid of Array.from(pcsRef.current.keys())) {
      cleanupPeer(pid)
    }
    peerIdsRef.current.clear()
    try {
      await fetch("/api/arena/voice-fastapi", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "leave", roomId: channelId, peerId: peerIdRef.current, userId: user.id }),
      })
    } catch {}
    setJoined(false)
    setPeerCount(0)
    setStatusText("Voice Off")
  }, [channelId, cleanupPeer, user.id])

  const joinVoice = useCallback(async () => {
    if (joiningRef.current || joinedRef.current) return
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setStatusText("Mic Unsupported")
      return
    }

    joiningRef.current = true
    try {
      setStatusText("Connecting...")
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
      } catch (err: any) {
        if (err?.name === "OverconstrainedError") {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } else {
          throw err
        }
      }
      localStreamRef.current = stream

      const res = await fetch("/api/arena/voice-fastapi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join",
          roomId: channelId,
          peerId: peerIdRef.current,
          userId: user.id,
          name: user.name,
          avatar: user.avatar || "",
          isMuted: false,
        }),
      })

      if (!res.ok) {
        stream.getTracks().forEach((t) => t.stop())
        localStreamRef.current = null
        setStatusText("Signal Error")
        joiningRef.current = false
        return
      }

      const data = await res.json().catch(() => null)
      const peers: any[] = data?.peers || []
      syncPeerIds(peers.map((p: any) => p.id))

      const sendOfferTo = async (targetId: string) => {
        if (!targetId || targetId === peerIdRef.current) return
        if (makingOfferRef.current.get(targetId)) return
        const pc = createPC(targetId)
        if (pc.signalingState !== "stable" || pc.remoteDescription) return
        makingOfferRef.current.set(targetId, true)
        try {
          const offer = await pc.createOffer({ offerToReceiveAudio: true })
          await pc.setLocalDescription(offer)
          await sendSignal("offer", targetId, offer)
        } catch {} finally {
          makingOfferRef.current.set(targetId, false)
        }
      }

      const ensureOffer = async (targetId: string) => {
        if (!targetId || targetId === peerIdRef.current) return
        const existing = pcsRef.current.get(targetId)
        if (existing && existing.signalingState !== "closed") return

        if (peerIdRef.current > targetId) {
          await sendOfferTo(targetId)
        } else {
          // Create peer connection ready for remote offer; if none arrives within 3s, politely initiate
          const pc = createPC(targetId)
          setTimeout(() => {
            if (joinedRef.current && pc.signalingState === "stable" && !pc.remoteDescription) {
              sendOfferTo(targetId)
            }
          }, 3000)
        }
      }

      const handleIncomingSignal = async (sig: any) => {
        try {
          if (!sig?.fromId || sig.fromId === peerIdRef.current) return
          const pc = createPC(sig.fromId)
          if (sig.type === "offer") {
            const offerCollision = makingOfferRef.current.get(sig.fromId) || pc.signalingState !== "stable"
            if (offerCollision) {
              if (peerIdRef.current > sig.fromId) return // impolite peer ignores colliding offer
              await pc.setLocalDescription({ type: "rollback" } as RTCSessionDescriptionInit).catch(() => {})
            }
            await pc.setRemoteDescription(new RTCSessionDescription(sig.payload))
            await flushCandidates(sig.fromId, pc)
            const ans = await pc.createAnswer()
            await pc.setLocalDescription(ans)
            await sendSignal("answer", sig.fromId, ans)
          } else if (sig.type === "answer") {
            if (pc.signalingState === "have-local-offer") {
              await pc.setRemoteDescription(new RTCSessionDescription(sig.payload))
              await flushCandidates(sig.fromId, pc)
            }
          } else if (sig.type === "candidate" && sig.payload) {
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(sig.payload)).catch(() => {})
            } else {
              const list = pendingRef.current.get(sig.fromId) || []
              list.push(sig.payload)
              pendingRef.current.set(sig.fromId, list)
            }
          }
        } catch {}
      }

      eventSourceRef.current?.close()
      const es = new EventSource(
        `/api/arena/voice-fastapi?action=stream&roomId=${encodeURIComponent(channelId)}&peerId=${encodeURIComponent(peerIdRef.current)}`
      )
      eventSourceRef.current = es

      es.addEventListener("peers_snapshot", (e: MessageEvent) => {
        try {
          const d = JSON.parse(e.data)
          if (Array.isArray(d.peers)) {
            syncPeerIds(d.peers.map((p: any) => p.id))
            d.peers.forEach((p: any) => ensureOffer(p.id))
          }
        } catch {}
      })
      es.addEventListener("peer_joined", (e: MessageEvent) => {
        try {
          const { peer } = JSON.parse(e.data)
          if (peer?.id && peer.id !== peerIdRef.current) {
            peerIdsRef.current.add(peer.id)
            setPeerCount(peerIdsRef.current.size)
            ensureOffer(peer.id)
          }
        } catch {}
      })
      es.addEventListener("peer_left", (e: MessageEvent) => {
        try {
          const { peerId } = JSON.parse(e.data)
          if (peerId) {
            peerIdsRef.current.delete(peerId)
            setPeerCount(peerIdsRef.current.size)
            cleanupPeer(peerId)
          }
        } catch {}
      })
      es.addEventListener("signal", async (e: MessageEvent) => {
        try {
          await handleIncomingSignal(JSON.parse(e.data))
        } catch {}
      })

      joinedRef.current = true
      setJoined(true)
      setStatusText(peers.length > 0 ? "Voice Connected" : "Full-Duplex Live")

      for (const p of peers) {
        await ensureOffer(p.id)
      }

      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
      let pollBusy = false
      pollIntervalRef.current = setInterval(async () => {
        if (pollBusy || !joinedRef.current) return
        pollBusy = true
        try {
          const pollRes = await fetch(
            `/api/arena/voice-fastapi?action=poll&roomId=${encodeURIComponent(channelId)}&peerId=${encodeURIComponent(peerIdRef.current)}`
          )
          const pollData = await pollRes.json().catch(() => null)
          if (!pollData?.success) return
          if (Array.isArray(pollData.peers)) {
            syncPeerIds(pollData.peers.map((p: any) => p.id))
            for (const p of pollData.peers) {
              await ensureOffer(p.id)
            }
          }
          if (Array.isArray(pollData.signals)) {
            for (const sig of pollData.signals) {
              await handleIncomingSignal(sig)
            }
          }
        } catch {} finally {
          pollBusy = false
        }
      }, 1500)
    } catch (err: any) {
      localStreamRef.current?.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
      const denied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError"
      setStatusText(denied ? "Mic Denied" : "No Mic Found")
    } finally {
      joiningRef.current = false
    }
  }, [channelId, cleanupPeer, createPC, sendSignal, syncPeerIds, user.avatar, user.id, user.name])

  useEffect(() => {
    if (!joined) return
    const resume = () => {
      audiosRef.current.forEach((a) => {
        if (a.paused && a.srcObject) a.play().catch(() => {})
      })
    }
    window.addEventListener("pointerdown", resume, { passive: true })
    return () => window.removeEventListener("pointerdown", resume)
  }, [joined])

  useEffect(() => {
    return () => {
      leaveVoice()
    }
  }, [leaveVoice])

  const toggleMute = () => {
    const next = !isMuted
    setIsMuted(next)
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next
    })
    fetch("/api/arena/voice-fastapi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "peer-state",
        roomId: channelId,
        peerId: peerIdRef.current,
        isMuted: next,
      }),
    }).catch(() => {})
  }

  const toggleDeafen = () => {
    const next = !isDeafened
    setIsDeafened(next)
    audiosRef.current.forEach((a) => {
      a.muted = next
    })
  }

  return (
    <div
      className="pointer-events-auto flex items-center gap-1.5 bg-black/75 border border-cyan-500/35 backdrop-blur-md rounded-xl px-2.5 py-1.5 text-[11px]"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <Radio className={`w-3.5 h-3.5 ${joined ? "text-emerald-400 animate-pulse" : "text-white/40"}`} />
      <span className="hidden md:inline font-bold text-white/85">{statusText}</span>

      {teamMode === "team" && !joined && (
        <button
          type="button"
          onClick={() => setVoiceScope((s) => (s === "room" ? "team" : "room"))}
          className="px-1.5 py-0.5 rounded bg-white/10 text-cyan-300 font-bold hover:bg-white/20"
          title="Switch between All-Room Voice and Team-Only Voice"
        >
          {voiceScope === "team" ? "Team" : "All"}
        </button>
      )}

      {!joined ? (
        <button
          type="button"
          onClick={joinVoice}
          className="px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black flex items-center gap-1"
        >
          <PhoneCall className="w-3 h-3" /> Voice
        </button>
      ) : (
        <>
          <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px] px-1.5 py-0">
            {peerCount + 1} Live
          </Badge>
          <button
            type="button"
            onClick={toggleMute}
            className={`p-1 rounded-lg ${isMuted ? "bg-rose-600 text-white" : "bg-white/10 text-white hover:bg-white/20"}`}
            title={isMuted ? "Unmute Mic" : "Mute Mic"}
          >
            {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={toggleDeafen}
            className={`p-1 rounded-lg ${isDeafened ? "bg-amber-600 text-white" : "bg-white/10 text-white hover:bg-white/20"}`}
            title={isDeafened ? "Undeafen" : "Deafen Audio"}
          >
            {isDeafened ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={leaveVoice}
            className="p-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white"
            title="Leave Voice"
          >
            <PhoneOff className="w-3.5 h-3.5" />
          </button>
        </>
      )}
    </div>
  )
}
