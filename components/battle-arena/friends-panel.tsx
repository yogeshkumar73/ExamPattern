"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Users, UserPlus, UserMinus, Search, Check, X, ShieldAlert, Swords, Loader2,
  Code2, Brain, Calculator, BookOpen, TrendingUp, Shuffle, Palette, Sparkles, CheckCircle2,
  MessageSquare, Send, Lock, Clock, Globe, Eye, Maximize2, Minimize2
} from "lucide-react"
import { VisitProfileModal } from "./visit-profile-modal"
import { InviteFriendsSection } from "@/components/invite-friends-section"
import { syncUserLocationFromBrowser } from "@/lib/client-location"
import type {
  FriendUserSummary,
  UnicastChatMessage,
  DuelChallengeItem,
  FriendActionType,
} from "@/lib/types/social"

function getCountryFlag(code?: string): string {
  if (!code || code.length !== 2) return "🌍";
  try {
    const codePoints = code
      .toUpperCase()
      .split("")
      .map((char) => 127397 + char.charCodeAt(0));
    return String.fromCodePoint(...codePoints);
  } catch {
    return "🌍";
  }
}

interface FriendsPanelProps {
  currentUser: any
  onStartDuel?: (friend: any) => void
}

const DUEL_MODES = [
  { id: 'color', label: 'Color Match Battle', icon: Palette, color: 'text-rose-400', border: 'border-rose-500/30', bg: 'bg-rose-500/10' },
  { id: 'math', label: 'Math Battle', icon: Calculator, color: 'text-emerald-400', border: 'border-emerald-500/30', bg: 'bg-emerald-500/10' },
  { id: 'coding', label: 'Coding Battle', icon: Code2, color: 'text-blue-400', border: 'border-blue-500/30', bg: 'bg-blue-500/10' },
  { id: 'puzzle', label: 'Puzzle Battle', icon: Brain, color: 'text-purple-400', border: 'border-purple-500/30', bg: 'bg-purple-500/10' },
  { id: 'gk', label: 'GK Battle', icon: BookOpen, color: 'text-amber-400', border: 'border-amber-500/30', bg: 'bg-amber-500/10' },
  { id: 'prediction', label: 'Prediction Game', icon: TrendingUp, color: 'text-pink-400', border: 'border-pink-500/30', bg: 'bg-pink-500/10' },
  { id: 'mixed', label: 'Mixed Mode', icon: Shuffle, color: 'text-orange-400', border: 'border-orange-500/30', bg: 'bg-orange-500/10' },
]

const DUEL_DIFFICULTIES = [
  { id: 'beginner', label: 'Beginner', dot: 'bg-emerald-400' },
  { id: 'intermediate', label: 'Intermediate', dot: 'bg-blue-400' },
  { id: 'advanced', label: 'Advanced', dot: 'bg-purple-400' },
  { id: 'expert', label: 'Expert', dot: 'bg-yellow-400' },
  { id: 'master', label: 'Master', dot: 'bg-orange-400' },
  { id: 'grandmaster', label: 'Grandmaster', dot: 'bg-rose-500' },
]

export function FriendsPanel({ currentUser, onStartDuel }: FriendsPanelProps) {
  const [friends, setFriends] = useState<FriendUserSummary[]>([])
  const [requests, setRequests] = useState<FriendUserSummary[]>([])
  const [duelChallenges, setDuelChallenges] = useState<DuelChallengeItem[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<FriendUserSummary[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [challengingFriendId, setChallengingFriendId] = useState<string | null>(null)
  const [challengeSentFriend, setChallengeSentFriend] = useState<string | null>(null)
  const [targetFriendForDuel, setTargetFriendForDuel] = useState<FriendUserSummary | null>(null)
  const [duelMode, setDuelMode] = useState<string>("color")
  const [duelDifficulty, setDuelDifficulty] = useState<string>("intermediate")
  const [duelSubmitting, setDuelSubmitting] = useState(false)
  const [acceptingDuelId, setAcceptingDuelId] = useState<string | null>(null)

  // 1v1 Duel Waiting Lobby & 1-Minute Expiry state
  const [waitingDuel, setWaitingDuel] = useState<{
    duelId: string
    friend: FriendUserSummary
    mode: string
    difficulty: string
    secondsRemaining: number
    status: "waiting" | "accepted" | "expired"
  } | null>(null)

  // 1-on-1 End-to-End Unicast Chat state
  const [activeChatFriend, setActiveChatFriend] = useState<FriendUserSummary | null>(null)
  const [chatMessages, setChatMessages] = useState<UnicastChatMessage[]>([])
  const [chatInput, setChatInput] = useState("")
  const [chatSending, setChatSending] = useState(false)
  const [chatLoading, setChatLoading] = useState(false)
  const [isChatFullScreen, setIsChatFullScreen] = useState(false)
  const [visitingProfileUser, setVisitingProfileUser] = useState<FriendUserSummary | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const chatInputRef = useRef<HTMLInputElement>(null)
  const currentUserRef = useRef<any>(currentUser)
  currentUserRef.current = currentUser

  const lastChatTimestampRef = useRef<string>("")
  const lastChatMessageIdRef = useRef<string>("")
  const inFlightChatRef = useRef<boolean>(false)
  const lastChatActivityRef = useRef<number>(Date.now())
  const prevChatLengthRef = useRef<number>(0)
  const friendsHashRef = useRef<string>("")
  const inFlightFriendsRef = useRef<boolean>(false)
  const onStartDuelRef = useRef(onStartDuel)
  onStartDuelRef.current = onStartDuel
  const inFlightDuelPollRef = useRef<boolean>(false)
  const expiredDuelSentRef = useRef<string | null>(null)

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior })
  }

  // Sync current user's browser IP location silently once per session (multi-user safe)
  useEffect(() => {
    if (!currentUser?.id && !currentUser?.email) return
    syncUserLocationFromBrowser({
      userId: currentUser.id,
      email: currentUser.email,
      currentIp: currentUser.ip,
      currentCity: currentUser.city,
      currentCountry: currentUser.country,
    }).catch(() => {})
  }, [currentUser?.id, currentUser?.email])

  useEffect(() => {
    if (activeChatFriend) {
      prevChatLengthRef.current = 0
      scrollToBottom('auto')
      const timer = setTimeout(() => {
        chatInputRef.current?.focus()
      }, 150)
      return () => clearTimeout(timer)
    }
  }, [activeChatFriend?._id])

  useEffect(() => {
    if (chatMessages.length > prevChatLengthRef.current) {
      scrollToBottom(prevChatLengthRef.current === 0 ? 'auto' : 'smooth')
    }
    prevChatLengthRef.current = chatMessages.length
  }, [chatMessages.length])

  const fetchUnicastMessages = useCallback(async (friendId: string, incremental = true) => {
    const uid = currentUserRef.current?.id
    if (!uid || !friendId || inFlightChatRef.current) return
    inFlightChatRef.current = true
    try {
      const params = new URLSearchParams({
        userId: uid,
        friendId,
        minimal: '1',
      })
      if (incremental && lastChatTimestampRef.current) {
        params.set('since', lastChatTimestampRef.current)
        if (lastChatMessageIdRef.current) {
          params.set('afterId', lastChatMessageIdRef.current)
        }
      }

      const res = await fetch(`/api/arena/unicast-chat?${params.toString()}`)
      if (!res.ok) return
      const data = await res.json()
      if (!Array.isArray(data.messages)) return

      const incoming: UnicastChatMessage[] = data.messages
      if (incoming.length === 0) return

      lastChatActivityRef.current = Date.now()
      const lastItem = incoming[incoming.length - 1]
      if (lastItem?.timestamp) lastChatTimestampRef.current = lastItem.timestamp
      if (lastItem?.id) lastChatMessageIdRef.current = lastItem.id

      if (!incremental) {
        setChatMessages(incoming)
      } else {
        setChatMessages(prev => {
          const existingIds = new Set(prev.map(m => m.id))
          const fresh = incoming.filter(m => !existingIds.has(m.id))
          if (fresh.length === 0) return prev
          // Drop matching optimistic placeholders once server message arrives
          const cleanedPrev = prev.filter(
            m =>
              !m.id.startsWith('opt-') ||
              !fresh.some(f => f.senderId === m.senderId && f.message === m.message)
          )
          return [...cleanedPrev, ...fresh]
        })
      }
    } catch (_) {
    } finally {
      inFlightChatRef.current = false
    }
  }, [])

  const handleOpenUnicastChat = useCallback((friend: FriendUserSummary) => {
    lastChatTimestampRef.current = ""
    lastChatMessageIdRef.current = ""
    lastChatActivityRef.current = Date.now()
    prevChatLengthRef.current = 0
    setActiveChatFriend(friend)
    setChatMessages([])
    setChatLoading(true)
    fetchUnicastMessages(friend._id, false).finally(() => setChatLoading(false))
  }, [fetchUnicastMessages])

  // Listen for direct chat opening requested from other tabs or VisitProfileModal
  useEffect(() => {
    const handleNavDetail = (e: any) => {
      const chatTarget = e.detail?.openChatWith
      if (chatTarget) {
        handleOpenUnicastChat(chatTarget)
      }
    }
    window.addEventListener('arena-navigate', handleNavDetail)
    window.addEventListener('open-unicast-chat', handleNavDetail)
    return () => {
      window.removeEventListener('arena-navigate', handleNavDetail)
      window.removeEventListener('open-unicast-chat', handleNavDetail)
    }
  }, [handleOpenUnicastChat])

  const handleSendUnicastMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!chatInput.trim() || !activeChatFriend?._id || !currentUser?.id) return
    const text = chatInput.trim()
    setChatInput("")
    setChatSending(true)
    lastChatActivityRef.current = Date.now()
    setTimeout(() => {
      scrollToBottom('smooth')
      chatInputRef.current?.focus()
    }, 50)

    const optimisticMsg: UnicastChatMessage = {
      id: `opt-${Date.now()}`,
      senderId: currentUser.id,
      recipientId: activeChatFriend._id,
      senderName: currentUser.name || "Student",
      senderAvatar: currentUser.photoUrl || currentUser.avatar || "",
      recipientName: activeChatFriend.name,
      message: text,
      timestamp: new Date().toISOString(),
    }
    setChatMessages(prev => [...prev, optimisticMsg])

    try {
      const res = await fetch("/api/arena/unicast-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          senderId: currentUser.id,
          recipientId: activeChatFriend._id,
          senderName: currentUser.name || "Student",
          senderAvatar: currentUser.photoUrl || currentUser.avatar || "",
          recipientName: activeChatFriend.name,
          message: text,
        }),
      })
      const data = await res.json()
      if (data.success && data.message) {
        if (data.message.timestamp) lastChatTimestampRef.current = data.message.timestamp
        if (data.message.id) lastChatMessageIdRef.current = data.message.id
        setChatMessages(prev => prev.map(m => (m.id === optimisticMsg.id ? data.message : m)))
      }
    } catch (_) {}
    setChatSending(false)
  }

  // Adaptive low-latency incremental chat sync (1s active, 2.5s warm, 5s idle, paused when hidden)
  useEffect(() => {
    if (!activeChatFriend?._id || !currentUser?.id) return

    let cancelled = false
    let timerId: ReturnType<typeof setTimeout> | null = null

    const getAdaptiveDelay = () => {
      const idleMs = Date.now() - lastChatActivityRef.current
      if (idleMs < 20_000) return 1000
      if (idleMs < 60_000) return 2500
      return 5000
    }

    const scheduleNext = () => {
      if (cancelled) return
      timerId = setTimeout(async () => {
        if (cancelled) return
        if (typeof document === "undefined" || document.visibilityState === "visible") {
          await fetchUnicastMessages(activeChatFriend._id, true)
        }
        scheduleNext()
      }, getAdaptiveDelay())
    }

    const handleVisibilityResume = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        lastChatActivityRef.current = Date.now()
        fetchUnicastMessages(activeChatFriend._id, true)
      }
    }

    scheduleNext()
    window.addEventListener("visibilitychange", handleVisibilityResume)
    window.addEventListener("focus", handleVisibilityResume)

    return () => {
      cancelled = true
      if (timerId) clearTimeout(timerId)
      window.removeEventListener("visibilitychange", handleVisibilityResume)
      window.removeEventListener("focus", handleVisibilityResume)
    }
  }, [activeChatFriend?._id, currentUser?.id, fetchUnicastMessages])

  const handleClearUnicastChat = async () => {
    if (!activeChatFriend?._id || !currentUser?.id) return
    if (!confirm(`Clear all personal chat messages with ${activeChatFriend.name}?`)) return
    try {
      await fetch(`/api/arena/unicast-chat?userId=${encodeURIComponent(currentUser.id)}&friendId=${encodeURIComponent(activeChatFriend._id)}`, {
        method: "DELETE",
      })
      lastChatTimestampRef.current = ""
      lastChatMessageIdRef.current = ""
      prevChatLengthRef.current = 0
      setChatMessages([])
    } catch (_) {}
  }

  // Manage 1-minute countdown & live opponent join polling
  useEffect(() => {
    if (!waitingDuel || waitingDuel.status !== "waiting") return

    const activeDuelId = waitingDuel.duelId
    const activeFriend = waitingDuel.friend
    const activeMode = waitingDuel.mode
    const activeDifficulty = waitingDuel.difficulty
    const uid = currentUserRef.current?.id || currentUserRef.current?._id
    let cancelled = false

    const timer = setInterval(() => {
      setWaitingDuel((prev) => {
        if (!prev || prev.status !== "waiting") return prev
        if (prev.secondsRemaining <= 1) {
          return { ...prev, secondsRemaining: 0, status: "expired" }
        }
        return { ...prev, secondsRemaining: prev.secondsRemaining - 1 }
      })
    }, 1000)

    const pollInterval = setInterval(async () => {
      if (cancelled || !activeDuelId || !uid || inFlightDuelPollRef.current) return
      inFlightDuelPollRef.current = true
      try {
        const res = await fetch(`/api/arena/duel?duelId=${encodeURIComponent(activeDuelId)}&userId=${encodeURIComponent(uid)}`)
        const data = await res.json()
        if (cancelled) return
        if (data.status === "playing" || (data.opponent && (data.opponent.status === "ready" || data.opponent.status === "playing"))) {
          setWaitingDuel((prev) => (prev ? { ...prev, status: "accepted" } : null))
          clearInterval(pollInterval)
          clearInterval(timer)
          setTimeout(() => {
            if (onStartDuelRef.current) {
              onStartDuelRef.current({
                ...activeFriend,
                id: (activeFriend as any).id || activeFriend._id,
                mode: activeMode,
                difficulty: activeDifficulty,
                duelId: activeDuelId,
              })
            }
            setWaitingDuel(null)
          }, 1200)
        } else if (data.status === "expired") {
          setWaitingDuel((prev) => (prev ? { ...prev, secondsRemaining: 0, status: "expired" } : null))
          clearInterval(pollInterval)
          clearInterval(timer)
        }
      } catch (_) {
      } finally {
        inFlightDuelPollRef.current = false
      }
    }, 1500)

    return () => {
      cancelled = true
      inFlightDuelPollRef.current = false
      clearInterval(timer)
      clearInterval(pollInterval)
    }
  }, [waitingDuel?.duelId, waitingDuel?.status])

  // Notify backend once when waiting duel transitions to expired
  useEffect(() => {
    const uid = currentUserRef.current?.id || currentUserRef.current?._id
    if (!waitingDuel || waitingDuel.status !== "expired" || !uid) return
    if (expiredDuelSentRef.current === waitingDuel.duelId) return
    expiredDuelSentRef.current = waitingDuel.duelId

    fetch("/api/arena/duel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "expire",
        duelId: waitingDuel.duelId,
        userId: uid,
      }),
    }).catch(() => {})
  }, [waitingDuel?.duelId, waitingDuel?.status])

  const fetchFriendsAndRequests = useCallback(async (force = false) => {
    const uid = currentUserRef.current?.id || currentUserRef.current?._id || currentUserRef.current?.email
    const email = currentUserRef.current?.email
    if (!uid && !email) {
      setLoading(false)
      return
    }
    if (inFlightFriendsRef.current) return
    inFlightFriendsRef.current = true
    try {
      const params = new URLSearchParams()
      if (uid) params.set("userId", String(uid))
      if (email) params.set("email", String(email))
      if (!force && friendsHashRef.current) params.set("hash", friendsHashRef.current)
      const res = await fetch(`/api/arena/friends?${params.toString()}`)
      const data = await res.json()
      if (data.unchanged) return
      if (data.hash) friendsHashRef.current = data.hash
      if (Array.isArray(data.friends)) setFriends(data.friends)
      if (Array.isArray(data.requests)) setRequests(data.requests)
      if (Array.isArray(data.duelChallenges)) setDuelChallenges(data.duelChallenges)
    } catch (_) {
    } finally {
      inFlightFriendsRef.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const uid = currentUser?.id || currentUser?._id || currentUser?.email
    if (!uid) {
      setLoading(false)
      return
    }
    fetchFriendsAndRequests(true)

    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        fetchFriendsAndRequests(false)
      }
    }, 15000)

    const handleRefresh = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        fetchFriendsAndRequests(true)
      }
    }

    window.addEventListener("visibilitychange", handleRefresh)
    window.addEventListener("friends-updated", handleRefresh)

    return () => {
      clearInterval(timer)
      window.removeEventListener("visibilitychange", handleRefresh)
      window.removeEventListener("friends-updated", handleRefresh)
    }
  }, [currentUser?.id, currentUser?._id, currentUser?.email, fetchFriendsAndRequests])

  const handleSearch = async () => {
    const q = searchQuery.trim()
    if (!q) {
      setSearchResults([])
      setHasSearched(false)
      return
    }
    setSearchLoading(true)
    setHasSearched(true)
    try {
      const uid = currentUser?.id || currentUser?._id || ""
      const res = await fetch(
        `/api/arena/friends?action=search&q=${encodeURIComponent(q)}&userId=${encodeURIComponent(uid)}`
      )
      const data = await res.json()
      if (Array.isArray(data.users)) {
        const filtered = data.users.filter((u: any) => {
          const uId = String(u._id)
          const isMe = Boolean(uid) && uId === String(uid)
          const isFriend = friends.some(f => String(f._id) === uId)
          const isReq = requests.some(r => String(r._id) === uId)
          return !isMe && !isFriend && !isReq
        })
        setSearchResults(filtered)
      } else {
        setSearchResults([])
      }
    } catch (_) {
      setSearchResults([])
    } finally {
      setSearchLoading(false)
    }
  }

  const handleFriendAction = async (action: Extract<FriendActionType, 'request' | 'accept' | 'decline' | 'remove'>, friendId: string) => {
    setActionLoading(friendId)
    try {
      const res = await fetch("/api/arena/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          userId: currentUser.id,
          userName: currentUser.name,
          userEmail: currentUser.email,
          friendId,
        })
      })
      const data = await res.json()
      if (data.success) {
        fetchFriendsAndRequests(true)
        window.dispatchEvent(new CustomEvent("notifications-refresh"))
        // Remove from search results if added
        if (action === 'request') {
          setSearchResults(prev => prev.filter(u => u._id !== friendId))
        }
      } else {
        alert(data.error || "Failed to complete action")
      }
    } catch (_) {}
    setActionLoading(null)
  }

  const handleOpenDuelModal = (friend: any) => {
    setTargetFriendForDuel(friend)
  }

  const handleSendDuelChallenge = async () => {
    if (!currentUser?.id || !targetFriendForDuel?._id) return
    setDuelSubmitting(true)
    const friend = targetFriendForDuel
    const activeDuelId = `duel-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
    const rawAvatar = currentUser.photoUrl || currentUser.avatar || ""
    const safeAvatar = typeof rawAvatar === "string" && rawAvatar.length <= 32000 ? rawAvatar : ""

    try {
      // 1. Initialize room in fast duel sync engine
      await fetch("/api/arena/duel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          duelId: activeDuelId,
          userId: currentUser.id,
          name: currentUser.name || "Student",
          avatar: safeAvatar,
          mode: duelMode,
          difficulty: duelDifficulty,
        }),
      })

      // 2. Send 1v1 challenge notification to opponent
      const res = await fetch("/api/arena/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "challenge",
          userId: currentUser.id,
          friendId: friend._id,
          mode: duelMode,
          difficulty: duelDifficulty,
          duelId: activeDuelId,
        }),
      })
      const data = await res.json()
      if (data.success) {
        setTargetFriendForDuel(null)
        // Enter 1-minute waiting lobby: do NOT start game without opponent!
        setWaitingDuel({
          duelId: activeDuelId,
          friend,
          mode: duelMode,
          difficulty: duelDifficulty,
          secondsRemaining: 60,
          status: "waiting",
        })
      } else {
        alert(data.error || "Failed to send challenge request")
      }
    } catch (err) {
      alert("Failed to send challenge request. Please check connection.")
    } finally {
      setDuelSubmitting(false)
    }
  }

  const handleCancelWaitingDuel = async () => {
    if (!waitingDuel?.duelId || !currentUser?.id) {
      setWaitingDuel(null)
      return
    }
    try {
      await fetch("/api/arena/duel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel",
          duelId: waitingDuel.duelId,
          userId: currentUser.id,
        }),
      })
    } catch (_) {}
    setWaitingDuel(null)
  }

  const handleAcceptDuel = async (challenge: any) => {
    if (!currentUser?.id || acceptingDuelId) return
    const duelId = challenge.duelId || `duel-${Date.now()}`
    const rawAvatar = currentUser.photoUrl || currentUser.avatar || ""
    const safeAvatar = typeof rawAvatar === "string" && rawAvatar.length <= 32000 ? rawAvatar : ""
    setAcceptingDuelId(challenge._id)

    try {
      // Register in synchronized duel engine so challenger's lobby immediately wakes up
      const joinRes = await fetch("/api/arena/duel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join",
          duelId,
          userId: currentUser.id,
          name: currentUser.name || "Student",
          avatar: safeAvatar,
          mode: challenge.mode || "math",
          difficulty: challenge.difficulty || "intermediate",
          status: "playing",
        }),
      })
      const joinData = await joinRes.json().catch(() => ({}))

      await fetch("/api/arena/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "accept_duel",
          userId: currentUser.id,
          friendId: challenge.senderId,
          notificationId: challenge._id,
        }),
      })
      setDuelChallenges(prev => prev.filter(c => c._id !== challenge._id))

      if (joinRes.status === 410 || joinData?.expired) {
        alert(joinData?.error || "This duel challenge has expired.")
        return
      }

      if (onStartDuel) {
        onStartDuel({
          _id: challenge.senderId,
          id: challenge.senderId,
          name: challenge.senderName || challenge.challengerName || "Challenger",
          photoUrl: challenge.senderPhotoUrl || challenge.challengerPhotoUrl,
          mode: challenge.mode || "math",
          difficulty: challenge.difficulty || "intermediate",
          duelId,
        })
      }
    } catch (err) {
      console.error("Error accepting duel:", err)
    } finally {
      setAcceptingDuelId(null)
    }
  }

  const handleDeclineDuel = async (challengeId: string) => {
    try {
      await fetch("/api/arena/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "decline_duel",
          userId: currentUser.id,
          friendId: currentUser.id,
          notificationId: challengeId,
        }),
      })
      setDuelChallenges(prev => prev.filter(c => c._id !== challengeId))
    } catch (err) {
      console.error("Error declining duel:", err)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Left: Friends List */}
      <div className="lg:col-span-2 space-y-4">
        {challengeSentFriend && (
          <div className="p-3 bg-indigo-500/10 border border-indigo-500/30 rounded-xl text-indigo-300 text-xs font-bold flex items-center justify-between animate-in fade-in">
            <span className="flex items-center gap-2">
              <Swords className="w-4 h-4 text-indigo-400" />
              1v1 Duel challenge successfully sent to {challengeSentFriend}!
            </span>
            <button onClick={() => setChallengeSentFriend(null)} className="text-white/40 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center justify-between">
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <Users className="w-6 h-6 text-indigo-400" /> FRIEND LIST
          </h2>
          <span className="text-xs text-white/40 font-bold">{friends.length} friends</span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center p-20">
            <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
          </div>
        ) : friends.length === 0 ? (
          <div className="arena-card p-10 text-center text-white/40 font-medium">
            You haven't added any friends yet. Use the search panel to find classmates!
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {friends.map(friend => (
              <div key={friend._id} className="arena-card p-4 flex items-center justify-between border border-white/5 bg-black/40">
                <div 
                  className="flex items-center gap-3 cursor-pointer group flex-1 mr-2"
                  onClick={() => setVisitingProfileUser(friend)}
                  title={`Click to view ${friend.name}'s profile`}
                >
                  <div className="relative flex-shrink-0">
                    <img
                      src={friend.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(friend.name)}&background=6366f1&color=fff`}
                      alt={friend.name}
                      className="w-11 h-11 rounded-xl object-cover transition-transform group-hover:scale-105"
                    />
                    <div className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-black ${friend.isOnline ? 'bg-green-500' : 'bg-white/20'}`} />
                  </div>
                  <div>
                    <div className="text-white font-bold text-sm flex items-center gap-1.5 group-hover:text-indigo-300 transition-colors">
                      {friend.name}
                      <Badge className="bg-indigo-600/30 text-indigo-300 text-[9px] px-1.5 py-0">Lv.{friend.level || 1}</Badge>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[11px] text-white/40 font-bold">{friend.arenaRank || 'Bronze'}</span>
                      <span className="text-[10px] text-indigo-300 font-semibold flex items-center gap-1">
                        <span>{getCountryFlag(friend.countryCode)}</span>
                        <span>{friend.city ? `${friend.city}, ` : ''}{friend.country || 'Global'}</span>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex gap-1.5 flex-shrink-0">
                  <Button
                    size="sm"
                    className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white min-w-[72px]"
                    onClick={() => handleOpenUnicastChat(friend)}
                  >
                    <MessageSquare className="w-3.5 h-3.5 mr-1" />
                    Chat
                  </Button>
                  <Button
                    size="sm"
                    className="h-8 bg-indigo-600 hover:bg-indigo-700 text-white min-w-[72px]"
                    disabled={challengingFriendId === friend._id}
                    onClick={() => handleOpenDuelModal(friend)}
                  >
                    <Swords className="w-3.5 h-3.5 mr-1" />
                    Duel
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 border-white/10 text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
                    disabled={actionLoading === friend._id}
                    onClick={() => handleFriendAction('remove', friend._id)}
                  >
                    {actionLoading === friend._id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserMinus className="w-3.5 h-3.5" />}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Duel Challenges Section */}
        {duelChallenges.length > 0 && (
          <div className="space-y-3 pt-3">
            <h3 className="text-sm font-black text-rose-400 tracking-widest uppercase flex items-center gap-2">
              <Swords className="w-4 h-4 text-rose-400 animate-pulse" /> INCOMING DUEL CHALLENGES ({duelChallenges.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {duelChallenges.map(chal => (
                <div key={chal._id} className="arena-card p-4 flex items-center justify-between border border-rose-500/30 bg-rose-500/10">
                  <div className="flex items-center gap-3">
                    <img
                      src={chal.senderPhotoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(chal.senderName || 'Player')}&background=f43f5e&color=fff`}
                      alt={chal.senderName}
                      className="w-10 h-10 rounded-xl object-cover"
                    />
                    <div>
                      <div className="text-white font-bold text-sm flex items-center gap-1.5">
                        {chal.senderName || chal.challengerName || 'Student'}
                        <Badge className="bg-rose-500/30 text-rose-300 text-[9px] px-1.5 py-0 font-bold uppercase">Duel</Badge>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                          {(chal.mode || 'math').replace('-', ' ')}
                        </span>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          {chal.difficulty || 'intermediate'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-1.5 flex-shrink-0">
                    <Button
                      size="sm"
                      className="h-8 bg-rose-600 hover:bg-rose-700 text-white font-bold px-3"
                      disabled={acceptingDuelId === chal._id}
                      onClick={() => handleAcceptDuel(chal)}
                    >
                      {acceptingDuelId === chal._id ? (
                        <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                      ) : (
                        <Swords className="w-3.5 h-3.5 mr-1" />
                      )}
                      Fight!
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 border-white/10 text-white/60 hover:text-white hover:bg-white/10"
                      onClick={() => handleDeclineDuel(chal._id)}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Friend Requests Section */}
        {requests.length > 0 && (
          <div className="space-y-3 pt-4">
            <h3 className="text-sm font-black text-white tracking-widest uppercase flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-yellow-400" /> PENDING REQUESTS ({requests.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {requests.map(req => (
                <div key={req._id} className="arena-card p-4 flex items-center justify-between border border-yellow-500/10 bg-yellow-500/5">
                  <div className="flex items-center gap-3">
                    <img
                      src={req.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(req.name)}&background=f59e0b&color=fff`}
                      alt={req.name}
                      className="w-10 h-10 rounded-xl object-cover"
                    />
                    <div>
                      <div className="text-white font-bold text-sm">{req.name}</div>
                      <div className="text-[10px] text-white/40 font-medium">{req.arenaRank} • Level {req.level || 1}</div>
                    </div>
                  </div>

                  <div className="flex gap-1.5 flex-shrink-0">
                    <Button
                      size="sm"
                      className="h-8 bg-green-600 hover:bg-green-700 text-white"
                      disabled={actionLoading === req._id}
                      onClick={() => handleFriendAction('accept', req._id)}
                    >
                      {actionLoading === req._id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-4 h-4" />}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 border-white/10 text-white/60"
                      disabled={actionLoading === req._id}
                      onClick={() => handleFriendAction('decline', req._id)}
                    >
                      {actionLoading === req._id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-4 h-4" />}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: Invite Friends & Search Users */}
      <div className="space-y-4">
        {/* Team Invite Section */}
        <InviteFriendsSection currentUser={currentUser} compact={true} />

        {/* Search Users Panel */}
        <div className="arena-card p-5 space-y-4">
        <h3 className="text-white font-black text-lg flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-indigo-400" /> FIND STUDENTS
        </h3>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Search by name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            className="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <Button className="bg-indigo-600" disabled={searchLoading} onClick={handleSearch}>
            {searchLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          </Button>
        </div>

        <div className="space-y-2 max-h-[350px] overflow-y-auto pr-1">
          {searchLoading ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="w-5 h-5 text-indigo-400 animate-spin" />
            </div>
          ) : (
            <>
              {searchResults.map(u => (
                <div key={u._id} className="p-3 bg-white/5 rounded-xl border border-white/5 flex items-center justify-between">
                  <div 
                    className="flex items-center gap-3 cursor-pointer group flex-1 mr-2"
                    onClick={() => setVisitingProfileUser(u)}
                    title={`Click to view ${u.name}'s profile`}
                  >
                    <img
                      src={u.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(u.name)}&background=6366f1&color=fff`}
                      alt={u.name}
                      className="w-9 h-9 rounded-xl object-cover transition-transform group-hover:scale-105"
                    />
                    <div>
                      <div className="text-white font-bold text-xs group-hover:text-indigo-300 transition-colors">{u.name}</div>
                      <div className="text-[10px] text-white/40">{u.arenaRank || 'Bronze'} • Lv.{u.level || 1}</div>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    className="h-7 bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold"
                    disabled={actionLoading === u._id}
                    onClick={() => handleFriendAction('request', u._id)}
                  >
                    {actionLoading === u._id ? <Loader2 className="w-3 animate-spin" /> : 'Add'}
                  </Button>
                </div>
              ))}
              {hasSearched && searchQuery.trim() && searchResults.length === 0 && (
                <div className="text-center py-6 text-xs text-white/30 font-medium">No new students found.</div>
              )}
            </>
          )}
        </div>
      </div>
      </div>

      {/* Duel Challenge Config Dialog Modal */}
      {targetFriendForDuel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-[#0f111a] border border-indigo-500/30 rounded-2xl p-6 max-w-lg w-full space-y-5 shadow-2xl relative">
            <button
              onClick={() => setTargetFriendForDuel(null)}
              className="absolute top-4 right-4 text-white/40 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-indigo-600 to-rose-600 flex items-center justify-center shadow-lg flex-shrink-0">
                <Swords className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-lg font-black text-white flex items-center gap-2">
                  CHALLENGE TO 1v1 DUEL
                </h3>
                <p className="text-xs text-white/50">
                  Select game mode & difficulty. Opponent <span className="text-indigo-400 font-bold">{targetFriendForDuel.name}</span> will open this exact match!
                </p>
              </div>
            </div>

            {/* Select Game Mode */}
            <div className="space-y-2">
              <label className="text-xs font-black text-white/60 tracking-wider uppercase">Select Game Mode</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {DUEL_MODES.map(m => {
                  const Icon = m.icon
                  const isSelected = duelMode === m.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDuelMode(m.id)}
                      className={`p-2.5 rounded-xl border text-left transition-all flex flex-col gap-1.5 ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-500/20 shadow-md ring-1 ring-indigo-500'
                          : 'border-white/10 bg-white/5 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <Icon className={`w-4 h-4 ${m.color}`} />
                        {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400" />}
                      </div>
                      <span className="text-xs font-bold text-white">{m.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Select Difficulty */}
            <div className="space-y-2">
              <label className="text-xs font-black text-white/60 tracking-wider uppercase">Select Difficulty Level</label>
              <div className="grid grid-cols-3 gap-2">
                {DUEL_DIFFICULTIES.map(d => {
                  const isSelected = duelDifficulty === d.id
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDuelDifficulty(d.id)}
                      className={`p-2 rounded-xl border text-center transition-all flex items-center justify-center gap-2 ${
                        isSelected
                          ? 'border-indigo-500 bg-indigo-500/20 text-white font-black ring-1 ring-indigo-500'
                          : 'border-white/10 bg-white/5 text-white/70 hover:border-white/20'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${d.dot}`} />
                      <span className="text-xs font-bold capitalize">{d.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-3 pt-2">
              <Button
                variant="outline"
                className="flex-1 border-white/10 text-white hover:bg-white/5"
                onClick={() => setTargetFriendForDuel(null)}
              >
                Cancel
              </Button>
              <Button
                className="flex-1 bg-gradient-to-r from-indigo-600 to-rose-600 hover:from-indigo-500 hover:to-rose-500 text-white font-black shadow-lg"
                disabled={duelSubmitting}
                onClick={handleSendDuelChallenge}
              >
                {duelSubmitting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Swords className="w-4 h-4 mr-2" />}
                Launch 1v1 Duel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== WAITING FOR OPPONENT / DUEL LOBBY ==================== */}
      {waitingDuel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-[#0b0e17] border border-indigo-500/40 rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl relative text-center space-y-6">
            {/* Header / Status Badge */}
            <div className="flex items-center justify-between">
              <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1">
                1v1 Private Duel Challenge
              </Badge>
              {waitingDuel.status === "waiting" && (
                <div className="flex items-center gap-1.5 text-xs font-black text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20">
                  <Clock className="w-3.5 h-3.5 animate-pulse" />
                  <span>{waitingDuel.secondsRemaining}s remaining</span>
                </div>
              )}
            </div>

            {/* Central Visual / Radar */}
            <div className="py-2 flex flex-col items-center justify-center">
              <div className="relative">
                <div className={`w-28 h-28 rounded-full border-4 flex items-center justify-center transition-all ${
                  waitingDuel.status === "accepted"
                    ? "border-emerald-500 bg-emerald-500/10 ring-8 ring-emerald-500/20 scale-105"
                    : waitingDuel.status === "expired"
                    ? "border-rose-500 bg-rose-500/10"
                    : "border-indigo-500 bg-indigo-500/10 ring-4 ring-indigo-500/20 animate-pulse"
                }`}>
                  <img
                    src={waitingDuel.friend?.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(waitingDuel.friend?.name || 'Opponent')}&background=6366f1&color=fff`}
                    alt={waitingDuel.friend?.name}
                    className="w-20 h-20 rounded-full object-cover shadow-lg"
                  />
                </div>
                {waitingDuel.status === "waiting" && (
                  <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-indigo-600 border-2 border-black flex items-center justify-center text-white shadow-md">
                    <Swords className="w-4 h-4 animate-bounce" />
                  </div>
                )}
                {waitingDuel.status === "accepted" && (
                  <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-emerald-600 border-2 border-black flex items-center justify-center text-white shadow-md">
                    <Check className="w-4 h-4" />
                  </div>
                )}
                {waitingDuel.status === "expired" && (
                  <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-rose-600 border-2 border-black flex items-center justify-center text-white shadow-md">
                    <X className="w-4 h-4" />
                  </div>
                )}
              </div>

              <div className="mt-4 space-y-1">
                <h3 className="text-lg font-black text-white">
                  {waitingDuel.friend?.name}
                </h3>
                <div className="flex items-center justify-center gap-2 text-xs text-white/50">
                  <span className="capitalize text-indigo-400 font-bold">{waitingDuel.mode} Mode</span>
                  <span>•</span>
                  <span className="capitalize text-emerald-400 font-bold">{waitingDuel.difficulty}</span>
                </div>
              </div>
            </div>

            {/* Status Messages */}
            {waitingDuel.status === "waiting" && (
              <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/5 space-y-2">
                <div className="flex items-center justify-center gap-2 text-xs text-indigo-300 font-bold">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Waiting for {waitingDuel.friend?.name} to accept challenge...</span>
                </div>
                <p className="text-[11px] text-white/40 leading-relaxed">
                  Both combatants will launch into the exact same round simultaneously once accepted. Challenge expires automatically in 1 minute.
                </p>
              </div>
            )}

            {waitingDuel.status === "accepted" && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 space-y-1">
                <div className="text-sm font-black flex items-center justify-center gap-1.5">
                  <Swords className="w-4 h-4" /> Opponent Accepted! Launching Duel...
                </div>
                <p className="text-[11px] text-emerald-400/80">Synchronizing battle room and questions...</p>
              </div>
            )}

            {waitingDuel.status === "expired" && (
              <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 space-y-1">
                <div className="text-sm font-black flex items-center justify-center gap-1.5">
                  <Clock className="w-4 h-4" /> Challenge Expired
                </div>
                <p className="text-[11px] text-white/50">
                  {waitingDuel.friend?.name} did not join within 1 minute. The challenge has been expired.
                </p>
              </div>
            )}

            {/* Duel Rules Summary */}
            <div className="text-left bg-white/[0.02] border border-white/5 rounded-2xl p-3 text-[11px] space-y-1.5 text-white/60">
              <div className="font-black uppercase tracking-wider text-[10px] text-white/40">Duel Challenge Rules</div>
              <div className="flex items-center gap-2">
                <span className="text-indigo-400">🔒</span>
                <span>End-to-End Private 1v1 Room with live synchronized scores.</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-amber-400">⏱️</span>
                <span>Strict 1-minute join window to prevent empty/abandoned games.</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-emerald-400">🏆</span>
                <span>Both players attempt the same questions; winner gets +XP.</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="pt-1">
              {waitingDuel.status === "waiting" ? (
                <Button
                  variant="outline"
                  onClick={handleCancelWaitingDuel}
                  className="w-full border-white/10 hover:border-rose-500/40 text-white/70 hover:text-rose-400 hover:bg-rose-500/10 text-xs font-bold h-10 rounded-xl"
                >
                  Cancel Challenge
                </Button>
              ) : (
                <Button
                  onClick={() => setWaitingDuel(null)}
                  className="w-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold h-10 rounded-xl"
                >
                  Close
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 1-on-1 UNICAST CHAT MODAL ==================== */}
      {activeChatFriend && (
        <div className="fixed inset-0 z-50 flex flex-col sm:items-center sm:justify-center sm:p-4 bg-black/90 sm:backdrop-blur-md animate-in fade-in duration-200">
          <div
            className={`bg-[#0b0d14] flex flex-col shadow-2xl relative transition-all duration-200 overflow-hidden ${
              isChatFullScreen
                ? "fixed inset-0 z-50 h-[100dvh] w-full rounded-none border-0"
                : "h-[100dvh] w-full rounded-none border-0 sm:border-2 sm:border-emerald-500/40 sm:rounded-3xl sm:max-w-xl sm:h-[650px] sm:max-h-[90dvh]"
            }`}
          >
            {/* Modal Header */}
            <div className="flex-shrink-0 p-3.5 sm:p-4 bg-white/[0.03] border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div className="relative flex-shrink-0">
                  <img
                    src={activeChatFriend.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(activeChatFriend.name)}&background=10b981&color=fff`}
                    alt={activeChatFriend.name}
                    className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl object-cover border border-emerald-500/30"
                  />
                  <div className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-black" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-white font-black text-sm sm:text-base leading-none truncate max-w-[140px] sm:max-w-xs">
                      {activeChatFriend.name}
                    </h3>
                    <Badge className="bg-emerald-500/20 text-emerald-300 text-[9px] sm:text-[10px] font-bold border-emerald-500/30 flex-shrink-0">
                      Unicast 1v1
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2 mt-1 text-[11px] sm:text-xs text-white/50 truncate">
                    <span>{activeChatFriend.arenaRank || 'Bronze'}</span>
                    <span>•</span>
                    <span className="flex items-center gap-1 text-indigo-300 font-semibold truncate">
                      <span>{getCountryFlag(activeChatFriend.countryCode)}</span>
                      <span className="truncate">{activeChatFriend.city ? `${activeChatFriend.city}, ` : ''}{activeChatFriend.country || 'Global'}</span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleClearUnicastChat}
                  className="h-8 border-white/10 text-rose-400 hover:bg-rose-500/10 text-xs px-2 sm:px-2.5 rounded-xl font-bold"
                  title="Clear conversation"
                >
                  Clear
                </Button>
                {/* Fullscreen / Window Toggle Button */}
                <button
                  type="button"
                  onClick={() => setIsChatFullScreen(!isChatFullScreen)}
                  className="hidden sm:flex w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 items-center justify-center text-white/50 hover:text-white transition-colors"
                  title={isChatFullScreen ? "Exit Fullscreen" : "Fullscreen"}
                >
                  {isChatFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveChatFriend(null)}
                  className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-colors"
                  title="Close chat"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Ephemeral 24H Auto-Delete Notice Banner */}
            <div className="flex-shrink-0 px-3 sm:px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/20 flex items-center justify-between text-[10px] sm:text-[11px] text-emerald-300">
              <div className="flex items-center gap-1.5 min-w-0">
                <Lock className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                <span className="truncate">End-to-End Private Chat: Connected via mutual friend acceptance.</span>
              </div>
              <div className="flex items-center gap-1 text-amber-300 font-bold bg-amber-500/15 px-2 py-0.5 rounded-full border border-amber-500/30 flex-shrink-0 ml-2">
                <Clock className="w-3 h-3" />
                <span>Deletes in 24h</span>
              </div>
            </div>

            {/* Chat Messages Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3 overscroll-contain">
              {chatLoading ? (
                <div className="flex items-center justify-center h-full">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                </div>
              ) : chatMessages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center p-6 space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                    <MessageSquare className="w-7 h-7" />
                  </div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Start your conversation with {activeChatFriend.name}</h4>
                    <p className="text-white/40 text-xs mt-1 max-w-xs">
                      Say hello! Messages in this private unicast room are stored temporarily and automatically purged after 24 hours.
                    </p>
                  </div>
                </div>
              ) : (
                chatMessages.map((msg, index) => {
                  const isMe = msg.senderId === currentUser?.id
                  return (
                    <div
                      key={msg.id || index}
                      className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} space-y-1`}
                    >
                      <div className="flex items-center gap-1 text-[10px] text-white/40 px-1">
                        <span>{isMe ? 'You' : msg.senderName}</span>
                        <span>•</span>
                        <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      <div
                        className={`max-w-[85%] sm:max-w-[80%] rounded-2xl px-3.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-medium shadow-md ${
                          isMe
                            ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-br-none'
                            : 'bg-white/10 text-white border border-white/10 rounded-bl-none'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{msg.message}</p>
                      </div>
                    </div>
                  )
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Message Input Footer - FIXED & ALWAYS VISIBLE */}
            <form
              onSubmit={handleSendUnicastMessage}
              className="flex-shrink-0 sticky bottom-0 z-10 p-2 sm:p-3 bg-[#0b0d14] border-t border-white/10 flex items-center gap-2 pb-safe"
            >
              <input
                ref={chatInputRef}
                type="text"
                autoComplete="off"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`Message ${activeChatFriend.name} (auto-deletes in 24h)...`}
                className="flex-1 bg-white/5 border border-white/10 rounded-xl px-3.5 sm:px-4 py-2.5 text-xs sm:text-sm text-white placeholder-white/30 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              />
              <Button
                type="submit"
                disabled={chatSending || !chatInput.trim()}
                className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl h-10 px-3.5 sm:px-4 font-bold gap-1.5 flex-shrink-0 shadow-lg shadow-emerald-600/20"
              >
                {chatSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span className="hidden sm:inline">Send</span>
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Visit Student Profile Modal */}
      <VisitProfileModal
        user={visitingProfileUser}
        currentUser={currentUser}
        isOpen={!!visitingProfileUser}
        onClose={() => setVisitingProfileUser(null)}
        onStartChat={(u) => handleOpenUnicastChat(u)}
        onStartDuel={(u) => handleOpenDuelModal(u)}
      />
    </div>
  )
}
