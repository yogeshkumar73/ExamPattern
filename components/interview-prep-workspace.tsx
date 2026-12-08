"use client"

import { useState, useEffect, useRef } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Users, Play, RotateCcw, RotateCw, CheckCircle, RefreshCw, Star, Sparkles, Mic, PhoneCall, Send, PhoneOff, MessageSquare, Bot, MicOff, AlertCircle, Volume2, Radio, Check, HelpCircle, Upload, FileText, ShieldCheck, SearchCheck, GitBranch, Trash2, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Layers } from "lucide-react"
import { getStoredSession } from "@/lib/session-storage"
import type {
  AnswerVerificationResult,
  InterviewPdfContext,
  VerifiedInterviewQuestion,
} from "@/lib/types/interview"

interface InterviewQuestion {
  _id: string
  prompt: string
  category: string
  difficulty: "Easy" | "Medium" | "Hard"
  source?: "bank" | "pdf" | "ai"
  verificationStatus?: "verified" | "needs_revision" | "unverified"
  verificationScore?: number
  expectedKeyPoints?: string[]
  crossQuestion?: string
  recheckNotes?: string
}

interface MockInterviewState {
  id: string
  questions: InterviewQuestion[]
  currentQuestionIndex: number
  answers: string[]
  score: number
  readinessScore: number
  status: "idle" | "running" | "completed"
}

interface ChatMessage {
  role: "user" | "ai"
  content: string
}

interface VoiceConvMessage {
  role: "user" | "assistant"
  content: string
}

const categories = ["Basics", "JavaScript", "React", "NextJs", "Node", "DSA", "SystemDesign", "Python", "Java", "SQL"]
const difficulties = ["Easy", "Medium", "Hard"]

const HIGH_PROB_TOPICS = [
  { label: "CS Basics: Process vs Thread & Deadlocks", category: "Basics", difficulty: "Easy" },
  { label: "Web Basics: Box Model & Critical Path", category: "Basics", difficulty: "Easy" },
  { label: "JavaScript: Closures, Event Loop & TDZ", category: "JavaScript", difficulty: "Easy" },
  { label: "React Fiber & Hooks Lifecycle", category: "React", difficulty: "Medium" },
  { label: "Next.js RSC & App Router", category: "NextJs", difficulty: "Hard" },
  { label: "Node.js Event Loop & Streams", category: "Node", difficulty: "Medium" },
  { label: "DSA: LRU Cache & Pointers", category: "DSA", difficulty: "Hard" },
  { label: "System Design: TinyURL & Scale", category: "SystemDesign", difficulty: "Medium" },
  { label: "SQL: B-Tree Indexing & ACID", category: "SQL", difficulty: "Medium" },
]

const HIGH_PROBABILITY_STARTERS: Record<string, string> = {
  Basics: "Welcome to your Core Fundamentals & Basics interview! Let's start with foundational system architecture: could you explain the key differences between a Process and a Thread, and how memory is shared?",
  JavaScript: "Welcome to your JavaScript technical interview! Let's explore asynchronous execution: could you walk me through the JavaScript Event Loop and explain how microtasks differ from macrotasks?",
  React: "Welcome to your React technical interview! Let's start with component architecture: could you explain how React's reconciliation algorithm and Fiber architecture prioritize render updates?",
  NextJs: "Welcome to your Next.js interview! Let's discuss performance: how do React Server Components differ from Client Components in the App Router, and how do you optimize data fetching with caching?",
  Node: "Welcome to your Node.js technical screening! Could you explain the phases of the Node.js event loop and how process.nextTick differs from setImmediate?",
  DSA: "Welcome to your Data Structures and Algorithms interview! Let's explore cache design: how would you implement an LRU cache with constant O(1) time complexity for both get and put operations?",
  SystemDesign: "Welcome to your System Design interview! Today we are designing a high-throughput URL shortening service like bit.ly. How would you generate unique keys, handle 100,000 QPS, and structure the cache?",
  Python: "Welcome to your Python technical interview! Could you explain the Global Interpreter Lock (GIL) and how it affects CPU-bound vs I/O-bound concurrency in production systems?",
  Java: "Welcome to your Java interview! Could you walk me through the internal bucket architecture and collision resolution in a Java 8+ HashMap?",
  SQL: "Welcome to your Database interview! What is the architectural difference between Clustered and Non-Clustered B-tree indexes, and how do they impact range queries?"
}

export function InterviewPrepWorkspace() {
  const [questions, setQuestions] = useState<InterviewQuestion[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState("")
  const [selectedDifficulty, setSelectedDifficulty] = useState("Medium")
  const [questionStyle, setQuestionStyle] = useState<"conceptual" | "coding" | "scenario" | "cross_question">("conceptual")
  const [customTopicText, setCustomTopicText] = useState("")
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false)
  const [generateCount, setGenerateCount] = useState<number>(5)
  const [personalize, setPersonalize] = useState<boolean>(true)
  const [activeTab, setActiveTab] = useState<"setup" | "chat" | "voice">("setup")

  const [mockInterview, setMockInterview] = useState<MockInterviewState | null>(null)
  const [currentAnswer, setCurrentAnswer] = useState("")
  const [userId, setUserId] = useState<string | null>(null)
  const [showResults, setShowResults] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Voice Call State
  const [isCalling, setIsCalling] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [isAiSpeaking, setIsAiSpeaking] = useState(false)
  const [autoListen, setAutoListen] = useState(true)
  const [voiceInputText, setVoiceInputText] = useState("")
  const [voiceTranscript, setVoiceTranscript] = useState("")
  const [aiVoiceResponse, setAiVoiceResponse] = useState("")
  const [voiceConvHistory, setVoiceConvHistory] = useState<VoiceConvMessage[]>([])
  const [isAiThinking, setIsAiThinking] = useState(false)
  const [callDuration, setCallDuration] = useState(0)
  const [voiceError, setVoiceError] = useState("")
  const callTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const recognitionRef = useRef<any>(null)
  const isCallingRef = useRef(isCalling)
  const autoListenRef = useRef(autoListen)

  useEffect(() => {
    isCallingRef.current = isCalling
  }, [isCalling])

  useEffect(() => {
    autoListenRef.current = autoListen
  }, [autoListen])

  // Chat Coach State
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    { role: "ai", content: "Hello! I'm your AI Interview Coach powered by Google Gemini. What topic would you like to practice today? Tell me your experience level and the role you're targeting!" }
  ])
  const [chatInput, setChatInput] = useState("")
  const [isChatLoading, setIsChatLoading] = useState(false)
  const chatScrollRef = useRef<HTMLDivElement>(null)

  // Feedback details
  const [commScore, setCommScore] = useState(85)
  const [techScore, setTechScore] = useState(90)
  const [solveScore, setSolveScore] = useState(88)
  const [feedbackSummary, setFeedbackSummary] = useState("")

  // PDF Input, Verification & Cross-Question State
  const [pdfContext, setPdfContext] = useState<InterviewPdfContext | null>(null)
  const [pastedPdfInput, setPastedPdfInput] = useState("")
  const [isExtractingPdf, setIsExtractingPdf] = useState(false)
  const [isGeneratingFromPdf, setIsGeneratingFromPdf] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [customVerifyPrompt, setCustomVerifyPrompt] = useState("")
  const [recheckingId, setRecheckingId] = useState<string | null>(null)
  const [activeAnswerCheck, setActiveAnswerCheck] = useState<AnswerVerificationResult | null>(null)
  const [isVerifyingAnswer, setIsVerifyingAnswer] = useState(false)
  const [voiceVerdict, setVoiceVerdict] = useState<{ verdict?: string; factCheckNote?: string; engine?: string } | null>(null)
  const [voiceQuota, setVoiceQuota] = useState<{
    limit: number
    used: number
    remaining: number
    resetAt: number
    resetInSeconds: number
  } | null>(null)
  const [showVoiceOptions, setShowVoiceOptions] = useState(false)
  const voiceScrollRef = useRef<HTMLDivElement>(null)
  const pdfFileInputRef = useRef<HTMLInputElement>(null)

  // Foldable UI & 3D Flipping Cards State
  const [showPdfEngine, setShowPdfEngine] = useState(false)
  const [showCustomVerifyBox, setShowCustomVerifyBox] = useState(false)
  const [showAiGeneratorBar, setShowAiGeneratorBar] = useState(false)
  const [bankViewMode, setBankViewMode] = useState<"flip" | "list">("flip")
  const [flipCardIndex, setFlipCardIndex] = useState(0)
  const [isMainCardFlipped, setIsMainCardFlipped] = useState(false)
  const [flippedCardIds, setFlippedCardIds] = useState<Set<string>>(new Set())
  const [isCrossCardFlipped, setIsCrossCardFlipped] = useState(false)

  const difficultyColors: Record<string, string> = {
    Easy: "bg-green-500",
    Medium: "bg-yellow-500",
    Hard: "bg-red-500",
  }

  useEffect(() => {
    const stored = getStoredSession()
    if (stored?.user?.id) {
      setUserId(stored.user.id)
    }
  }, [])

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
    }
  }, [chatMessages])

  useEffect(() => {
    if (voiceScrollRef.current) {
      voiceScrollRef.current.scrollTop = voiceScrollRef.current.scrollHeight
    }
  }, [voiceConvHistory, isAiThinking])

  const fetchVoiceQuota = async (uid?: string | null) => {
    try {
      const targetId = uid ?? userId ?? "guest"
      const res = await fetch(`/api/interview/voice?userId=${encodeURIComponent(targetId)}`)
      const data = await res.json()
      if (data?.success && data.rateLimit) {
        setVoiceQuota(data.rateLimit)
      }
    } catch {}
  }

  useEffect(() => {
    if (activeTab !== "voice") return
    fetchVoiceQuota()

    // Periodically check so when the 10-hour window expires, quota refreshes automatically
    const interval = setInterval(() => {
      if (voiceQuota && Date.now() >= voiceQuota.resetAt) {
        fetchVoiceQuota()
      }
    }, 30_000)
    return () => clearInterval(interval)
  }, [activeTab, userId, voiceQuota?.resetAt])

  // Call timer
  useEffect(() => {
    if (isCalling) {
      callTimerRef.current = setInterval(() => setCallDuration(d => d + 1), 1000)
    } else {
      if (callTimerRef.current) clearInterval(callTimerRef.current)
      setCallDuration(0)
    }
    return () => { if (callTimerRef.current) clearInterval(callTimerRef.current) }
  }, [isCalling])

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0')
    const s = (secs % 60).toString().padStart(2, '0')
    return `${m}:${s}`
  }

  const loadQuestions = async (cat?: string, diff?: string) => {
    try {
      setLoading(true)
      const qCat = cat !== undefined ? cat : selectedCategory
      const qDiff = diff !== undefined ? diff : selectedDifficulty
      const params = new URLSearchParams()
      if (qCat && qCat !== "All") params.append("category", qCat)
      if (qDiff && qDiff !== "All") params.append("difficulty", qDiff)
      const url = `/api/interview/questions${params.toString() ? `?${params.toString()}` : ""}`
      const response = await fetch(url)
      const data = await response.json()
      if (data.success && Array.isArray(data.questions)) {
        setQuestions(data.questions)
        setFlipCardIndex(0)
        setIsMainCardFlipped(false)
      }
    } catch (error) {
      console.error("Failed to load interview questions:", error)
    } finally {
      setLoading(false)
    }
  }

  // ─── PDF Fetch / Extract, Question Verify & Cross-Question Handlers ─────────
  const handleExtractPdfFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setPdfError(null)
    setIsExtractingPdf(true)
    try {
      const form = new FormData()
      form.append("file", file)
      const res = await fetch("/api/extract-text", { method: "POST", body: form })
      const data = await res.json()
      const text = String(data?.text || "").trim()
      if (!res.ok || text.length < 20) {
        setPdfError(data?.error || "Could not extract readable text from this PDF. Try pasting text directly.")
        return
      }
      setPastedPdfInput(text.slice(0, 10000))
      const detected = text
        .match(/\b[A-Z][a-zA-Z0-9+#-]{2,20}\b/g)
        ?.filter((w, idx, arr) => arr.indexOf(w) === idx)
        .slice(0, 6) || [selectedCategory]
      setPdfContext({
        fileName: file.name,
        extractedText: text.slice(0, 10000),
        charCount: text.length,
        detectedTopics: detected,
        loadedAt: new Date().toISOString(),
      })
    } catch (err: any) {
      setPdfError(err?.message || "Failed to fetch and extract PDF.")
    } finally {
      setIsExtractingPdf(false)
    }
  }

  const handleApplyPastedPdfText = () => {
    const text = pastedPdfInput.trim()
    if (text.length < 25) {
      setPdfError("Please paste at least 25 characters from your PDF or notes.")
      return
    }
    setPdfError(null)
    const detected = text
      .match(/\b[A-Z][a-zA-Z0-9+#-]{2,20}\b/g)
      ?.filter((w, idx, arr) => arr.indexOf(w) === idx)
      .slice(0, 6) || [selectedCategory]
    setPdfContext((prev) => ({
      fileName: prev?.fileName || "Pasted Study PDF / Notes",
      extractedText: text.slice(0, 10000),
      charCount: text.length,
      detectedTopics: detected,
      loadedAt: new Date().toISOString(),
    }))
  }

  const handleClearPdfContext = () => {
    setPdfContext(null)
    setPastedPdfInput("")
    setPdfError(null)
    if (pdfFileInputRef.current) pdfFileInputRef.current.value = ""
  }

  const handleGeneratePdfVerifiedQuestions = async () => {
    const activeText = (pdfContext?.extractedText || pastedPdfInput).trim()
    if (activeText.length < 25) {
      setPdfError("Upload a PDF or paste notes (at least 25 characters) first.")
      return
    }
    setPdfError(null)
    setIsGeneratingFromPdf(true)
    try {
      const res = await fetch("/api/interview/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_from_pdf",
          pdfText: activeText,
          documentTitle: pdfContext?.fileName || "Student PDF Notes",
          category: selectedCategory || "Basics",
          difficulty: selectedDifficulty,
          count: Math.max(3, Math.min(8, generateCount || 5)),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success || !Array.isArray(data.questions)) {
        setPdfError(data.message || "Failed to generate PDF questions.")
        return
      }
      if (Array.isArray(data.detectedTopics) && data.detectedTopics.length > 0) {
        setPdfContext({
          fileName: pdfContext?.fileName || "Student PDF Notes",
          extractedText: activeText.slice(0, 10000),
          charCount: activeText.length,
          detectedTopics: data.detectedTopics,
          loadedAt: new Date().toISOString(),
        })
      }
      const verifiedQs: InterviewQuestion[] = data.questions.map((q: VerifiedInterviewQuestion) => ({
        _id: q._id,
        prompt: q.prompt,
        category: q.category || selectedCategory,
        difficulty: q.difficulty || (selectedDifficulty as any),
        source: "pdf",
        verificationStatus: q.verificationStatus,
        verificationScore: q.verificationScore,
        expectedKeyPoints: q.expectedKeyPoints,
        crossQuestion: q.crossQuestion,
        recheckNotes: q.recheckNotes,
      }))
      setQuestions((prev) => [...verifiedQs, ...prev])
    } catch (err: any) {
      setPdfError(err?.message || "Network error generating PDF questions.")
    } finally {
      setIsGeneratingFromPdf(false)
    }
  }

  const handleRecheckQuestion = async (qId: string, promptText: string, isCustomNew = false) => {
    const cleanPrompt = promptText.trim()
    if (!cleanPrompt) return
    setRecheckingId(qId)
    try {
      const res = await fetch("/api/interview/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "recheck_question",
          prompt: cleanPrompt,
          category: selectedCategory || "Basics",
          difficulty: selectedDifficulty,
          pdfText: pdfContext?.extractedText || pastedPdfInput || "",
        }),
      })
      const data = await res.json()
      if (!data.success || !data.verification) return
      const v = data.verification
      if (isCustomNew) {
        const added: InterviewQuestion = {
          _id: `verified-${Date.now()}`,
          prompt: v.verifiedPrompt || cleanPrompt,
          category: selectedCategory,
          difficulty: selectedDifficulty as any,
          source: "ai",
          verificationStatus: v.verificationStatus,
          verificationScore: v.verificationScore,
          expectedKeyPoints: v.expectedKeyPoints,
          crossQuestion: v.crossQuestion,
          recheckNotes: v.recheckNotes,
        }
        setQuestions((prev) => [added, ...prev])
        setCustomVerifyPrompt("")
      } else {
        setQuestions((prev) =>
          prev.map((q) =>
            q._id === qId
              ? {
                  ...q,
                  prompt: v.verifiedPrompt || q.prompt,
                  verificationStatus: v.verificationStatus,
                  verificationScore: v.verificationScore,
                  expectedKeyPoints: v.expectedKeyPoints,
                  crossQuestion: v.crossQuestion,
                  recheckNotes: v.recheckNotes,
                }
              : q
          )
        )
      }
    } catch (err) {
      console.error("Failed to recheck question:", err)
    } finally {
      setRecheckingId(null)
    }
  }

  const handleVerifyCurrentAnswer = async () => {
    if (!mockInterview || !currentAnswer.trim() || isVerifyingAnswer) return
    const currentQ = mockInterview.questions[mockInterview.currentQuestionIndex]
    if (!currentQ) return

    setIsVerifyingAnswer(true)
    try {
      const res = await fetch("/api/interview/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_answer",
          questionPrompt: currentQ.prompt,
          candidateAnswer: currentAnswer.trim(),
          category: currentQ.category || selectedCategory,
          difficulty: currentQ.difficulty || selectedDifficulty,
          expectedKeyPoints: currentQ.expectedKeyPoints || [],
          pdfText: pdfContext?.extractedText || pastedPdfInput || "",
        }),
      })
      const data = await res.json()
      if (data.success && data.verification) {
        setActiveAnswerCheck(data.verification)
      }
    } catch (err) {
      console.error("Answer verification failed:", err)
    } finally {
      setIsVerifyingAnswer(false)
    }
  }

  const startMockInterview = async () => {
    const activeUserId = userId || "USR-GUESTBYPASS"
    const pdfOrVerifiedQs = questions.filter((q) => q.source === "pdf" || q.verificationStatus === "verified").slice(0, Math.max(3, generateCount))
    try {
      setIsStarting(true)
      const response = await fetch("/api/interview/mock-interviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: activeUserId,
          categories: [selectedCategory || "Basics"],
          mode: "Text",
          count: generateCount,
          customQuestions: pdfOrVerifiedQs.length > 0 ? pdfOrVerifiedQs : (questions.length > 0 ? questions.slice(0, Math.max(3, generateCount)) : undefined),
        }),
      })

      const data = await response.json()
      if (data.success && data.interview) {
        setMockInterview({
          id: data.interview._id,
          questions: data.interview.questions || [],
          currentQuestionIndex: 0,
          answers: [],
          score: 0,
          readinessScore: 0,
          status: "running",
        })
        setCurrentAnswer("")
        setActiveAnswerCheck(null)
        setShowResults(false)
        setActiveTab("setup")
      } else {
        throw new Error(data.message || "Failed starting interview")
      }
    } catch (error) {
      console.error("Failed to start mock interview:", error)
      alert("Failed to start mock interview.")
    } finally {
      setIsStarting(false)
    }
  }

  const handleSubmitAnswer = () => {
    if (!mockInterview) return

    const updatedAnswers = [...mockInterview.answers]
    updatedAnswers[mockInterview.currentQuestionIndex] = currentAnswer
    setCurrentAnswer("")
    setActiveAnswerCheck(null)

    const nextIndex = mockInterview.currentQuestionIndex + 1
    if (nextIndex >= mockInterview.questions.length) {
      completeMockInterview(mockInterview.id, updatedAnswers)
    } else {
      setMockInterview({
        ...mockInterview,
        answers: updatedAnswers,
        currentQuestionIndex: nextIndex,
      })
    }
  }

  const completeMockInterview = async (interviewId: string, answers: string[]) => {
    try {
      setIsSubmitting(true)
      const response = await fetch("/api/interview/mock-interviews", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mockInterviewId: interviewId, answers }),
      })

      const data = await response.json()
      if (data.success && data.interview) {
        const score = data.interview.score || 75
        const readiness = data.interview.readinessScore || 80

        setMockInterview((prev) =>
          prev
            ? {
                ...prev,
                answers,
                score,
                readinessScore: readiness,
                status: "completed",
              }
            : null
        )

        setCommScore(Math.min(100, Math.max(50, data.interview.communicationScore || score + Math.floor(Math.random() * 8 - 4))))
        setTechScore(Math.min(100, Math.max(50, data.interview.technicalAccuracyScore || score + Math.floor(Math.random() * 8 - 4))))
        setSolveScore(Math.min(100, Math.max(50, data.interview.problemSolvingScore || score + Math.floor(Math.random() * 8 - 4))))
        setFeedbackSummary(data.interview.feedback || "You communicated well. Ensure that code segments are backed up by time complexity analyses.")
        setShowResults(true)
      }
    } catch (error) {
      console.error("Failed to complete mock interview:", error)
      alert("Error evaluating answers. Finishing interview.")
    } finally {
      setIsSubmitting(false)
    }
  }

  const resetInterview = () => {
    setMockInterview(null)
    setCurrentAnswer("")
    setActiveAnswerCheck(null)
    setShowResults(false)
  }

  // ─── AI Coach Chat (PDF + Verification + Cross-Questioning) ────────────────
  const handleSendChatMessage = async (overrideMsg?: string) => {
    const rawMsg = overrideMsg !== undefined ? overrideMsg : chatInput
    if (!rawMsg.trim() || isChatLoading) return

    const userMessage = rawMsg.trim()
    setChatMessages(prev => [...prev, { role: "user", content: userMessage }])
    if (overrideMsg === undefined) setChatInput("")
    setIsChatLoading(true)

    try {
      const history = chatMessages
        .filter(m => m.role === "ai" || m.role === "user")
        .map(m => ({ role: m.role === "ai" ? "assistant" : "user", content: m.content }))

      const response = await fetch("/api/interview/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...history, { role: "user", content: userMessage }],
          category: selectedCategory || "Basics",
          difficulty: selectedDifficulty,
          pdfContext: pdfContext?.extractedText || pastedPdfInput || "",
          documentTitle: pdfContext?.fileName || "",
        }),
      })

      const data = await response.json()
      if (data.success && data.reply) {
        setChatMessages(prev => [...prev, { role: "ai", content: data.reply }])
      } else {
        setChatMessages(prev => [...prev, { role: "ai", content: "I apologize, I had trouble responding. Please try again." }])
      }
    } catch (err) {
      console.error("Chat error:", err)
      setChatMessages(prev => [...prev, { role: "ai", content: "Connection error. Please check your network and try again." }])
    } finally {
      setIsChatLoading(false)
    }
  }

  // ─── Voice Call (PDF-Aware + Live Verification + 10h Rate Limit + TTS) ──
  const formatResetRemaining = (resetAt?: number, fallbackSecs = 36000) => {
    const secs = resetAt ? Math.max(0, Math.ceil((resetAt - Date.now()) / 1000)) : fallbackSecs
    const h = Math.floor(secs / 3600)
    const m = Math.ceil((secs % 3600) / 60)
    if (h <= 0 && m <= 0) return "Refreshing..."
    return h > 0 ? `${h}h ${m}m` : `${m}m`
  }

  const startVoiceCall = async () => {
    if (voiceQuota && voiceQuota.remaining <= 0 && Date.now() < voiceQuota.resetAt) {
      setVoiceError(`10-hour voice limit reached (${voiceQuota.limit} turns). Refreshes automatically in ${formatResetRemaining(voiceQuota.resetAt)}.`)
      return
    }
    const domain = selectedCategory || "Basics"
    setIsCalling(true)
    setIsListening(false)
    setIsAiSpeaking(false)
    setVoiceConvHistory([])
    setVoiceTranscript("")
    setVoiceError("")
    setVoiceInputText("")
    setVoiceVerdict(null)

    const starter = pdfContext?.extractedText
      ? `Hi! I've reviewed your document ${pdfContext.fileName}. Let's chat naturally about ${pdfContext.detectedTopics?.[0] || domain} — could you walk me through the core idea in your own words?`
      : HIGH_PROBABILITY_STARTERS[domain] ||
        `Hi! I'm your AI interviewer today. Let's have a relaxed, focused conversation on ${domain} at the ${selectedDifficulty} level. Ready whenever you are — how would you start?`

    setAiVoiceResponse(starter)
    setVoiceConvHistory([{ role: "assistant", content: starter }])
    speakText(starter)
  }

  const endVoiceCall = () => {
    setIsCalling(false)
    setIsListening(false)
    setIsAiSpeaking(false)
    setVoiceTranscript("")
    setAiVoiceResponse("")
    setVoiceConvHistory([])
    setVoiceError("")
    setVoiceInputText("")
    // Stop any ongoing speech
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch (_) {}
      recognitionRef.current = null
    }
  }

  const speakText = (text: string) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = 1.0
    utterance.pitch = 1.0
    utterance.volume = 1.0
    // Pick a good English voice if available
    const voices = window.speechSynthesis.getVoices()
    const preferred = voices.find(v => v.lang.startsWith('en') && v.name.toLowerCase().includes('google'))
      || voices.find(v => v.lang.startsWith('en'))
    if (preferred) utterance.voice = preferred

    utterance.onstart = () => {
      setIsAiSpeaking(true)
    }

    utterance.onend = () => {
      setIsAiSpeaking(false)
      // Auto-listen when AI finishes asking the question
      if (autoListenRef.current && isCallingRef.current) {
        startListening()
      }
    }

    utterance.onerror = () => {
      setIsAiSpeaking(false)
    }

    window.speechSynthesis.speak(utterance)
  }

  const startListening = () => {
    if (typeof window === "undefined") return
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) {
      setVoiceError("Speech recognition is not supported in this browser. Please use Chrome or type your answer below.")
      return
    }

    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch (_) {}
      recognitionRef.current = null
    }

    setVoiceError("")
    const recognition = new SpeechRecognition()
    recognitionRef.current = recognition
    recognition.lang = "en-US"
    recognition.interimResults = false
    recognition.maxAlternatives = 1

    recognition.onstart = () => {
      setIsListening(true)
      setVoiceTranscript("")
    }

    recognition.onresult = async (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || ""
      setIsListening(false)
      recognitionRef.current = null

      if (transcript.trim()) {
        setVoiceTranscript(transcript)
        await sendVoiceMessage(transcript)
      }
    }

    recognition.onerror = (event: any) => {
      console.warn("Speech recognition event:", event.error)
      setIsListening(false)
      recognitionRef.current = null
      if (event.error === "no-speech") {
        setVoiceError("")
      } else if (event.error === "not-allowed") {
        setVoiceError("Microphone access denied. You can type your answers below or allow microphone access in browser settings.")
      } else if (event.error === "audio-capture") {
        setVoiceError("No microphone found. You can type your answers below.")
      } else if (event.error === "network") {
        setVoiceError("Network issue with speech service. You can type your answers below.")
      } else {
        setVoiceError(`Speech recognition error: ${event.error}. You can type below.`)
      }
    }

    recognition.onend = () => {
      setIsListening(false)
    }

    try {
      recognition.start()
    } catch (e) {
      console.warn("Could not start recognition:", e)
    }
  }

  const stopListening = () => {
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch (_) {}
      recognitionRef.current = null
    }
    setIsListening(false)
  }

  const toggleMic = () => {
    if (isListening) {
      stopListening()
    } else {
      startListening()
    }
  }

  const handleSendVoiceTextInput = async () => {
    if (!voiceInputText.trim() || isAiThinking) return
    const text = voiceInputText.trim()
    setVoiceInputText("")
    stopListening()
    setVoiceTranscript(text)
    await sendVoiceMessage(text)
  }

  const sendVoiceMessage = async (transcript: string, voiceMode: "cross_question" | "verify" = "cross_question") => {
    setIsAiThinking(true)
    setAiVoiceResponse("")

    const updatedHistory: VoiceConvMessage[] = [...voiceConvHistory, { role: "user", content: transcript }]
    setVoiceConvHistory(updatedHistory)

    try {
      const response = await fetch("/api/interview/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId || "guest",
          transcript,
          conversationHistory: voiceConvHistory,
          category: selectedCategory || "Basics",
          difficulty: selectedDifficulty,
          pdfContext: pdfContext?.extractedText || pastedPdfInput || "",
          documentTitle: pdfContext?.fileName || "",
          mode: voiceMode,
        }),
      })

      const data = await response.json()
      if (data?.rateLimit) {
        setVoiceQuota(data.rateLimit)
      }

      if (response.status === 429 || data?.rateLimited) {
        stopListening()
        setVoiceError(data.message || "Voice interview 10-hour limit reached. Please wait for automatic refresh.")
        return
      }

      const aiReply = data.success && data.response
        ? data.response
        : "That makes sense. Could you share a bit more detail on how you'd handle edge cases?"

      setVoiceVerdict({
        verdict: data.verdict,
        factCheckNote: data.factCheckNote,
        engine: data.engine,
      })
      setAiVoiceResponse(aiReply)
      setVoiceConvHistory([...updatedHistory, { role: "assistant", content: aiReply }])
      speakText(aiReply)
    } catch (err) {
      console.error("Voice API error:", err)
      const fallback = "I see — could you walk me through a quick example of that?"
      setAiVoiceResponse(fallback)
      speakText(fallback)
    } finally {
      setIsAiThinking(false)
    }
  }

  // Generate / Auto-Fill questions based on selected Topic + Question Style + Difficulty
  const handleGenerateQuestions = async (overrideCat?: string, overrideDiff?: string, overrideTopic?: string) => {
    const cat = overrideCat ?? selectedCategory
    const diff = overrideDiff ?? selectedDifficulty
    if (!cat) return

    const styleLabelMap: Record<string, string> = {
      conceptual: "core fundamentals & conceptual",
      coding: "hands-on coding & implementation",
      scenario: "real-world debugging & architecture scenario",
      cross_question: "follow-up cross-question deep dive",
    }
    const styleDesc = styleLabelMap[questionStyle] || "technical"
    const topicFocus = (overrideTopic ?? customTopicText).trim()

    setIsGeneratingQuestions(true)
    try {
      if (personalize) {
        const generated: InterviewQuestion[] = []
        const batchCount = Math.max(1, Math.min(10, generateCount || 3))
        for (let i = 0; i < batchCount; i++) {
          const r = await fetch('/api/ai/interview-question', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: userId || 'guest',
              category: cat,
              difficulty: diff,
              prompt: `Generate a ${diff} difficulty ${styleDesc} interview question for ${cat}${topicFocus ? ` focusing on "${topicFocus}"` : ""}.`
            })
          })
          const d = await r.json()
          if (d.success && d.result?.question) {
            generated.push({
              _id: `ai-${Date.now()}-${i}`,
              prompt: d.result.question,
              category: cat,
              difficulty: diff as "Easy" | "Medium" | "Hard",
              source: "ai",
            })
          }
        }
        if (generated.length > 0) {
          setQuestions(prev => [...generated, ...prev])
          setFlipCardIndex(0)
          setIsMainCardFlipped(false)
          return
        }
      }

      const res = await fetch(`/api/interview/questions?category=${encodeURIComponent(cat)}&difficulty=${encodeURIComponent(diff)}&count=${generateCount}`)
      const data = await res.json()
      if (data.success && Array.isArray(data.questions)) {
        setQuestions(data.questions)
        setFlipCardIndex(0)
        setIsMainCardFlipped(false)
      }
    } catch (err) {
      console.error('Generate failed', err)
    } finally {
      setIsGeneratingQuestions(false)
    }
  }

  const handleSelectTopicAndAutoFill = async (cat: string, diff?: string, topicNote?: string) => {
    const nextDiff = diff || selectedDifficulty
    setSelectedCategory(cat)
    if (diff) setSelectedDifficulty(diff)
    if (topicNote !== undefined) setCustomTopicText(topicNote)
    await loadQuestions(cat, nextDiff)
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-96 space-y-4">
        <RefreshCw className="w-12 h-12 text-indigo-500 animate-spin" />
        <p className="text-muted-foreground font-bold">Loading interview engine...</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">

      {/* Navigation Tabs */}
      {!mockInterview && (
        <div className="flex flex-wrap sm:flex-nowrap gap-2 sm:gap-4 mb-6 border-b pb-4 overflow-x-auto">
          <Button
            variant={activeTab === "setup" ? "default" : "outline"}
            className={`font-bold flex-1 sm:flex-initial text-xs sm:text-sm py-2 px-3 sm:px-4 ${activeTab === "setup" ? "bg-indigo-500 text-white" : ""}`}
            onClick={() => setActiveTab("setup")}
          >
            <Users className="w-4 h-4 mr-1.5 sm:mr-2 shrink-0" /> <span className="truncate">Standard Assessment</span>
          </Button>
          <Button
            variant={activeTab === "chat" ? "default" : "outline"}
            className={`font-bold flex-1 sm:flex-initial text-xs sm:text-sm py-2 px-3 sm:px-4 ${activeTab === "chat" ? "bg-purple-500 text-white" : ""}`}
            onClick={() => setActiveTab("chat")}
          >
            <MessageSquare className="w-4 h-4 mr-1.5 sm:mr-2 shrink-0" /> <span className="truncate">AI Coach Chat</span>
          </Button>
          <Button
            variant={activeTab === "voice" ? "default" : "outline"}
            className={`font-bold flex-1 sm:flex-initial text-xs sm:text-sm py-2 px-3 sm:px-4 ${activeTab === "voice" ? "bg-green-500 text-white" : ""}`}
            onClick={() => setActiveTab("voice")}
          >
            <PhoneCall className="w-4 h-4 mr-1.5 sm:mr-2 shrink-0" /> <span className="truncate">Live Voice Call</span>
          </Button>
        </div>
      )}

      {/* --- FOLDABLE PDF INPUT, FETCH & CROSS-QUESTION / VERIFICATION PANEL --- */}
      {!mockInterview && !isCalling && (
        <Card className="border-2 border-cyan-500/20 bg-slate-950/60 shadow-xl overflow-hidden">
          <CardHeader
            onClick={() => setShowPdfEngine((v) => !v)}
            className="p-3.5 sm:p-4 cursor-pointer select-none hover:bg-cyan-500/5 transition-colors"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400 shrink-0">
                  <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-sm sm:text-base font-black text-white truncate">
                    PDF Fetch, Question Verifier &amp; Cross-Question Engine
                  </CardTitle>
                  <CardDescription className="text-[11px] sm:text-xs truncate">
                    {pdfContext
                      ? `Active PDF: ${pdfContext.fileName} (${pdfContext.charCount.toLocaleString()} chars)`
                      : "Click to upload resume/syllabus PDF or paste study notes"}
                  </CardDescription>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {pdfContext && (
                  <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                    <CheckCircle className="w-3 h-3 mr-1" /> Active
                  </Badge>
                )}
                <Button type="button" variant="ghost" size="sm" className="h-8 px-2.5 text-xs font-bold text-cyan-400 gap-1">
                  <span>{showPdfEngine ? "Fold" : "Open"}</span>
                  {showPdfEngine ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </Button>
              </div>
            </div>
          </CardHeader>

          {(showPdfEngine || Boolean(pdfError)) && (
          <CardContent className="pt-3 border-t border-white/10 space-y-3 animate-in fade-in duration-200">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
              <div className="md:col-span-4 space-y-2">
                <input
                  ref={pdfFileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md"
                  onChange={handleExtractPdfFile}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => pdfFileInputRef.current?.click()}
                  disabled={isExtractingPdf}
                  className="w-full h-24 border-2 border-dashed border-cyan-500/35 hover:border-cyan-400/60 bg-cyan-500/5 hover:bg-cyan-500/10 flex flex-col gap-1.5 rounded-xl"
                >
                  {isExtractingPdf ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin text-cyan-400" />
                      <span className="text-xs font-bold text-cyan-300">Fetching PDF Content...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-5 h-5 text-cyan-400" />
                      <span className="text-xs font-black text-white">
                        {pdfContext ? `Loaded: ${pdfContext.fileName}` : "Upload & Fetch PDF"}
                      </span>
                      <span className="text-[10px] text-muted-foreground">PDF, TXT, or MD via unpdf extractor</span>
                    </>
                  )}
                </Button>
                {pdfContext?.detectedTopics && pdfContext.detectedTopics.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {pdfContext.detectedTopics.map((topic, idx) => (
                      <Badge key={idx} variant="outline" className="text-[10px] border-cyan-500/30 text-cyan-300">
                        {topic}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="md:col-span-8 space-y-2">
                <Textarea
                  rows={3}
                  value={pastedPdfInput}
                  onChange={(e) => setPastedPdfInput(e.target.value)}
                  placeholder="Fetched PDF text appears here automatically, or paste project notes / resume bullets / syllabus topics to cross-question & verify..."
                  className="bg-black/40 border-white/15 text-xs sm:text-sm font-mono rounded-xl resize-y"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleApplyPastedPdfText}
                      disabled={!pastedPdfInput.trim()}
                      className="text-xs font-bold h-8 rounded-lg border-white/15"
                    >
                      <Check className="w-3.5 h-3.5 mr-1 text-emerald-400" /> Use Notes in Chat &amp; Voice
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleGeneratePdfVerifiedQuestions}
                      disabled={isGeneratingFromPdf || (!pdfContext && !pastedPdfInput.trim())}
                      className="text-xs font-black h-8 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white"
                    >
                      {isGeneratingFromPdf ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Generating &amp; Verifying...
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3.5 h-3.5 mr-1.5" /> Generate Verified PDF Questions
                        </>
                      )}
                    </Button>
                    {pdfContext && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={handleClearPdfContext}
                        className="h-8 px-2 text-rose-400 hover:text-rose-300 text-xs"
                      >
                        <Trash2 className="w-3.5 h-3.5 mr-1" /> Clear
                      </Button>
                    )}
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    Works across Assessment, Coach Chat &amp; Live Voice Call
                  </span>
                </div>
              </div>
            </div>

            {pdfError && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{pdfError}</span>
              </div>
            )}
          </CardContent>
          )}
        </Card>
      )}

      {/* --- STANDARD ASSESSMENT (Text Mock Interview) --- */}
      {(activeTab === "setup" || mockInterview) && (
        <>
          {mockInterview && mockInterview.status === "running" ? (
            <Card className="border-2 border-indigo-500/20 bg-indigo-500/5 shadow-2xl">
              <CardHeader className="border-b border-indigo-500/10 bg-indigo-500/5">
                <div className="flex justify-between items-center mb-2">
                  <CardTitle className="flex items-center gap-2 text-lg font-black text-indigo-500">
                    <Users className="w-5 h-5" /> Live Assessment
                  </CardTitle>
                  <span className="text-xs font-bold text-muted-foreground uppercase tracking-widest">
                    Question {mockInterview.currentQuestionIndex + 1} / {mockInterview.questions.length}
                  </span>
                </div>
                <div className="w-full bg-muted h-2.5 rounded-full overflow-hidden">
                  <div
                    className="bg-indigo-500 h-full transition-all duration-300"
                    style={{ width: `${((mockInterview.currentQuestionIndex + 1) / mockInterview.questions.length) * 100}%` }}
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-6 pt-6">
                {mockInterview.questions[mockInterview.currentQuestionIndex] ? (
                  <>
                    <div className="space-y-2">
                      <Badge className="bg-indigo-500 text-white border-none">{mockInterview.questions[mockInterview.currentQuestionIndex].category}</Badge>
                      <h2 className="text-xl md:text-2xl font-black leading-snug">{mockInterview.questions[mockInterview.currentQuestionIndex].prompt}</h2>
                    </div>
                    <Textarea
                      value={currentAnswer}
                      onChange={(e) => setCurrentAnswer(e.target.value)}
                      placeholder="Type your explanation or pseudocode answer here..."
                      className="h-52 resize-none border-2 p-4 leading-relaxed font-mono"
                      disabled={isSubmitting || isVerifyingAnswer}
                    />

                    {mockInterview.questions[mockInterview.currentQuestionIndex].crossQuestion && (
                      <div
                        onClick={() => setIsCrossCardFlipped((v) => !v)}
                        className="cursor-pointer select-none [perspective:1000px]"
                      >
                        <div
                          className={`relative transition-transform duration-500 [transform-style:preserve-3d] ${
                            isCrossCardFlipped ? "[transform:rotateY(180deg)]" : ""
                          }`}
                        >
                          {/* Front of Cross-Question Flip Card */}
                          <div className="[backface-visibility:hidden] p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <GitBranch className="w-4 h-4 text-amber-400 shrink-0" />
                              <span className="font-black uppercase text-[11px] text-amber-300">
                                Cross-Question Challenge Available
                              </span>
                            </div>
                            <span className="text-[11px] font-bold text-amber-400 flex items-center gap-1 shrink-0">
                              <RotateCw className="w-3 h-3" /> Flip to Reveal
                            </span>
                          </div>
                          {/* Back of Cross-Question Flip Card */}
                          <div className="[backface-visibility:hidden] [transform:rotateY(180deg)] absolute inset-0 p-3 rounded-xl bg-amber-950/90 border border-amber-400/50 text-xs text-amber-100 flex items-center justify-between gap-2">
                            <span className="leading-snug line-clamp-2">
                              {mockInterview.questions[mockInterview.currentQuestionIndex].crossQuestion}
                            </span>
                            <span className="text-[10px] font-bold text-amber-300 shrink-0">Flip Back</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {activeAnswerCheck && (
                      <div className={`p-4 rounded-xl border-2 space-y-2.5 text-xs ${
                        activeAnswerCheck.verdict === "verified"
                          ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-200"
                          : activeAnswerCheck.verdict === "partial"
                          ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
                          : "bg-rose-500/10 border-rose-500/40 text-rose-200"
                      }`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-black uppercase">
                            <SearchCheck className="w-4 h-4" />
                            <span>
                              Verification: {activeAnswerCheck.verdict === "verified" ? "Verified Accurate" : activeAnswerCheck.verdict === "partial" ? "Partially Verified" : "Needs Correction"} ({activeAnswerCheck.score}%)
                            </span>
                          </div>
                          <Badge variant="outline" className="text-[10px] font-mono">
                            {activeAnswerCheck.engine}
                          </Badge>
                        </div>
                        <p className="font-medium leading-relaxed">{activeAnswerCheck.factCheckSummary}</p>
                        {activeAnswerCheck.missingKeyPoints?.length > 0 && (
                          <div className="text-[11px] opacity-90">
                            <strong>Missing Key Points:</strong> {activeAnswerCheck.missingKeyPoints.join(" • ")}
                          </div>
                        )}
                        <div className="p-2.5 rounded-lg bg-black/30 border border-white/10">
                          <span className="font-black uppercase text-[10px] text-cyan-300 block mb-0.5">
                            Interviewer Cross-Question:
                          </span>
                          <span>{activeAnswerCheck.crossQuestion}</span>
                        </div>
                        {activeAnswerCheck.improvedAnswerHint && (
                          <div className="text-[11px] opacity-80">
                            <strong>Hint:</strong> {activeAnswerCheck.improvedAnswerHint}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-3 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleVerifyCurrentAnswer}
                        disabled={isSubmitting || isVerifyingAnswer || !currentAnswer.trim()}
                        size="lg"
                        className="h-12 border-2 border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 font-bold"
                      >
                        {isVerifyingAnswer ? <RefreshCw className="w-4 h-4 animate-spin mr-2" /> : <SearchCheck className="w-4 h-4 mr-2" />}
                        Verify & Cross-Question
                      </Button>
                      <Button onClick={handleSubmitAnswer} disabled={isSubmitting || !currentAnswer.trim()} size="lg" className="flex-1 h-12 font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-lg">
                        {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin mr-2" /> : null}
                        {mockInterview.currentQuestionIndex === mockInterview.questions.length - 1 ? "Submit & Evaluate with AI" : "Next Question"}
                      </Button>
                      <Button onClick={resetInterview} variant="outline" size="lg" className="h-12 border-2 text-destructive hover:bg-destructive/10 hover:text-destructive">
                        End Early
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="py-12 text-center text-muted-foreground font-bold">Error loading question. Please skip.</div>
                )}
              </CardContent>
            </Card>
          ) : showResults && mockInterview ? (
            <Card className="border-4 border-indigo-500 shadow-2xl overflow-hidden animate-in zoom-in duration-500">
              <CardHeader className="bg-indigo-500/10 border-b border-indigo-500/20 py-8">
                <div className="flex justify-center mb-4">
                  <div className="w-20 h-20 bg-green-500/20 border-2 border-green-500 rounded-full flex items-center justify-center text-green-500 animate-bounce">
                    <CheckCircle className="w-12 h-12" />
                  </div>
                </div>
                <CardTitle className="text-3xl font-black text-center">AI Evaluation Complete</CardTitle>
                <p className="text-center text-muted-foreground font-medium mt-1">Powered by Google Gemini</p>
              </CardHeader>
              <CardContent className="space-y-6 pt-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-muted/40 border-2 p-5 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2">Technical Score</p>
                    <p className="text-6xl font-black text-indigo-500">{mockInterview.score}</p>
                  </div>
                  <div className="bg-muted/40 border-2 p-5 rounded-2xl flex flex-col items-center justify-center">
                    <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-2">Job Readiness</p>
                    <p className="text-6xl font-black text-green-500">{mockInterview.readinessScore}%</p>
                  </div>
                </div>
                {feedbackSummary && (
                  <Card className="border-2 border-indigo-500/20 bg-indigo-500/5">
                    <CardContent className="pt-5 space-y-3">
                      <h4 className="font-black text-sm uppercase tracking-wider text-indigo-500 flex items-center gap-2"><Sparkles className="w-5 h-5" /> AI Coach Feedback</h4>
                      <p className="text-sm font-medium text-muted-foreground leading-relaxed">{feedbackSummary}</p>
                    </CardContent>
                  </Card>
                )}
                <div>
                  <h3 className="font-black text-xs uppercase tracking-wider mb-3 text-muted-foreground">Performance Breakdown</h3>
                  <div className="space-y-3">
                    <div className="flex justify-between items-center p-3 bg-muted/40 rounded-lg">
                      <span className="font-bold">Communication Delivery</span>
                      <Badge className="bg-indigo-500 text-white">{commScore}%</Badge>
                    </div>
                    <div className="flex justify-between items-center p-3 bg-muted/40 rounded-lg">
                      <span className="font-bold">Technical Accuracy</span>
                      <Badge className="bg-emerald-500 text-white">{techScore}%</Badge>
                    </div>
                    <div className="flex justify-between items-center p-3 bg-muted/40 rounded-lg">
                      <span className="font-bold">Problem Solving Strategy</span>
                      <Badge className="bg-purple-500 text-white">{solveScore}%</Badge>
                    </div>
                  </div>
                </div>
                <Button onClick={resetInterview} size="lg" className="w-full h-12 font-black bg-indigo-600 hover:bg-indigo-700 text-white mt-4">
                  Back to Setup
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
              <Card className="border-2 border-indigo-500/15 shadow-xl">
                <CardHeader className="bg-muted/10 border-b p-4 sm:p-5">
                  <CardTitle className="text-base sm:text-lg font-black text-indigo-400">
                    1. Select Topic &amp; Question Options
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Choose your topic and question style below — matching questions auto-fill in the Question Bank.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 p-4 sm:p-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase text-muted-foreground">Topic / Focus Area</label>
                      <Select
                        value={selectedCategory}
                        onValueChange={(cat) => handleSelectTopicAndAutoFill(cat)}
                      >
                        <SelectTrigger className="h-11 border-2 rounded-xl font-bold text-xs sm:text-sm">
                          <SelectValue placeholder="Choose a Topic..." />
                        </SelectTrigger>
                        <SelectContent>
                          {categories.map((cat) => (
                            <SelectItem key={cat} value={cat} className="font-bold">
                              {cat}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase text-muted-foreground">Difficulty</label>
                      <Select
                        value={selectedDifficulty}
                        onValueChange={(diff) => {
                          setSelectedDifficulty(diff)
                          if (selectedCategory) loadQuestions(selectedCategory, diff)
                        }}
                      >
                        <SelectTrigger className="h-11 border-2 rounded-xl font-bold text-xs sm:text-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {difficulties.map((diff) => (
                            <SelectItem key={diff} value={diff} className="font-bold">
                              {diff.toUpperCase()}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {/* Question Type / Generation Option */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase text-muted-foreground">Question Option</label>
                      <Select
                        value={questionStyle}
                        onValueChange={(val: any) => setQuestionStyle(val)}
                      >
                        <SelectTrigger className="h-10 border-2 rounded-xl font-bold text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="conceptual">Conceptual &amp; Fundamentals</SelectItem>
                          <SelectItem value="coding">Coding &amp; Implementation</SelectItem>
                          <SelectItem value="scenario">Real-World Scenario</SelectItem>
                          <SelectItem value="cross_question">Cross-Question Deep Dive</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase text-muted-foreground">Specific Sub-Topic (Auto-Fill)</label>
                      <Input
                        value={customTopicText}
                        onChange={(e) => setCustomTopicText(e.target.value)}
                        placeholder={selectedCategory ? `e.g. ${selectedCategory} Hooks / Patterns` : "Pick a topic or type sub-topic..."}
                        className="h-10 border-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>

                  {/* Quick Topic Presets to Auto-Fill in 1 Tap */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold uppercase text-muted-foreground block">Quick Topic Presets</span>
                    <div className="flex flex-wrap gap-1.5">
                      {HIGH_PROB_TOPICS.slice(0, 6).map((preset, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleSelectTopicAndAutoFill(preset.category, preset.difficulty, preset.label)}
                          className={`text-[11px] px-2.5 py-1 rounded-lg border font-bold transition-all ${
                            selectedCategory === preset.category && customTopicText === preset.label
                              ? "border-indigo-500 bg-indigo-500/20 text-indigo-300"
                              : "border-white/10 bg-muted/30 text-muted-foreground hover:text-foreground hover:border-indigo-500/40"
                          }`}
                        >
                          {preset.category}: {preset.label.split(":")[1]?.trim() || preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!selectedCategory || isGeneratingQuestions}
                      onClick={() => handleGenerateQuestions()}
                      className="h-11 sm:flex-1 border-2 border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 font-bold text-xs sm:text-sm"
                    >
                      {isGeneratingQuestions ? (
                        <RefreshCw className="w-4 h-4 animate-spin mr-1.5" />
                      ) : (
                        <Sparkles className="w-4 h-4 mr-1.5" />
                      )}
                      Auto-Fill {generateCount} Questions
                    </Button>
                    <Button
                      onClick={startMockInterview}
                      size="lg"
                      className="h-11 sm:flex-1 font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-xl text-xs sm:text-sm"
                      disabled={isStarting || !selectedCategory}
                    >
                      {isStarting ? <RefreshCw className="w-4 h-4 animate-spin mr-2" /> : <Play className="w-4 h-4 mr-2" />}
                      Begin Mock Interview
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-2 border-slate-500/15 shadow-xl">
                <CardHeader className="bg-muted/10 border-b p-3.5 sm:p-4 flex flex-row flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-base sm:text-lg font-black text-slate-200">
                      Question Bank ({questions.length})
                    </CardTitle>
                    {questions.some((q) => q.source === "pdf") && (
                      <Badge className="bg-cyan-500/20 text-cyan-300 border-cyan-500/30 text-[10px]">
                        PDF Ready
                      </Badge>
                    )}
                  </div>

                  {/* Flip Deck vs List View Switcher */}
                  <div className="flex items-center gap-1 bg-background/70 p-0.5 rounded-lg border border-white/10">
                    <button
                      type="button"
                      onClick={() => setBankViewMode("flip")}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all ${
                        bankViewMode === "flip" ? "bg-indigo-600 text-white" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Layers className="w-3 h-3" /> Flip Cards
                    </button>
                    <button
                      type="button"
                      onClick={() => setBankViewMode("list")}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                        bankViewMode === "list" ? "bg-indigo-600 text-white" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      List
                    </button>
                  </div>
                </CardHeader>

                <CardContent className="p-3.5 sm:p-5 space-y-3.5">
                  {questions.length === 0 ? (
                    <div className="py-10 text-center space-y-2.5 border-2 border-dashed border-indigo-500/20 rounded-2xl px-4">
                      <Layers className="w-8 h-8 text-indigo-400 mx-auto opacity-80" />
                      <p className="text-sm font-black text-foreground">
                        {selectedCategory
                          ? `No ${selectedCategory} questions yet`
                          : "Select a Topic to Auto-Fill Questions"}
                      </p>
                      <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                        {selectedCategory
                          ? `Click "Auto-Fill ${generateCount} Questions" to generate ${selectedDifficulty} ${questionStyle.replace("_", " ")} cards for ${selectedCategory}.`
                          : "Pick a Topic & Question Option on the left (or tap a Quick Topic Preset) to load your interactive flip cards."}
                      </p>
                    </div>
                  ) : bankViewMode === "flip" ? (
                    /* --- Interactive 3D Flipping Flashcard Deck --- */
                    (() => {
                      const safeIdx = Math.min(flipCardIndex, questions.length - 1)
                      const activeQ = questions[safeIdx]
                      return (
                        <div className="space-y-3">
                          <div
                            onClick={() => setIsMainCardFlipped((v) => !v)}
                            className="cursor-pointer select-none [perspective:1200px]"
                          >
                            <div
                              className={`relative min-h-[220px] sm:min-h-[240px] w-full transition-transform duration-500 [transform-style:preserve-3d] ${
                                isMainCardFlipped ? "[transform:rotateY(180deg)]" : ""
                              }`}
                            >
                              {/* FRONT FACE */}
                              <div className="absolute inset-0 [backface-visibility:hidden] rounded-2xl border-2 border-indigo-500/30 bg-gradient-to-br from-slate-900/95 via-indigo-950/35 to-slate-950/95 p-4 sm:p-5 flex flex-col justify-between shadow-xl">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap gap-1.5 items-center">
                                    <Badge className="bg-slate-500/20 text-slate-300 text-[10px]">{activeQ.category}</Badge>
                                    <Badge className={`${difficultyColors[activeQ.difficulty] || "bg-indigo-500"} text-white text-[10px]`}>
                                      {activeQ.difficulty}
                                    </Badge>
                                    {activeQ.source === "pdf" && (
                                      <Badge className="bg-cyan-500/20 text-cyan-300 text-[10px]">From PDF</Badge>
                                    )}
                                    {activeQ.verificationStatus === "verified" && (
                                      <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px]">
                                        <ShieldCheck className="w-3 h-3 mr-1" /> {activeQ.verificationScore ? `${activeQ.verificationScore}%` : "Verified"}
                                      </Badge>
                                    )}
                                  </div>
                                  <span className="text-[11px] font-mono text-muted-foreground">
                                    #{safeIdx + 1}/{questions.length}
                                  </span>
                                </div>

                                <p className="text-sm sm:text-base font-black text-white leading-relaxed my-3 line-clamp-4">
                                  {activeQ.prompt}
                                </p>

                                <div className="flex items-center justify-between text-[11px] text-indigo-300 font-bold pt-2 border-t border-white/10">
                                  <span className="flex items-center gap-1.5">
                                    <RotateCw className="w-3.5 h-3.5" /> Tap card to flip for Cross-Q &amp; Key Points
                                  </span>
                                  <span>Front</span>
                                </div>
                              </div>

                              {/* BACK FACE */}
                              <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)] rounded-2xl border-2 border-cyan-500/40 bg-gradient-to-br from-slate-950 via-cyan-950/35 to-indigo-950/40 p-4 sm:p-5 flex flex-col justify-between shadow-xl overflow-y-auto">
                                <div className="space-y-2.5">
                                  <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                                    <span className="text-[11px] font-black uppercase tracking-wider text-cyan-300">
                                      Cross-Question &amp; Verification
                                    </span>
                                    <span className="text-[10px] font-bold text-cyan-400 flex items-center gap-1">
                                      <RotateCw className="w-3 h-3" /> Back
                                    </span>
                                  </div>

                                  {activeQ.crossQuestion ? (
                                    <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg p-2.5 leading-relaxed">
                                      <strong className="text-amber-400">Cross-Q:</strong> {activeQ.crossQuestion}
                                    </p>
                                  ) : (
                                    <p className="text-xs text-muted-foreground italic">
                                      No cross-question generated yet — click Recheck below to generate one.
                                    </p>
                                  )}

                                  {activeQ.expectedKeyPoints && activeQ.expectedKeyPoints.length > 0 && (
                                    <div className="text-[11px] text-emerald-200/90 space-y-1">
                                      <span className="font-black uppercase text-[10px] text-emerald-400">Expected Key Points:</span>
                                      <p className="leading-snug">{activeQ.expectedKeyPoints.slice(0, 3).join(" • ")}</p>
                                    </div>
                                  )}

                                  {activeQ.recheckNotes && (
                                    <p className="text-[11px] text-slate-300/80 leading-snug">{activeQ.recheckNotes}</p>
                                  )}
                                </div>

                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex flex-wrap items-center justify-between gap-2 pt-2 mt-2 border-t border-white/10"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={recheckingId === activeQ._id}
                                      onClick={() => handleRecheckQuestion(activeQ._id, activeQ.prompt, false)}
                                      className="h-7 px-2.5 text-[11px] font-bold border-cyan-500/40 text-cyan-300"
                                    >
                                      {recheckingId === activeQ._id ? (
                                        <RefreshCw className="w-3 h-3 animate-spin mr-1" />
                                      ) : (
                                        <SearchCheck className="w-3 h-3 mr-1" />
                                      )}
                                      Recheck
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setChatInput(`Practice this interview question with me: "${activeQ.prompt}"`)
                                        setActiveTab("chat")
                                      }}
                                      className="h-7 px-2.5 text-[11px] font-bold border-purple-500/40 text-purple-300"
                                    >
                                      <MessageSquare className="w-3 h-3 mr-1" /> Coach Chat
                                    </Button>
                                  </div>
                                  <span className="text-[10px] text-cyan-300 font-bold">Tap card to flip front</span>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Deck Controls */}
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setIsMainCardFlipped(false)
                                setFlipCardIndex((i) => (i - 1 + questions.length) % questions.length)
                              }}
                              className="h-8 px-3 text-xs font-bold gap-1"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" /> Prev
                            </Button>

                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setIsMainCardFlipped((v) => !v)}
                              className="h-8 px-3 text-xs font-black text-indigo-400 gap-1.5"
                            >
                              <RotateCw className="w-3.5 h-3.5" /> {isMainCardFlipped ? "Show Question" : "Flip Answer / Cross-Q"}
                            </Button>

                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setIsMainCardFlipped(false)
                                setFlipCardIndex((i) => (i + 1) % questions.length)
                              }}
                              className="h-8 px-3 text-xs font-bold gap-1"
                            >
                              Next <ChevronRight className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      )
                    })()
                  ) : (
                    /* --- Compact Flippable List View --- */
                    <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                      {questions.slice(0, 8).map((q) => {
                        const isFlipped = flippedCardIds.has(q._id)
                        return (
                          <div
                            key={q._id}
                            onClick={() =>
                              setFlippedCardIds((prev) => {
                                const next = new Set(prev)
                                if (next.has(q._id)) next.delete(q._id)
                                else next.add(q._id)
                                return next
                              })
                            }
                            className="border rounded-xl p-3 space-y-2 cursor-pointer hover:border-indigo-500/40 hover:bg-muted/20 transition-all"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs sm:text-sm font-bold leading-snug flex-1">{q.prompt}</p>
                              <span className="text-[10px] font-bold text-indigo-400 flex items-center gap-1 shrink-0">
                                <RotateCw className="w-3 h-3" /> {isFlipped ? "Front" : "Flip"}
                              </span>
                            </div>

                            {!isFlipped ? (
                              <div className="flex flex-wrap gap-1.5 items-center">
                                <Badge className="bg-slate-500/20 text-slate-300 text-[10px]">{q.category}</Badge>
                                <Badge className={`${difficultyColors[q.difficulty] || "bg-indigo-500"} text-white text-[10px]`}>
                                  {q.difficulty}
                                </Badge>
                                {q.verificationStatus === "verified" && (
                                  <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px]">
                                    <ShieldCheck className="w-3 h-3 mr-1" /> {q.verificationScore ? `${q.verificationScore}%` : "Verified"}
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-2 pt-1 border-t border-white/10 animate-in fade-in duration-200" onClick={(e) => e.stopPropagation()}>
                                {q.crossQuestion && (
                                  <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                                    <strong>Cross-Q:</strong> {q.crossQuestion}
                                  </p>
                                )}
                                {q.recheckNotes && <p className="text-[10px] text-muted-foreground">{q.recheckNotes}</p>}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={recheckingId === q._id}
                                  onClick={() => handleRecheckQuestion(q._id, q.prompt, false)}
                                  className="h-7 px-2 text-[10px] font-bold border-cyan-500/30 text-cyan-400"
                                >
                                  {recheckingId === q._id ? <RefreshCw className="w-3 h-3 animate-spin mr-1" /> : <SearchCheck className="w-3 h-3 mr-1" />}
                                  Recheck
                                </Button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Folded Quick Tools (Verify Custom Question & AI Generator) */}
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCustomVerifyBox((v) => !v)}
                        className="text-xs font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{showCustomVerifyBox ? "Hide Custom Verify" : "Verify Custom Question"}</span>
                        {showCustomVerifyBox ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowAiGeneratorBar((v) => !v)}
                        className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{showAiGeneratorBar ? "Hide AI Generate" : "AI Generate More"}</span>
                        {showAiGeneratorBar ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    </div>

                    {showCustomVerifyBox && (
                      <div className="flex flex-col sm:flex-row gap-2 animate-in fade-in duration-200">
                        <Input
                          value={customVerifyPrompt}
                          onChange={(e) => setCustomVerifyPrompt(e.target.value)}
                          placeholder="Paste or type a question to verify & add cross-question..."
                          className="text-xs h-9 flex-1"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={recheckingId === "custom" || !customVerifyPrompt.trim()}
                          onClick={() => handleRecheckQuestion("custom", customVerifyPrompt, true)}
                          className="h-9 px-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0"
                        >
                          {recheckingId === "custom" ? <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
                          Verify &amp; Add
                        </Button>
                      </div>
                    )}

                    {showAiGeneratorBar && (
                      <div className="flex flex-wrap gap-2 items-center pt-1 animate-in fade-in duration-200">
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={generateCount}
                          onChange={(e) => setGenerateCount(Number(e.target.value || 1))}
                          className="w-16 p-1.5 text-xs border rounded-md font-bold bg-background"
                        />
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <input type="checkbox" checked={personalize} onChange={(e) => setPersonalize(e.target.checked)} /> Personalized
                        </label>
                        <Button
                          onClick={() => handleGenerateQuestions()}
                          disabled={!selectedCategory || isGeneratingQuestions}
                          size="sm"
                          className="ml-auto h-8 text-xs font-bold"
                        >
                          {isGeneratingQuestions ? "Generating..." : "Generate"}
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}

      {/* --- AI COACH CHAT (Real OpenAI) --- */}
      {activeTab === "chat" && !mockInterview && (
        <Card className="border-2 border-purple-500/20 shadow-2xl max-w-4xl mx-auto h-[480px] sm:h-[580px] flex flex-col">
          <CardHeader className="bg-purple-500/10 border-b flex flex-row items-center gap-3">
            <div className="p-2 bg-purple-500/20 rounded-lg text-purple-600"><Bot className="w-6 h-6" /></div>
            <div className="flex-1">
              <CardTitle className="text-lg font-black text-purple-600">AI Career Coach</CardTitle>
              <CardDescription className="font-bold">Powered by Google Gemini — Ask anything about technical interviews, resumes, or code.</CardDescription>
            </div>
            <Badge className="bg-purple-500 text-white text-[10px] font-bold">LIVE AI</Badge>
          </CardHeader>
          <CardContent className="flex-1 p-6 overflow-y-auto space-y-6" ref={chatScrollRef}>
            {chatMessages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === "ai" ? "justify-start" : "justify-end"}`}>
                <div className={`max-w-[80%] rounded-2xl px-5 py-3 text-sm font-medium ${msg.role === "ai" ? "bg-muted/60 border text-foreground" : "bg-purple-600 text-white"}`}>
                  {msg.content}
                </div>
              </div>
            ))}
            {isChatLoading && (
              <div className="flex justify-start">
                <div className="bg-muted/60 border rounded-2xl px-5 py-3 flex gap-1 items-center">
                  <div className="w-2 h-2 rounded-full bg-purple-500 animate-bounce" />
                  <div className="w-2 h-2 rounded-full bg-purple-500 animate-bounce delay-75" />
                  <div className="w-2 h-2 rounded-full bg-purple-500 animate-bounce delay-150" />
                </div>
              </div>
            )}
          </CardContent>
          <CardFooter className="p-4 border-t bg-muted/10 flex-col gap-2">
            <div className="flex flex-wrap gap-1.5 w-full">
              <button
                type="button"
                onClick={() => handleSendChatMessage("Verify my last answer technically and ask me a strict follow-up cross-question.")}
                disabled={isChatLoading}
                className="text-[11px] px-2.5 py-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 font-bold"
              >
                Verify & Cross-Question Me
              </button>
              {pdfContext && (
                <button
                  type="button"
                  onClick={() => handleSendChatMessage(`Ask me a tough cross-question directly from my uploaded PDF (${pdfContext.fileName}) and verify my understanding.`)}
                  disabled={isChatLoading}
                  className="text-[11px] px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 font-bold"
                >
                  Quiz & Cross-Check My PDF
                </button>
              )}
            </div>
            <div className="flex w-full gap-2 relative">
              <Input
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                onKeyDown={e => e.key === "Enter" && !e.shiftKey && handleSendChatMessage()}
                placeholder="Message your AI coach..."
                className="h-14 bg-background pr-16 font-medium border-2"
                disabled={isChatLoading}
              />
              <Button
                onClick={() => handleSendChatMessage()}
                disabled={isChatLoading || !chatInput.trim()}
                className="absolute right-2 top-2 h-10 w-10 p-0 rounded-xl bg-purple-600 hover:bg-purple-700"
              >
                <Send className="w-4 h-4 text-white" />
              </Button>
            </div>
          </CardFooter>
        </Card>
      )}

      {/* --- LIVE VOICE CALL (Professional, Natural 1-on-1 Voice Conversation + 10h Rate Limit) --- */}
      {activeTab === "voice" && !mockInterview && (
        <Card className={`border-2 shadow-2xl max-w-2xl mx-auto transition-colors duration-300 overflow-hidden ${isCalling ? "border-emerald-500/50 bg-background" : "border-white/10 bg-slate-950/70"}`}>
          {/* Clean Professional Header */}
          <CardHeader className="p-4 sm:p-5 border-b border-white/10 bg-muted/10">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 border ${
                  isCalling
                    ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-400"
                    : "bg-indigo-500/15 border-indigo-500/30 text-indigo-400"
                }`}>
                  {isAiSpeaking ? (
                    <Volume2 className="w-5 h-5 animate-pulse" />
                  ) : isListening ? (
                    <Mic className="w-5 h-5 text-indigo-400 animate-pulse" />
                  ) : (
                    <PhoneCall className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-base sm:text-lg font-black text-white truncate">
                    AI Voice Interviewer
                  </CardTitle>
                  <CardDescription className="text-xs flex items-center gap-2 flex-wrap">
                    <span>{isCalling ? `Live Call • ${formatDuration(callDuration)}` : `${selectedCategory || "Basics"} • ${selectedDifficulty}`}</span>
                    {isCalling && (
                      <span className="text-emerald-400 font-bold">
                        • {isAiSpeaking ? "Speaking" : isListening ? "Listening" : isAiThinking ? "Thinking..." : "Connected"}
                      </span>
                    )}
                  </CardDescription>
                </div>
              </div>

              {/* 10-Hour Auto-Refresh Rate Limit Indicator */}
              {voiceQuota && (
                <div className={`text-[11px] font-bold px-2.5 py-1 rounded-full border shrink-0 ${
                  voiceQuota.remaining <= 0
                    ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
                    : voiceQuota.remaining <= 4
                    ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                    : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                }`}>
                  {voiceQuota.remaining}/{voiceQuota.limit} turns • Resets {formatResetRemaining(voiceQuota.resetAt, voiceQuota.resetInSeconds)}
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="p-4 sm:p-6 space-y-4">
            {/* Pre-Call Minimal Setup */}
            {!isCalling && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1 text-left">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Topic</label>
                    <Select value={selectedCategory || "Basics"} onValueChange={setSelectedCategory}>
                      <SelectTrigger className="h-10 font-semibold bg-background text-xs sm:text-sm">
                        <SelectValue placeholder="Select topic" />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map((c) => (
                          <SelectItem key={c} value={c}>{c}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1 text-left">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Level</label>
                    <Select value={selectedDifficulty} onValueChange={setSelectedDifficulty}>
                      <SelectTrigger className="h-10 font-semibold bg-background text-xs sm:text-sm">
                        <SelectValue placeholder="Select level" />
                      </SelectTrigger>
                      <SelectContent>
                        {difficulties.map((d) => (
                          <SelectItem key={d} value={d}>{d}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Folded More Options (Quick Topics & Auto-Listen) */}
                <div className="border-t border-white/10 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowVoiceOptions((v) => !v)}
                    className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                  >
                    <span>{showVoiceOptions ? "Hide Options" : "Quick Topics & Mic Settings"}</span>
                    {showVoiceOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>

                  {showVoiceOptions && (
                    <div className="pt-3 space-y-3 animate-in fade-in duration-200">
                      <div className="flex flex-wrap gap-1.5">
                        {HIGH_PROB_TOPICS.slice(0, 6).map((topic, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => {
                              setSelectedCategory(topic.category)
                              setSelectedDifficulty(topic.difficulty)
                            }}
                            className={`text-[11px] px-2.5 py-1 rounded-lg border font-medium transition-all ${
                              selectedCategory === topic.category && selectedDifficulty === topic.difficulty
                                ? "bg-indigo-600 text-white border-indigo-500"
                                : "bg-background hover:bg-muted text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {topic.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between text-xs pt-1 border-t border-white/10">
                        <span className="text-muted-foreground">Auto-listen after interviewer speaks</span>
                        <button
                          type="button"
                          onClick={() => setAutoListen(!autoListen)}
                          className={`px-2.5 py-1 rounded-full font-bold text-[11px] ${autoListen ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground"}`}
                        >
                          {autoListen ? "Auto" : "Manual"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Natural 1-on-1 Conversation Thread (During Call) */}
            {isCalling ? (
              <div className="space-y-3">
                <div
                  ref={voiceScrollRef}
                  className="bg-muted/20 border border-white/10 rounded-2xl p-3.5 sm:p-4 max-h-[300px] sm:max-h-[340px] overflow-y-auto space-y-3"
                >
                  {voiceConvHistory.map((msg, i) => (
                    <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${
                          msg.role === "user"
                            ? "bg-indigo-600 text-white rounded-br-sm"
                            : "bg-slate-900 border border-white/10 text-slate-100 rounded-bl-sm"
                        }`}
                      >
                        <span className="text-[10px] font-bold uppercase tracking-wider opacity-70 block mb-0.5">
                          {msg.role === "user" ? "You" : "Interviewer"}
                        </span>
                        {msg.content}
                      </div>
                    </div>
                  ))}

                  {isAiThinking && (
                    <div className="flex justify-start">
                      <div className="bg-slate-900 border border-white/10 rounded-2xl px-3.5 py-2.5 text-xs text-muted-foreground flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                        <span>Thinking...</span>
                      </div>
                    </div>
                  )}
                </div>

                {voiceVerdict?.factCheckNote && (
                  <div className="text-[11px] text-cyan-300/90 bg-cyan-500/10 border border-cyan-500/20 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                    <span>{voiceVerdict.factCheckNote}</span>
                    {voiceVerdict.verdict && (
                      <Badge className={`text-[10px] shrink-0 ${
                        voiceVerdict.verdict === "verified"
                          ? "bg-emerald-600 text-white"
                          : voiceVerdict.verdict === "needs_correction"
                          ? "bg-rose-600 text-white"
                          : "bg-amber-500 text-black"
                      }`}>
                        {voiceVerdict.verdict === "verified" ? "Accurate" : voiceVerdict.verdict === "needs_correction" ? "Needs Fix" : "Follow-Up"}
                      </Badge>
                    )}
                  </div>
                )}

                {/* Natural Reply Bar (Mic + Text + End Call) */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <div className="flex items-center gap-2 flex-1">
                    <Button
                      onClick={toggleMic}
                      variant={isListening ? "default" : "outline"}
                      size="icon"
                      disabled={isAiThinking || Boolean(voiceQuota && voiceQuota.remaining <= 0)}
                      className={`h-11 w-11 rounded-full shrink-0 ${
                        isListening ? "bg-indigo-600 hover:bg-indigo-700 text-white animate-pulse" : "border-white/20"
                      }`}
                      title={isListening ? "Stop Listening" : "Speak Answer"}
                    >
                      {isListening ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5 text-indigo-400" />}
                    </Button>

                    <Input
                      value={voiceInputText}
                      onChange={(e) => setVoiceInputText(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && handleSendVoiceTextInput()}
                      placeholder={isListening ? "Listening..." : "Speak or type your reply naturally..."}
                      disabled={isAiThinking || Boolean(voiceQuota && voiceQuota.remaining <= 0)}
                      className="h-11 text-xs sm:text-sm bg-background border-2 rounded-xl"
                    />
                  </div>

                  <div className="flex items-center gap-2 justify-end">
                    <Button
                      onClick={handleSendVoiceTextInput}
                      disabled={isAiThinking || !voiceInputText.trim() || Boolean(voiceQuota && voiceQuota.remaining <= 0)}
                      className="h-11 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex-1 sm:flex-initial"
                    >
                      <Send className="w-4 h-4 mr-1.5" /> Reply
                    </Button>
                    <Button
                      onClick={endVoiceCall}
                      variant="destructive"
                      className="h-11 px-4 font-bold text-xs rounded-xl"
                    >
                      <PhoneOff className="w-4 h-4 mr-1.5" /> End
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              /* Pre-Call Start Button */
              <div className="pt-1 text-center space-y-2.5">
                <Button
                  onClick={startVoiceCall}
                  disabled={Boolean(voiceQuota && voiceQuota.remaining <= 0 && Date.now() < voiceQuota.resetAt)}
                  className="w-full sm:w-auto px-8 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm shadow-lg gap-2 disabled:opacity-50"
                >
                  <PhoneCall className="w-4 h-4" />
                  {voiceQuota && voiceQuota.remaining <= 0 && Date.now() < voiceQuota.resetAt
                    ? `Limit Reached • Refreshes in ${formatResetRemaining(voiceQuota.resetAt)}`
                    : "Start Voice Conversation"}
                </Button>
                <p className="text-[11px] text-muted-foreground">
                  Up to {voiceQuota?.limit ?? 15} conversational turns every 10 hours • Auto-refreshes after 10h
                </p>
              </div>
            )}

            {/* Error / Rate Limit Banner */}
            {voiceError && (
              <div className="flex items-center gap-2 text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{voiceError}</span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

    </div>
  )
}
