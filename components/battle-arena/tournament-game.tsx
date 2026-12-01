"use client"

import React, { useState, useEffect, useRef, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Swords, CheckCircle, XCircle, Clock, Loader2, Play, Trophy,
  Flame, Sparkles, Terminal, Send, Users, X, Crown, Flag
} from "lucide-react"
import { getStaticQuestions, type ArenaCategory, type ArenaDifficulty } from "@/lib/data/arenaQuestionBank"
import { ColorBallArena } from "./color-ball-arena"
import type {
  TournamentParticipantState,
  TournamentQuestionItem,
  TournamentRoomState,
} from "@/lib/types/tournament"

interface TournamentGameProps {
  tournament: TournamentRoomState | any
  user: any
  onTournamentComplete: (completedTournament: TournamentRoomState | any) => void
  onLeave?: () => void
  onRefreshList?: () => void
}

export function TournamentGame({
  tournament,
  user,
  onTournamentComplete,
  onLeave,
  onRefreshList,
}: TournamentGameProps) {
  const [liveTournament, setLiveTournament] = useState<TournamentRoomState | any>(tournament)
  const [standings, setStandings] = useState<TournamentParticipantState[]>(
    Array.isArray(tournament?.participants) ? tournament.participants : []
  )
  const [matchStarted, setMatchStarted] = useState(tournament?.status === "active")
  const [playerFinished, setPlayerFinished] = useState(false)
  const [waitingForOthers, setWaitingForOthers] = useState(false)
  const [finalizing, setFinalizing] = useState(false)
  const [startingRoom, setStartingRoom] = useState(false)

  const matchDuration = Number(liveTournament?.matchDuration) || 300
  const [timeLeft, setTimeLeft] = useState(matchDuration)

  // Caller-only score tracking (never touches other players' state)
  const [myScore, setMyScore] = useState(0)
  const [correctCount, setCorrectCount] = useState(0)
  const [answeredCount, setAnsweredCount] = useState(0)
  const [userCombo, setUserCombo] = useState(0)

  // Shared synchronized questions
  const [questions, setQuestions] = useState<TournamentQuestionItem[]>(
    Array.isArray(tournament?.questions) && tournament.questions.length > 0 ? tournament.questions : []
  )
  const [currentQ, setCurrentQ] = useState(0)
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null)
  const [codeAnswerInput, setCodeAnswerInput] = useState("")
  const [showResult, setShowResult] = useState(false)
  const [isCorrect, setIsCorrect] = useState(false)
  const [scoreDelta, setScoreDelta] = useState<number | null>(null)
  const [loadingQuestions, setLoadingQuestions] = useState(
    !(Array.isArray(tournament?.questions) && tournament.questions.length > 0)
  )

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const myStatsRef = useRef({ score: 0, correct: 0, answered: 0, total: 10 })
  const completedEmittedRef = useRef(false)

  const tournamentId = liveTournament?._id || tournament?._id
  const isHost = Boolean(user?.id && liveTournament?.createdBy === user.id)

  // Keep synced with incoming tournament prop on change
  useEffect(() => {
    if (!tournament) return
    setLiveTournament(tournament)
    if (Array.isArray(tournament.participants)) {
      setStandings(tournament.participants)
    }
    if (tournament.status === "active") {
      setMatchStarted(true)
    }
    if (Array.isArray(tournament.questions) && tournament.questions.length > 0) {
      setQuestions(tournament.questions)
      setLoadingQuestions(false)
    }
  }, [tournament?._id])

  // Load questions fallback ONLY if the room didn't already carry shared questions
  useEffect(() => {
    if (!liveTournament) return
    if (Array.isArray(liveTournament.questions) && liveTournament.questions.length > 0) {
      setQuestions(liveTournament.questions)
      setLoadingQuestions(false)
      return
    }

    let cancelled = false
    const loadQuestions = async () => {
      setLoadingQuestions(true)
      const targetMode = (liveTournament.mode || "math").toLowerCase() as ArenaCategory
      const targetDiff = (liveTournament.difficulty || "intermediate").toLowerCase() as ArenaDifficulty
      const targetCount = Number(liveTournament.questionsPerMatch) || 10

      try {
        const res = await fetch(
          `/api/arena/questions?mode=${targetMode}&difficulty=${targetDiff}&limit=${targetCount}`
        )
        if (res.ok) {
          const data = await res.json()
          if (!cancelled && Array.isArray(data.questions) && data.questions.length > 0) {
            setQuestions(data.questions)
            setLoadingQuestions(false)
            return
          }
        }
      } catch (_) {}

      const staticList = getStaticQuestions(targetMode, targetDiff, targetCount)
      if (!cancelled) {
        setQuestions(
          staticList.map((q, i) => ({
            _id: `static-${targetMode}-${i}`,
            title: q.title,
            description: q.description,
            options: q.options || [],
            correctAnswer: q.correctAnswer,
            boilerplate: (q as any).boilerplate || "",
            tags: (q as any).tags || [],
            xpReward: q.xpReward || 50,
            pointsReward: q.pointsReward || 100,
          }))
        )
        setLoadingQuestions(false)
      }
    }

    loadQuestions()
    return () => {
      cancelled = true
    }
  }, [liveTournament?._id, liveTournament?.mode, liveTournament?.difficulty])

  // Reset code editor text when advancing question
  useEffect(() => {
    const q = questions[currentQ]
    setCodeAnswerInput(q?.boilerplate || "")
    setShowResult(false)
    setSelectedAnswer(null)
    setScoreDelta(null)
  }, [currentQ, questions])

  useEffect(() => {
    myStatsRef.current = {
      score: myScore,
      correct: correctCount,
      answered: answeredCount,
      total: Math.max(1, questions.length || Number(liveTournament?.questionsPerMatch) || 10),
    }
  }, [myScore, correctCount, answeredCount, questions.length, liveTournament?.questionsPerMatch])

  const emitCompletion = useCallback(
    (snapshot: any) => {
      if (completedEmittedRef.current) return
      completedEmittedRef.current = true
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
      setWaitingForOthers(false)
      setPlayerFinished(true)
      onTournamentComplete(snapshot)
    },
    [onTournamentComplete]
  )

  // Poll live multi-user standings & tournament status (stops automatically once completed)
  useEffect(() => {
    if (!tournamentId) return

    let active = true
    const pollRoom = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      try {
        const param = user?.id ? `&userId=${encodeURIComponent(user.id)}` : ""
        const res = await fetch(`/api/arena/tournaments?id=${encodeURIComponent(tournamentId)}${param}`, {
          cache: "no-store",
        })
        if (res.status === 404) {
          // Room was finished and automatically removed by another finishing player
          if (active && !completedEmittedRef.current) {
            const sorted = [...standings].sort((a, b) => (b.score || 0) - (a.score || 0))
            emitCompletion({
              ...liveTournament,
              status: "finished",
              roomRemoved: true,
              winnerName: sorted[0]?.name || user?.name || "Champion",
              rankings: sorted.map((p, idx) => ({
                rank: idx + 1,
                place: idx + 1,
                userId: p.userId,
                userName: p.name,
                userAvatar: p.avatar,
                finalScore: p.score || 0,
                correctAnswers: p.correctAnswers || 0,
                answeredCount: p.answeredCount || 0,
                accuracy: p.accuracy || 0,
                finished: Boolean(p.finished),
              })),
            })
          }
          return
        }

        if (!res.ok) return
        const data = await res.json()
        if (!active) return
        if (data.tournament) {
          setLiveTournament(data.tournament)
          if (Array.isArray(data.tournament.questions) && data.tournament.questions.length > 0) {
            setQuestions((prev) => (prev.length > 0 ? prev : data.tournament.questions))
            setLoadingQuestions(false)
          }
          if (data.tournament.status === "active") {
            setMatchStarted(true)
          }
          if (data.tournament.status === "finished" || data.tournament.isDestroyed) {
            emitCompletion(data.tournament)
          }
        }
        if (Array.isArray(data.standings)) {
          setStandings(data.standings)
        } else if (Array.isArray(data.tournament?.participants)) {
          setStandings(
            [...data.tournament.participants].sort((a: any, b: any) => (b.score || 0) - (a.score || 0))
          )
        }
      } catch (_) {}
    }

    const intervalMs = matchStarted && !playerFinished ? 3000 : 2500
    const iv = setInterval(pollRoom, intervalMs)
    return () => {
      active = false
      clearInterval(iv)
    }
  }, [tournamentId, user?.id, matchStarted, playerFinished, emitCompletion, liveTournament, standings, user?.name])

  // Countdown timer synced to tournament duration
  useEffect(() => {
    if (!matchStarted || playerFinished) return
    timerRef.current = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          if (timerRef.current) clearInterval(timerRef.current)
          handleFinishMyTurn(true)
          return 0
        }
        return t - 1
      })
    }, 1000)

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
    }
  }, [matchStarted, playerFinished])

  const syncScoreToServer = async (
    newScore: number,
    newCorrect: number,
    newAnswered: number,
    totalQs: number
  ) => {
    if (!tournamentId || !user?.id) return
    const acc = newAnswered > 0 ? Math.round((newCorrect / newAnswered) * 100) : 0
    try {
      const res = await fetch("/api/arena/tournaments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync_score",
          tournamentId,
          userId: user.id,
          score: newScore,
          correctAnswers: newCorrect,
          answeredCount: newAnswered,
          accuracy: acc,
        }),
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data.standings)) {
          setStandings(data.standings)
        }
      }
    } catch (_) {}
  }

  const handleFinishMyTurn = useCallback(
    async (forceComplete = false) => {
      if (finalizing || !tournamentId || !user?.id) return
      setFinalizing(true)
      setPlayerFinished(true)
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }

      const { score, correct, answered } = myStatsRef.current
      const acc = answered > 0 ? Math.round((correct / answered) * 100) : 0

      try {
        const res = await fetch("/api/arena/tournaments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "finish_player",
            tournamentId,
            userId: user.id,
            score,
            correctAnswers: correct,
            answeredCount: answered,
            accuracy: acc,
            forceComplete,
          }),
        })
        const data = await res.json()
        if (data.standings) setStandings(data.standings)
        if (data.completed || data.roomRemoved || data.alreadyRemoved) {
          emitCompletion(
            data.tournament || {
              ...liveTournament,
              status: "finished",
              roomRemoved: true,
              rankings: data.rankings || [],
              winnerName: data.winner?.userName || data.rankings?.[0]?.userName,
            }
          )
        } else {
          setWaitingForOthers(true)
        }
      } catch (err) {
        console.error("Failed to submit final tournament score:", err)
      } finally {
        setFinalizing(false)
      }
    },
    [finalizing, tournamentId, user?.id, emitCompletion, liveTournament]
  )

  const handleHostStartNow = async (withBots = false) => {
    if (!tournamentId || !user?.id) return
    setStartingRoom(true)
    try {
      const res = await fetch("/api/arena/tournaments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: withBots ? "fill_bots" : "start_tournament",
          tournamentId,
          userId: user.id,
        }),
      })
      const data = await res.json()
      if (data.success && data.tournament) {
        setLiveTournament(data.tournament)
        setStandings(data.tournament.participants || [])
        if (Array.isArray(data.tournament.questions) && data.tournament.questions.length > 0) {
          setQuestions(data.tournament.questions)
          setLoadingQuestions(false)
        }
        setMatchStarted(true)
        onRefreshList?.()
      } else {
        alert(data.error || "Unable to start tournament")
      }
    } catch (_) {
      alert("Network error starting tournament")
    } finally {
      setStartingRoom(false)
    }
  }

  const handleAnswer = (answer: string) => {
    if (showResult || playerFinished) return
    const q = questions[currentQ]
    if (!q) return

    setSelectedAnswer(answer)
    setShowResult(true)

    const normalizedAns = String(answer || "").trim().toLowerCase()
    const normalizedCorrect = String(q.correctAnswer || "").trim().toLowerCase()

    let correct = false
    if (normalizedAns === normalizedCorrect) {
      correct = true
    } else if (normalizedCorrect && normalizedAns.includes(normalizedCorrect)) {
      correct = true
    } else if (Array.isArray(q.options) && q.options.length > 0 && answer === q.correctAnswer) {
      correct = true
    } else if (Array.isArray(q.tags) && q.tags.some((t: string) => normalizedAns.includes(t.toLowerCase()))) {
      correct = true
    }

    setIsCorrect(correct)

    const basePts = liveTournament?.rules?.pointsPerCorrect || 100
    const speedBonus = Math.min(30, Math.floor(timeLeft / 10))
    const penalty = liveTournament?.rules?.penaltyPerWrong || 25

    const nextCombo = correct ? userCombo + 1 : 0
    const earned = correct ? basePts + speedBonus + userCombo * 10 : -penalty
    const nextScore = Math.max(0, myScore + earned)
    const nextCorrect = correct ? correctCount + 1 : correctCount
    const nextAnswered = answeredCount + 1

    setUserCombo(nextCombo)
    setScoreDelta(earned)
    setMyScore(nextScore)
    setCorrectCount(nextCorrect)
    setAnsweredCount(nextAnswered)

    // Update live leaderboard immediately across all simultaneous players
    syncScoreToServer(nextScore, nextCorrect, nextAnswered, questions.length)

    setTimeout(() => {
      setShowResult(false)
      setSelectedAnswer(null)
      setScoreDelta(null)

      if (currentQ + 1 >= questions.length) {
        myStatsRef.current = {
          score: nextScore,
          correct: nextCorrect,
          answered: nextAnswered,
          total: questions.length,
        }
        handleFinishMyTurn(false)
      } else {
        setCurrentQ((prev) => prev + 1)
      }
    }, 1200)
  }

  const handleLeaveMatch = () => {
    if (typeof window !== "undefined" && !window.confirm("Leave this live tournament competition?")) return
    if (timerRef.current) clearInterval(timerRef.current)
    onLeave?.()
  }

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, "0")}`
  }

  const currentQuestion = questions[currentQ]
  const totalQuestionsCount = Math.max(1, questions.length)
  const myRankIdx = standings.findIndex((p) => p.userId === user?.id)

  return (
    <div className="space-y-4 max-w-5xl mx-auto animate-in fade-in">
      {/* ── HEADER & LIVE TIMING BAR ── */}
      <div className="arena-card rounded-2xl p-4 bg-gradient-to-r from-slate-950 via-black to-slate-950 border border-white/10 shadow-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Swords className="w-5 h-5 text-yellow-400" />
            <span className="font-black text-white text-base">{liveTournament?.name}</span>
            <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30 uppercase text-[10px] font-black">
              {liveTournament?.mode} • {liveTournament?.difficulty}
            </Badge>
            <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px] font-bold">
              <Users className="w-3 h-3 mr-1" /> {standings.length} Competing
            </Badge>
          </div>

          <div className="flex items-center gap-2.5">
            {matchStarted && (
              <div className="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/5 border border-white/10 text-xs font-mono font-bold text-yellow-400">
                <Clock className="w-3.5 h-3.5 text-yellow-400" />
                {formatTime(timeLeft)}
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={handleLeaveMatch}
              className="h-7 border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 hover:text-white text-xs font-bold gap-1 px-2.5 rounded-xl"
            >
              <X className="w-3.5 h-3.5" /> Leave
            </Button>
          </div>
        </div>

        {/* ── LIVE SIMULTANEOUS MULTI-USER SCOREBOARD STRIP ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {standings.slice(0, 8).map((p, idx) => {
            const isMe = p.userId === user?.id
            return (
              <div
                key={p.userId || idx}
                className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                  isMe
                    ? "bg-indigo-500/15 border-indigo-400/50"
                    : "bg-white/5 border-white/10"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-black text-amber-400 w-5 text-center shrink-0">
                    {idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`}
                  </span>
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate flex items-center gap-1">
                      <span>{p.name}</span>
                      {isMe && (
                        <span className="text-[9px] bg-indigo-500 text-white px-1 rounded font-black">YOU</span>
                      )}
                    </div>
                    <div className="text-[10px] text-white/50">
                      {p.answeredCount || 0}/{totalQuestionsCount} Qs • {p.finished ? "DONE" : "LIVE"}
                    </div>
                  </div>
                </div>
                <div className="font-mono font-black text-emerald-400 text-sm shrink-0">
                  {p.userId === user?.id ? Math.max(myScore, p.score || 0) : p.score || 0}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* ── WAITING ROOM BEFORE START (STATUS === 'OPEN') ── */}
      {!matchStarted && (
        <div className="arena-card rounded-2xl p-6 sm:p-8 text-center space-y-5 border border-white/10 bg-black/40">
          <div className="w-16 h-16 rounded-full bg-indigo-500/20 border-2 border-indigo-500/40 flex items-center justify-center mx-auto text-indigo-400">
            <Users className="w-8 h-8" />
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xl font-black text-white uppercase tracking-wider">
              Lobby Open: {liveTournament?.name}
            </h3>
            <p className="text-white/60 text-xs max-w-lg mx-auto">
              All joined students play the same {totalQuestionsCount} questions simultaneously. Invite Code:{" "}
              <strong className="text-amber-300 font-mono">{liveTournament?.inviteCode}</strong>
            </p>
          </div>

          <div className="flex flex-wrap justify-center gap-2 max-w-xl mx-auto">
            {standings.map((p) => (
              <Badge key={p.userId} className="bg-white/10 text-white border border-white/15 px-3 py-1 text-xs">
                {p.name} {p.userId === liveTournament?.createdBy ? "👑" : ""}
              </Badge>
            ))}
          </div>

          {isHost ? (
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button
                onClick={() => handleHostStartNow(false)}
                disabled={startingRoom || loadingQuestions}
                className="h-11 px-6 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-black text-sm rounded-xl shadow-lg gap-2"
              >
                {startingRoom ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Start Simultaneous Competition ({standings.length} Joined)
              </Button>
              {liveTournament?.rules?.allowBots && standings.length < (liveTournament?.maxParticipants || 8) && (
                <Button
                  variant="outline"
                  onClick={() => handleHostStartNow(true)}
                  disabled={startingRoom}
                  className="h-11 border-purple-500/40 text-purple-300 hover:bg-purple-500/10 text-xs font-bold rounded-xl"
                >
                  Fill Remaining Slots with Bots & Start
                </Button>
              )}
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
              <Loader2 className="w-4 h-4 animate-spin" /> Waiting for host ({liveTournament?.hostName || "Host"}) to start the live game...
            </div>
          )}
        </div>
      )}

      {/* ── ACTIVE SIMULTANEOUS GAMEPLAY ARENA ── */}
      {matchStarted && !playerFinished && (
        <div className="space-y-4">
          {loadingQuestions || !currentQuestion ? (
            <div className="arena-card p-12 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-indigo-400 animate-spin mx-auto" />
              <p className="text-white/70 text-sm font-bold">Loading Shared Tournament Questions...</p>
            </div>
          ) : (
            <div className="arena-card p-5 sm:p-6 rounded-2xl border border-white/10 bg-black/60 backdrop-blur-xl space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-indigo-400">
                    Question {currentQ + 1} of {questions.length}
                  </span>
                  {myRankIdx >= 0 && (
                    <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30 text-[10px]">
                      Live Rank #{myRankIdx + 1}
                    </Badge>
                  )}
                  {userCombo > 1 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-black flex items-center gap-1">
                      <Flame className="w-3 h-3 text-amber-400" /> {userCombo}x Streak
                    </span>
                  )}
                </div>

                <Badge className="bg-white/10 text-white/70 text-xs">
                  My Score: {myScore} pts
                </Badge>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-base sm:text-lg font-black text-white leading-snug">
                  {currentQuestion.title}
                </h4>
                {currentQuestion.description && currentQuestion.description !== currentQuestion.title && (
                  <p className="text-white/70 text-xs sm:text-sm leading-relaxed">
                    {currentQuestion.description}
                  </p>
                )}
              </div>

              {liveTournament?.mode === "color" ? (
                <div className="pt-2">
                  <ColorBallArena
                    options={currentQuestion.options || []}
                    correctAnswer={currentQuestion.correctAnswer || ""}
                    onHitAnswer={handleAnswer}
                    disabled={showResult}
                    difficulty={liveTournament.difficulty || "intermediate"}
                    questionTitle={currentQuestion.title}
                  />
                </div>
              ) : (() => {
                const effectiveOptions =
                  Array.isArray(currentQuestion.options) && currentQuestion.options.length > 0
                    ? currentQuestion.options
                    : [
                        currentQuestion.correctAnswer || "Optimal Solution A",
                        "Alternative Solution B",
                        "Linear Fallback Solution C",
                        "Default Return Solution D",
                      ]

                return (
                  <div className="space-y-4 pt-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {effectiveOptions.map((opt: string, i: number) => {
                        let btnStyle = "border-white/10 text-white/80 hover:border-white/30 hover:bg-white/5"
                        if (showResult && selectedAnswer === opt) {
                          btnStyle = isCorrect
                            ? "border-green-500 bg-green-500/20 text-green-300"
                            : "border-red-500 bg-red-500/20 text-red-300"
                        } else if (
                          showResult &&
                          (opt === currentQuestion.correctAnswer ||
                            opt.toLowerCase().includes(String(currentQuestion.correctAnswer || "").toLowerCase()))
                        ) {
                          btnStyle = "border-green-500 bg-green-500/10 text-green-300"
                        }

                        return (
                          <button
                            key={i}
                            disabled={showResult}
                            onClick={() => handleAnswer(opt)}
                            className={`p-3.5 rounded-xl border text-left text-xs sm:text-sm font-semibold flex items-center gap-3 transition-all ${btnStyle}`}
                          >
                            <span className="w-6 h-6 rounded-full border border-current flex items-center justify-center text-xs font-black flex-shrink-0">
                              {String.fromCharCode(65 + i)}
                            </span>
                            <span className="flex-1 break-words font-mono text-xs">{opt}</span>
                            {showResult &&
                              (opt === currentQuestion.correctAnswer ||
                                opt.toLowerCase().includes(String(currentQuestion.correctAnswer || "").toLowerCase())) && (
                                <CheckCircle className="w-4 h-4 text-green-400 ml-auto flex-shrink-0" />
                              )}
                            {showResult && selectedAnswer === opt && !isCorrect && (
                              <XCircle className="w-4 h-4 text-red-400 ml-auto flex-shrink-0" />
                            )}
                          </button>
                        )
                      })}
                    </div>

                    {/* Optional Solution Input */}
                    {(liveTournament?.mode === "coding" || currentQuestion.boilerplate) && (
                      <div className="p-4 rounded-2xl bg-black/70 border border-indigo-500/30 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Terminal className="w-4 h-4 text-cyan-400" />
                            <span className="text-xs font-black uppercase text-cyan-300 font-mono">
                              Code / Expression Answer
                            </span>
                          </div>
                        </div>
                        <textarea
                          rows={3}
                          value={codeAnswerInput}
                          onChange={(e) => setCodeAnswerInput(e.target.value)}
                          disabled={showResult}
                          placeholder="Type solution or click option above..."
                          className="w-full bg-slate-950/90 border border-white/15 rounded-xl p-3 text-xs font-mono text-cyan-300 placeholder-white/30"
                        />
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            disabled={showResult || !codeAnswerInput.trim()}
                            onClick={() => handleAnswer(codeAnswerInput)}
                            className="bg-gradient-to-r from-cyan-600 to-indigo-600 text-white font-black text-xs h-8 px-4 gap-1.5 rounded-xl"
                          >
                            <Send className="w-3.5 h-3.5" /> Submit Solution
                          </Button>
                        </div>
                      </div>
                    )}

                    {showResult && (
                      <div
                        className={`p-3.5 rounded-xl border text-xs font-black flex items-center justify-between ${
                          isCorrect
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50"
                            : "bg-rose-500/20 text-rose-300 border-rose-500/50"
                        }`}
                      >
                        <span>
                          {isCorrect
                            ? "✓ Correct Answer!"
                            : `✗ Incorrect — Correct: ${currentQuestion.correctAnswer || "N/A"}`}
                        </span>
                        <span className="font-mono">
                          {isCorrect ? `+${scoreDelta || 100} PTS` : `${scoreDelta || -25} PTS`}
                        </span>
                      </div>
                    )}
                  </div>
                )
              })()}
            </div>
          )}
        </div>
      )}

      {/* ── WAITING FOR REMAINING PLAYERS TO FINISH ── */}
      {playerFinished && waitingForOthers && (
        <div className="arena-card rounded-2xl p-6 sm:p-8 text-center space-y-5 border border-emerald-500/30 bg-gradient-to-b from-emerald-950/20 via-black to-black">
          <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-500/40 flex items-center justify-center mx-auto text-emerald-400">
            <Crown className="w-8 h-8 animate-pulse" />
          </div>
          <div className="space-y-1">
            <h3 className="text-xl font-black text-white">Your Answers Are Submitted!</h3>
            <p className="text-xs text-white/60">
              Your Score: <strong className="text-emerald-400">{myScore} pts</strong> ({correctCount}/{totalQuestionsCount} correct). Waiting for remaining classmates to finish so final prizes & room cleanup complete automatically...
            </p>
          </div>

          <div className="max-w-lg mx-auto space-y-2 text-left">
            {standings.map((p, idx) => (
              <div
                key={p.userId || idx}
                className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-black text-amber-400">#{idx + 1}</span>
                  <span className="font-bold text-white">{p.name}</span>
                  <Badge className={p.finished ? "bg-emerald-500/20 text-emerald-300 text-[10px]" : "bg-amber-500/20 text-amber-300 text-[10px]"}>
                    {p.finished ? "Finished" : "Playing..."}
                  </Badge>
                </div>
                <span className="font-mono font-black text-purple-300">{p.score || 0} pts</span>
              </div>
            ))}
          </div>

          {isHost && (
            <Button
              onClick={() => handleFinishMyTurn(true)}
              disabled={finalizing}
              className="bg-amber-500 hover:bg-amber-600 text-black font-black text-xs h-10 px-5 rounded-xl gap-2"
            >
              <Flag className="w-4 h-4" /> Finalize Competition & Auto-Remove Room Now
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export default TournamentGame
