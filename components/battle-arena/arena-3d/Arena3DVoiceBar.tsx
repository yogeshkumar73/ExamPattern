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
      urls: "turn:openrelay.metered.ca:443?transport=tcp",
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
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
  const peerIdsRef = useRef<Set<string>>(new Set())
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

  const createPC = useCallback(
    (targetId: string): RTCPeerConnection => {
      if (pcsRef.current.has(targetId)) return pcsRef.current.get(targetId)!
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
          ;(a as any).playsInline = true
          audiosRef.current.set(targetId, a)
        }
        a.srcObject = e.streams[0] || new MediaStream([e.track])
        a.muted = isDeafenedRef.current
        a.play().catch(() => {})
      }
      pcsRef.current.set(targetId, pc)
      return pc
    },
    [sendSignal]
  )

  const flushCandidates = async (targetId: string, pc: RTCPeerConnection) => {
    const list = pendingRef.current.get(targetId) || []
    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c))
      } catch {}
    }
    pendingRef.current.set(targetId, [])
  }

  const leaveVoice = useCallback(async () => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current)
      pollIntervalRef.current = null
    }
    eventSourceRef.current?.close()
    eventSourceRef.current = null
    localStreamRef.current?.getTracks().forEach((t) => t.stop())
    localStreamRef.current = null
    pcsRef.current.forEach((pc) => pc.close())
    pcsRef.current.clear()
    audiosRef.current.forEach((a) => {
      a.pause()
      a.srcObject = null
    })
    audiosRef.current.clear()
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
  }, [channelId, user.id])

  const joinVoice = useCallback(async () => {
    try {
      setStatusText("Connecting...")
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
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
      const data = await res.json().catch(() => null)
      const peers: any[] = data?.peers || []
      syncPeerIds(peers.map((p: any) => p.id))

      const ensureOffer = async (targetId: string) => {
        if (!targetId || targetId === peerIdRef.current || pcsRef.current.has(targetId)) return
        const pc = createPC(targetId)
        if (peerIdRef.current > targetId) {
          try {
            const offer = await pc.createOffer({ offerToReceiveAudio: true })
            await pc.setLocalDescription(offer)
            await sendSignal("offer", targetId, offer)
          } catch {}
        }
      }

      const handleIncomingSignal = async (sig: any) => {
        try {
          if (!sig?.fromId || sig.fromId === peerIdRef.current) return
          const pc = createPC(sig.fromId)
          if (sig.type === "offer") {
            if (pc.signalingState !== "stable") {
              if (peerIdRef.current > sig.fromId) return
              await pc.setLocalDescription({ type: "rollback" } as RTCSessionDescriptionInit)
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
          } else if (sig.type === "candidate") {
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
          }
          pcsRef.current.get(peerId)?.close()
          pcsRef.current.delete(peerId)
          audiosRef.current.get(peerId)?.pause()
          audiosRef.current.delete(peerId)
        } catch {}
      })
      es.addEventListener("signal", async (e: MessageEvent) => {
        try {
          await handleIncomingSignal(JSON.parse(e.data))
        } catch {}
      })

      for (const p of peers) {
        await ensureOffer(p.id)
      }

      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
      let pollBusy = false
      pollIntervalRef.current = setInterval(async () => {
        if (pollBusy) return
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
      }, 1800)

      setJoined(true)
      setStatusText("Full-Duplex Live")
    } catch {
      setStatusText("Mic Denied")
    }
  }, [channelId, createPC, sendSignal, syncPeerIds, user.avatar, user.id, user.name])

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
          className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-bold text-cyan-300 hover:bg-white/20"
          title="Switch Voice Channel Scope"
        >
          {voiceScope === "team" ? "Team Ch" : "All Ch"}
        </button>
      )}

      {joined ? (
        <>
          <Badge className="bg-emerald-500/20 text-emerald-300 border-none text-[10px] px-1.5 py-0">
            {peerCount + 1} Live
          </Badge>
          <button
            type="button"
            onClick={toggleMute}
            className={`w-6 h-6 rounded-lg flex items-center justify-center ${
              isMuted ? "bg-rose-500/30 text-rose-300" : "bg-white/10 text-emerald-300"
            }`}
            title={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={toggleDeafen}
            className={`w-6 h-6 rounded-lg flex items-center justify-center ${
              isDeafened ? "bg-amber-500/30 text-amber-300" : "bg-white/10 text-cyan-300"
            }`}
            title={isDeafened ? "Undeafen" : "Deafen"}
          >
            {isDeafened ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={leaveVoice}
            className="w-6 h-6 rounded-lg bg-rose-500/25 text-rose-300 flex items-center justify-center hover:bg-rose-500/40"
            title="Disconnect Voice"
          >
            <PhoneOff className="w-3.5 h-3.5" />
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={joinVoice}
          className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[10px] flex items-center gap-1"
          title="Connect Full-Duplex Multicast Voice"
        >
          <PhoneCall className="w-3 h-3" /> Voice
        </button>
      )}
    </div>
  )
}
