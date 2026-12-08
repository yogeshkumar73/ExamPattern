"use client"

import { useState, useEffect } from "react"
import dynamic from "next/dynamic"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { 
  Upload, 
  FileText, 
  Brain, 
  Sparkles, 
  Settings2, 
  CheckCircle2, 
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Clock,
  Gauge, 
  ListOrdered, 
  FileSearch, 
  Info, 
  History, 
  BookOpen, 
  Layers, 
  Zap, 
  GraduationCap, 
  FileCode, 
  ShieldAlert, 
  X,
  Plus,
  Trash2,
  Calendar,
  CheckSquare,
  ShieldCheck,
  TrendingUp,
  Printer,
  FileCheck
} from "lucide-react"
import FileUpload from "@/components/file-upload"
import type { TopicItem } from "@/components/topic-analysis"
import { LockedServiceGate } from "@/components/locked-service-gate"
import { Spinner } from "@/components/ui/spinner"

function DynamicWorkspaceLoader() {
  return (
    <div className="w-full py-20 flex flex-col items-center justify-center gap-3 text-muted-foreground">
      <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      <span className="text-xs font-semibold tracking-wide">Loading module...</span>
    </div>
  )
}

const TopicAnalysis = dynamic(() => import("@/components/topic-analysis"), {
  loading: () => <DynamicWorkspaceLoader />,
})
const QuestionPredictor = dynamic(() => import("@/components/question-predictor"), {
  loading: () => <DynamicWorkspaceLoader />,
})
const UserOnboarding = dynamic(
  () => import("./admin-community").then((m) => m.UserOnboarding),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const AdminPanel = dynamic(
  () => import("./admin-community").then((m) => m.AdminPanel),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const PaperRepository = dynamic(
  () => import("./admin-community").then((m) => m.PaperRepository),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const PolicySection = dynamic(
  () => import("./admin-community").then((m) => m.PolicySection),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const CommunityChat = dynamic(
  () => import("./admin-community").then((m) => m.CommunityChat),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const FeedbackSection = dynamic(
  () => import("./admin-community").then((m) => m.FeedbackSection),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const WhatsAppCommunity = dynamic(
  () => import("./admin-community").then((m) => m.WhatsAppCommunity),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const StudentProfile = dynamic(
  () => import("@/components/student-profile").then((m) => m.StudentProfile),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const DeveloperSection = dynamic(
  () => import("@/components/developer-section").then((m) => m.DeveloperSection),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const SmartLab = dynamic(
  () => import("@/components/smart-lab").then((m) => m.SmartLab),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const GuiderAgent = dynamic(
  () => import("@/components/guider-agent").then((m) => m.GuiderAgent),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const ManimVideoStudio = dynamic(
  () => import("@/components/manim-video-studio").then((m) => m.ManimVideoStudio),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const BraveMlSearchStudio = dynamic(
  () => import("@/components/brave-ml-search-studio").then((m) => m.BraveMlSearchStudio),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const BattleArena = dynamic(
  () => import("@/components/battle-arena/battle-arena").then((m) => m.BattleArena),
  { loading: () => <DynamicWorkspaceLoader /> }
)
const StudentArenaRequest = dynamic(
  () => import("@/components/student-arena-request").then((m) => m.StudentArenaRequest),
  { loading: () => <DynamicWorkspaceLoader /> }
)
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useNav } from "@/hooks/use-nav"

export type HistoricalPaperItem = {
  id: string
  name: string
  academicYear: number
  text: string
  charCount: number
}

export type ExtractedQuestionItem = {
  id: string
  questionNumber: string
  academicYear: number
  marks: number
  questionText: string
  questionType: "mcq" | "short" | "long" | "written"
  topicName?: string
  mappingConfidence?: number
  needsHumanReview?: boolean
}

export type AnalysisResult = {
  extractedText: string
  sampleText?: string
  topics: TopicItem[]
  patterns: Array<{ pattern: string; description: string }>
  predictedQuestions: {
    mcq: Array<{ 
      question: string
      options: string[]
      correctAnswer: string
      explanation?: string
      difficulty?: string
      disclaimer?: string
      sourceEvidence?: string[]
    }>
    written: Array<{ 
      question: string
      marks: number
      difficulty: string
      modelAnswer?: string
      rubricChecks?: Array<{ criterion: string; result: boolean }>
      referenceSources?: string[]
      verificationStatus?: string
      disclaimer?: string
      sourceEvidence?: string[]
    }>
  }
  report?: any
  engine?: string
  protocol?: string
  tokenOptimization?: {
    rawChars: number
    compressedChars: number
    estimatedRawTokens: number
    estimatedCompressedTokens: number
    tokensSaved: number
    savingsPct: number
    compressor: string
    transformerModel: string
  }
}

export default function ExamAnalyzer() {
  const { currentStep, setStep, isRegistered, sessionUser, isAdmin } = useNav()
  const [syllabusText, setSyllabusText] = useState<string>("")
  const [papers, setPapers] = useState<HistoricalPaperItem[]>([])
  const [activePaperYear, setActivePaperYear] = useState<number>(2025)
  const [activePaperName, setActivePaperName] = useState<string>("End Semester Exam 2025")
  const [requirements, setRequirements] = useState<string>("")
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [analysisProgress, setAnalysisProgress] = useState<{ step: string; percent: number } | null>(null)
  const [protocolTelemetry, setProtocolTelemetry] = useState<{
    protocol: string
    executionTimeMs: number
    engine: string
    savingsPct?: number
    transformerModel?: string
  } | null>(null)

  // Input Controls
  const [targetYear, setTargetYear] = useState<number>(2026)
  const [difficulty, setDifficulty] = useState("Standard")
  const [paperFormat, setPaperFormat] = useState("Academic Standard")
  const [questionCount, setQuestionCount] = useState(6)
  const [outputTypes, setOutputTypes] = useState<string[]>([])
  const [hybridMode, setHybridMode] = useState(true)

  // Direct paste states for two boxes
  const [syllabusInputMode, setSyllabusInputMode] = useState<"upload" | "paste">("upload")
  const [paperInputMode, setPaperInputMode] = useState<"upload" | "paste">("upload")
  const [manualPaperText, setManualPaperText] = useState<string>("")
  const [manualPaperName, setManualPaperName] = useState<string>("Historical Paper")

  // Step 3 Subtab
  const [resultsTab, setResultsTab] = useState<"topics" | "predictions" | "report">("topics")

  // Per-User 10h Rate Limit & Student-Friendly Foldable UI State
  const [examQuota, setExamQuota] = useState<{
    limit: number
    used: number
    remaining: number
    resetAt: number
    resetInSeconds: number
  } | null>(null)
  const [showCompareEditor, setShowCompareEditor] = useState(false)
  const [showPaperMeta, setShowPaperMeta] = useState(false)

  // Session Persistence with strict multi-user isolation & auto-cleanup after read/refresh
  const userKey = sessionUser?.id || sessionUser?.email || "guest"

  const formatQuotaReset = (resetAt?: number, fallbackSecs = 36000) => {
    const secs = resetAt ? Math.max(0, Math.ceil((resetAt - Date.now()) / 1000)) : fallbackSecs
    const h = Math.floor(secs / 3600)
    const m = Math.ceil((secs % 3600) / 60)
    if (h <= 0 && m <= 0) return "Refreshing..."
    return h > 0 ? `${h}h ${m}m` : `${m}m`
  }

  const fetchExamQuota = async () => {
    try {
      const res = await fetch(`/api/analyze-paper?userId=${encodeURIComponent(userKey)}`)
      const data = await res.json()
      if (data?.success && data.rateLimit) {
        setExamQuota(data.rateLimit)
      }
    } catch {}
  }

  useEffect(() => {
    if (!["upload", "analyze", "predict"].includes(currentStep)) return
    fetchExamQuota()
    const t = setInterval(() => {
      if (examQuota && Date.now() >= examQuota.resetAt) {
        fetchExamQuota()
      }
    }, 30_000)
    return () => clearInterval(t)
  }, [currentStep, userKey, examQuota?.resetAt])

  const purgeUserExamStorage = (targetKey: string) => {
    try {
      localStorage.removeItem(`aura_syllabus_${targetKey}`)
      localStorage.removeItem(`aura_papers_${targetKey}`)
      localStorage.removeItem(`aura_old_paper_${targetKey}`)
      localStorage.removeItem(`aura_result_${targetKey}`)
      localStorage.removeItem(`aura_result_viewed_${targetKey}`)
      // Clean legacy shared keys so users never see another account's cached data
      localStorage.removeItem("aura_syllabus")
      localStorage.removeItem("aura_old_paper")
      localStorage.removeItem("aura_result")
    } catch (e) {
      console.warn("Storage cleanup warning:", e)
    }
  }

  useEffect(() => {
    try {
      const wasReadBeforeRefresh = localStorage.getItem(`aura_result_viewed_${userKey}`) === "1"
      if (wasReadBeforeRefresh) {
        // Auto-remove previously read analysis, syllabus, and old papers on page refresh
        purgeUserExamStorage(userKey)
        setSyllabusText("")
        setPapers([])
        setManualPaperText("")
        setAnalysisResult(null)
        setProtocolTelemetry(null)
        if (currentStep === "predict" || currentStep === "analyze") {
          setStep("upload")
        }
        return
      }

      const savedSyllabus = localStorage.getItem(`aura_syllabus_${userKey}`)
      const savedPapers = localStorage.getItem(`aura_papers_${userKey}`)
      const savedOldPaper = localStorage.getItem(`aura_old_paper_${userKey}`)

      setSyllabusText(savedSyllabus || "")

      if (savedPapers) {
        setPapers(JSON.parse(savedPapers))
      } else if (savedOldPaper) {
        setPapers([{
          id: "p_init_1",
          name: "Historical Paper 2025",
          academicYear: 2025,
          text: savedOldPaper,
          charCount: savedOldPaper.length
        }])
      } else {
        setPapers([])
      }

      setManualPaperText("")
      setAnalysisResult(null)
    } catch (e) {
      console.error("Failed to load user session:", e)
    }
  }, [userKey])

  // Mark results as read once displayed in Step 3 so a page refresh automatically clears and starts fresh
  useEffect(() => {
    if (analysisResult && currentStep === "predict") {
      try {
        localStorage.setItem(`aura_result_viewed_${userKey}`, "1")
      } catch {}
    }
  }, [analysisResult, currentStep, userKey])

  // Ensure browser reload/tab close immediately removes read session data for this user
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (analysisResult) {
        purgeUserExamStorage(userKey)
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => window.removeEventListener("beforeunload", handleBeforeUnload)
  }, [analysisResult, userKey])

  // Auto-cleanup hook: when user moves to another service after analyzing and generating upcoming questions,
  // automatically remove old loaded syllabus, papers, and results from storage and memory
  useEffect(() => {
    const isOtherService = !["upload", "analyze", "predict", "home"].includes(currentStep)
    if (isOtherService && analysisResult) {
      purgeUserExamStorage(userKey)
      setSyllabusText("")
      setPapers([])
      setManualPaperText("")
      setAnalysisResult(null)
      setProtocolTelemetry(null)
    }
  }, [currentStep, analysisResult, userKey])

  useEffect(() => {
    try {
      if (syllabusText) {
        localStorage.setItem(`aura_syllabus_${userKey}`, syllabusText)
      } else {
        localStorage.removeItem(`aura_syllabus_${userKey}`)
      }
      if (papers.length > 0) {
        localStorage.setItem(`aura_papers_${userKey}`, JSON.stringify(papers))
        localStorage.setItem(`aura_old_paper_${userKey}`, papers[0]?.text || "")
      } else {
        localStorage.removeItem(`aura_papers_${userKey}`)
        localStorage.removeItem(`aura_old_paper_${userKey}`)
      }
      if (analysisResult) {
        localStorage.setItem(`aura_result_${userKey}`, JSON.stringify(analysisResult))
      } else {
        localStorage.removeItem(`aura_result_${userKey}`)
      }
    } catch {}
  }, [syllabusText, papers, analysisResult, userKey])

  const handleClearSyllabus = () => {
    setSyllabusText("")
    try {
      localStorage.removeItem(`aura_syllabus_${userKey}`)
      localStorage.removeItem("aura_syllabus")
    } catch (e) {}
  }

  const handleClearAllPapers = () => {
    setPapers([])
    setManualPaperText("")
    try {
      localStorage.removeItem(`aura_papers_${userKey}`)
      localStorage.removeItem(`aura_old_paper_${userKey}`)
      localStorage.removeItem("aura_old_paper")
    } catch (e) {}
  }

  const handleLoadOtherPaperAndSyllabus = () => {
    purgeUserExamStorage(userKey)
    setSyllabusText("")
    setPapers([])
    setManualPaperText("")
    setAnalysisResult(null)
    setProtocolTelemetry(null)
    setStep("upload")
  }

  const clearSession = () => {
    handleLoadOtherPaperAndSyllabus()
  }

  // --- RENDER ROUTING WITH AUTHORIZATION ---
  if (currentStep === "onboarding") return <UserOnboarding />

  // Intercept unauthenticated guest users attempting to access any service before login
  if (!isRegistered && !sessionUser && currentStep !== "policy") {
    return <UserOnboarding />
  }
  if (currentStep === "setup") {
    return <StudentProfile initialTab="academic" />
  }
  if (currentStep === "admin") {
    if (!isAdmin) return <StudentProfile />
    return <AdminPanel />
  }
  if (currentStep === "community") return <PaperRepository />
  if (currentStep === "policy") return <PolicySection />
  if (currentStep === "chat") return <CommunityChat />
  if (currentStep === "profile") {
    if (!isRegistered && !sessionUser) return <UserOnboarding />
    return <StudentProfile />
  }
  if (currentStep === "developer") return <DeveloperSection />
  if (currentStep === "lab") return <SmartLab />
  if (currentStep === "guider") return <GuiderAgent />
  if (currentStep === "manim") {
    const isServiceAdmin = isAdmin || sessionUser?.role === "admin"
    return isServiceAdmin ? (
      <ManimVideoStudio />
    ) : (
      <LockedServiceGate serviceName="PDF to Manim Video" serviceCode="manim" accent="cyan" />
    )
  }
  if (currentStep === "brave-search") {
    const isServiceAdmin = isAdmin || sessionUser?.role === "admin"
    return isServiceAdmin ? (
      <BraveMlSearchStudio />
    ) : (
      <LockedServiceGate serviceName="Brave ML Pattern Search" serviceCode="brave-search" accent="orange" />
    )
  }
  if (currentStep === "feedback") return <FeedbackSection />
  if (currentStep === "community-join") return <WhatsAppCommunity />
  if (currentStep === "arena") {
    const isArenaAdmin = isAdmin || sessionUser?.role === "admin"
    const isSuspended = sessionUser?.status === "Suspended" || sessionUser?.arenaApprovalStatus === "suspended"
    const isRejected = sessionUser?.arenaApprovalStatus === "rejected"
    
    if (isArenaAdmin) {
      return <BattleArena userId={sessionUser?.id || null} userEmail={sessionUser?.email || null} isAdmin={true} />
    }
    if (isSuspended || isRejected) {
      return <StudentArenaRequest />
    }
    return <BattleArena userId={sessionUser?.id || null} userEmail={sessionUser?.email || null} isAdmin={false} />
  }

  const toggleOutputType = (type: string) => {
    setOutputTypes(prev => 
      prev.includes(type) ? prev.filter(t => t !== type) : [...prev, type]
    )
  }

  // Zero-dependency client-side text extractor for browser (works offline and on Netlify)
  const extractClientSideText = async (file: File): Promise<string> => {
    try {
      // 1. Direct text file reading
      const direct = await file.text().catch(() => "")
      if (direct && direct.trim().length > 20 && !direct.includes("\0")) {
        return direct.trim()
      }

      // 2. Client-side PDF stream extractor
      const arrayBuf = await file.arrayBuffer().catch(() => null)
      if (arrayBuf) {
        const bytes = new Uint8Array(arrayBuf)
        let raw = ""
        const chunkSize = 8192
        for (let i = 0; i < bytes.length; i += chunkSize) {
          const slice = bytes.subarray(i, i + chunkSize)
          let chunkStr = ""
          for (let j = 0; j < slice.length; j++) {
            chunkStr += String.fromCharCode(slice[j])
          }
          raw += chunkStr
        }

        const textPieces: string[] = []
        const btRegex = /BT[\s\S]*?ET/g
        const matches = raw.match(btRegex)

        if (matches && matches.length > 0) {
          for (const block of matches) {
            const strRegex = /\(([^)]+)\)\s*(?:Tj|'|")/g
            let match
            while ((match = strRegex.exec(block)) !== null) {
              textPieces.push(match[1])
            }
            const hexRegex = /<([0-9a-fA-F]+)>\s*(?:Tj|'|")/g
            while ((match = hexRegex.exec(block)) !== null) {
              const hex = match[1]
              let str = ""
              for (let i = 0; i < hex.length; i += 2) {
                str += String.fromCharCode(parseInt(hex.substr(i, 2), 16))
              }
              textPieces.push(str)
            }
          }
        }

        if (textPieces.length > 0) {
          const joined = textPieces.join(" ").replace(/\\([()\\])/g, "$1").trim()
          if (joined.length > 30) return joined
        }

        // ASCII word scanner fallback
        const printable = raw.replace(/[^\x20-\x7E\r\n\t]/g, " ")
        const words = printable
          .split(/\s+/)
          .filter((w) => w.length > 2 && !w.startsWith("/") && !w.includes("obj") && !w.includes("endobj") && !w.includes("stream"))

        if (words.length > 15) {
          return words.join(" ").slice(0, 50000)
        }
      }
    } catch (_) {}
    return ""
  }

  const handleSyllabusUpload = async (file: File) => {
    setIsProcessing(true)
    setError(null)
    try {
      const fName = (file.name || "").toLowerCase()
      const fType = (file.type || "").toLowerCase()
      let extracted = ""

      // 1. Direct text reading for standard text/markdown files (instant & offline)
      if (
        fType.startsWith("text/") ||
        /\.(txt|md|markdown|json|csv|rtf|log|tex|py|js|ts|html)$/i.test(fName)
      ) {
        extracted = await file.text().catch(() => "")
      }

      // 2. If not yet extracted, attempt serverless API with graceful client fallback
      if (!extracted || extracted.trim().length === 0) {
        try {
          const formData = new FormData()
          formData.append("file", file)
          const controller = new AbortController()
          const timeoutId = setTimeout(() => controller.abort(), 12000)

          const response = await fetch("/api/extract-text", {
            method: "POST",
            body: formData,
            signal: controller.signal,
          })
          clearTimeout(timeoutId)

          if (response.ok) {
            const data = await response.json().catch(() => null)
            if (data?.text && data.text.trim().length > 0) {
              extracted = data.text.trim()
            }
          }
        } catch (serverlessErr) {
          console.warn("[Serverless extraction unavailable, using client extractor]:", serverlessErr)
        }
      }

      // 3. Client-side browser fallback (handles Netlify serverless deployment errors)
      if (!extracted || extracted.trim().length === 0) {
        extracted = await extractClientSideText(file)
      }

      if (extracted && extracted.trim().length > 0) {
        setSyllabusText(extracted)
        setError(null)
      } else {
        setError(
          "Could not automatically extract readable text from this file. Please paste your syllabus text in the 'Paste Text' tab, or upload a TXT/PDF file."
        )
      }
    } catch (err: any) {
      console.error("[Syllabus Upload Error]:", err)
      const msg = err?.message === "Failed to fetch"
        ? "Network error connecting to extraction service. Please paste your syllabus text in the 'Paste Text' tab."
        : (err?.message || "Failed to process syllabus file. Please try pasting the text directly.")
      setError(msg)
    } finally {
      setIsProcessing(false)
    }
  }

  const handleHistoricalPaperUpload = async (file: File) => {
    setIsProcessing(true)
    setError(null)
    try {
      const fName = (file.name || "").toLowerCase()
      const fType = (file.type || "").toLowerCase()
      let paperText = ""

      // 1. Direct text reading
      if (
        fType.startsWith("text/") ||
        /\.(txt|md|markdown|json|csv|rtf|log|tex|py|js|ts|html)$/i.test(fName)
      ) {
        paperText = await file.text().catch(() => "")
      }

      // 2. Serverless extraction with timeout
      if (!paperText || paperText.trim().length === 0) {
        try {
          const formData = new FormData()
          formData.append("file", file)
          const controller = new AbortController()
          const timeoutId = setTimeout(() => controller.abort(), 12000)

          const response = await fetch("/api/extract-text", {
            method: "POST",
            body: formData,
            signal: controller.signal,
          })
          clearTimeout(timeoutId)

          if (response.ok) {
            const data = await response.json().catch(() => null)
            if (data?.text && data.text.trim().length > 0) {
              paperText = data.text.trim()
            }
          }
        } catch (serverlessErr) {
          console.warn("[Serverless extraction unavailable, using client extractor]:", serverlessErr)
        }
      }

      // 3. Client-side browser fallback
      if (!paperText || paperText.trim().length === 0) {
        paperText = await extractClientSideText(file)
      }

      if (paperText && paperText.trim().length > 0) {
        const newPaper: HistoricalPaperItem = {
          id: `p_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          name: file.name.replace(/\.[^/.]+$/, ""),
          academicYear: activePaperYear,
          text: paperText,
          charCount: paperText.length,
        }
        setPapers(prev => [...prev, newPaper])
        setError(null)
      } else {
        setError("Could not automatically extract text from this past paper. Please use the 'Paste Paper' tab to paste its questions directly.")
      }
    } catch (err: any) {
      console.error("[Historical Paper Upload Error]:", err)
      const msg = err?.message === "Failed to fetch"
        ? "Network error connecting to extraction service. Please paste the paper text directly."
        : (err?.message || "Failed to process historical paper.")
      setError(msg)
    } finally {
      setIsProcessing(false)
    }
  }

  const removePaper = (id: string) => {
    setPapers(prev => prev.filter(p => p.id !== id))
  }

  const handleAddManualPaper = () => {
    if (!manualPaperText.trim()) return
    const newPaper: HistoricalPaperItem = {
      id: `p_manual_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: manualPaperName.trim() || `Historical Paper ${activePaperYear}`,
      academicYear: activePaperYear,
      text: manualPaperText.trim(),
      charCount: manualPaperText.trim().length,
    }
    setPapers(prev => [...prev, newPaper])
    setManualPaperText("")
  }

  const handleAnalyze = async () => {
    if (!syllabusText.trim()) {
      setError("Please upload or paste your course syllabus before continuing.")
      return
    }
    if (examQuota && examQuota.remaining <= 0 && Date.now() < examQuota.resetAt) {
      setError(`You've reached the limit of ${examQuota.limit} analyses per 10 hours. Access refreshes automatically in ${formatQuotaReset(examQuota.resetAt)}.`)
      return
    }

    setIsProcessing(true)
    setError(null)
    setAnalysisProgress({ step: "Reading your syllabus and past papers...", percent: 25 })

    try {
      setAnalysisProgress({ step: "Identifying high-priority topics and exam patterns...", percent: 60 })

      const response = await fetch("/api/analyze-paper", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Protocol": "FastAPI-HTTP2",
          "X-User-Id": userKey,
        },
        body: JSON.stringify({
          userId: userKey,
          text: syllabusText,
          papers: papers.map(p => ({
            id: p.id,
            paperName: p.name,
            academicYear: p.academicYear,
            text: p.text
          })),
          sampleText: papers[0]?.text || "",
          webhookUrl: "/api/webhooks/analysis",
          requirements,
          options: {
            targetYear,
            difficulty,
            paperFormat,
            questionCount,
            outputTypes: outputTypes.length > 0 ? outputTypes : ["mcq", "written"],
            hybridMode
          }
        }),
      })

      const data = await response.json().catch(() => null)
      if (data?.rateLimit) {
        setExamQuota(data.rateLimit)
      }

      if (!response.ok) {
        throw new Error(data?.error || "Analysis service is temporarily busy. Please try again.")
      }

      setAnalysisProgress({ step: "Preparing your practice questions and topic guide...", percent: 95 })
      setAnalysisResult(data)
      setProtocolTelemetry({
        protocol: data.protocol || "FastAPI / HTTP/2",
        executionTimeMs: data.executionTimeMs || 38,
        engine: data.engine || "fastapi-pandas-numpy",
        savingsPct: data.tokenOptimization?.savingsPct,
        transformerModel: data.tokenOptimization?.transformerModel
      })
      setStep("predict")
    } catch (err: any) {
      const errMsg = err?.message === "Failed to fetch"
        ? "Network connection issue. Please check your connection and try again."
        : (err?.message || "Something went wrong while analyzing your syllabus.")
      setError(errMsg)
      console.error("Analysis Error:", err)
    } finally {
      setIsProcessing(false)
      setAnalysisProgress(null)
    }
  }

  return (
    <div className="container mx-auto px-3 sm:px-4 pt-6 pb-8 sm:pt-10 sm:pb-12 max-w-6xl animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Clean Student-Friendly Header */}
      <div className="flex flex-col items-center text-center mb-6 sm:mb-8 relative">
        <div className="w-full flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="outline" className="px-3 py-1 text-xs border-primary/30 bg-primary/10 text-primary flex items-center gap-1.5">
              <GraduationCap className="w-3.5 h-3.5" /> Exam Pattern Analyzer
            </Badge>
            {examQuota && (
              <Badge
                variant="outline"
                className={`px-2.5 py-1 text-[11px] font-bold flex items-center gap-1.5 ${
                  examQuota.remaining <= 0
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                    : examQuota.remaining <= 2
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                }`}
              >
                <Clock className="w-3 h-3" />
                {examQuota.remaining}/{examQuota.limit} analyses left • Resets {formatQuotaReset(examQuota.resetAt, examQuota.resetInSeconds)}
              </Badge>
            )}
          </div>

          <Button variant="ghost" size="sm" onClick={clearSession} className="text-muted-foreground hover:text-destructive text-xs h-8">
            <X className="w-3.5 h-3.5 mr-1" /> Reset
          </Button>
        </div>

        <h1 className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight mb-2 bg-clip-text text-transparent bg-gradient-to-r from-foreground via-primary to-blue-500">
          Smart Exam Pattern Analyzer
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground max-w-xl font-medium">
          Upload your syllabus and past papers to discover priority topics and generate exam-ready practice questions.
        </p>

        {error && (
          <div className="mt-4 p-3 sm:p-4 bg-destructive/10 border border-destructive/30 text-destructive rounded-xl flex items-center gap-2 text-xs sm:text-sm max-w-2xl">
            <ShieldAlert className="w-4 h-4 flex-shrink-0" />
            <span className="text-left">{error}</span>
          </div>
        )}
      </div>

      <Tabs value={["upload", "analyze", "predict"].includes(currentStep) ? currentStep : "upload"} onValueChange={(val) => setStep(val as any)} className="w-full">
        {/* Clean 3-Step Navigation */}
        <div className="flex justify-center mb-6 sm:mb-8">
          <TabsList className="grid w-full max-w-2xl grid-cols-3 p-1 h-11 sm:h-12 bg-muted/40 rounded-xl border shadow-lg">
            <TabsTrigger value="upload" className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow text-[11px] sm:text-xs font-bold px-1.5 sm:px-3">
              <Layers className="w-3.5 h-3.5 mr-1 sm:mr-1.5 shrink-0" />
              <span className="truncate">1. Upload Files</span>
            </TabsTrigger>
            <TabsTrigger value="analyze" disabled={!syllabusText} className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow text-[11px] sm:text-xs font-bold px-1.5 sm:px-3">
              <Settings2 className="w-3.5 h-3.5 mr-1 sm:mr-1.5 shrink-0" />
              <span className="truncate">2. Options &amp; Run</span>
            </TabsTrigger>
            <TabsTrigger value="predict" disabled={!analysisResult} className="rounded-lg data-[state=active]:bg-background data-[state=active]:shadow text-[11px] sm:text-xs font-bold px-1.5 sm:px-3">
              <Sparkles className="w-3.5 h-3.5 mr-1 sm:mr-1.5 shrink-0" />
              <span className="truncate">3. Study Results</span>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* ── STEP 1: INPUT DATA (Syllabus & Historical Papers) ────────────────── */}
        <TabsContent value="upload" className="mt-0 space-y-6">
          {(syllabusText || papers.length > 0) && (
            <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground font-medium">
                Your files are loaded and ready for Step 2.
              </span>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={handleLoadOtherPaperAndSyllabus}
                className="h-8 text-xs font-bold text-destructive hover:bg-destructive/10 border-destructive/30 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Start Fresh
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
            {/* Step 1A: Syllabus Card */}
            <Card className="border-2 bg-card/50 shadow-xl transition-all hover:border-primary/40">
              <CardHeader className="p-4 sm:p-5 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold">
                    <BookOpen className="w-5 h-5 text-primary" />
                    1. Course Syllabus
                  </CardTitle>
                  <div className="flex gap-1 bg-muted/40 p-0.5 rounded-lg border text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setSyllabusInputMode("upload")}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        syllabusInputMode === "upload" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Upload File
                    </button>
                    <button
                      type="button"
                      onClick={() => setSyllabusInputMode("paste")}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        syllabusInputMode === "paste" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Paste Text
                    </button>
                  </div>
                </div>
                <CardDescription className="text-xs">Upload your syllabus PDF, text, or image (Required)</CardDescription>
              </CardHeader>
              <CardContent className="p-4 sm:p-5 pt-0 space-y-3">
                {syllabusInputMode === "upload" ? (
                  isProcessing && !syllabusText ? (
                    <div className="py-14 flex flex-col items-center">
                      <Spinner className="w-10 h-10 mb-3 text-primary" />
                      <p className="text-xs font-bold text-primary animate-pulse">Reading Syllabus...</p>
                    </div>
                  ) : (
                    <FileUpload 
                      id="syllabus-file-upload" 
                      title="Upload Course Syllabus"
                      description="PDF, TXT, or Image"
                      onFileUpload={handleSyllabusUpload} 
                    />
                  )
                ) : (
                  <Textarea 
                    placeholder="Paste your syllabus units and topics here..."
                    value={syllabusText}
                    onChange={(e) => setSyllabusText(e.target.value)}
                    className="min-h-[190px] font-mono text-xs rounded-xl border-2"
                  />
                )}

                {syllabusText && (
                  <div className="p-3 bg-primary/10 border border-primary/20 rounded-xl flex items-center justify-between text-primary">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-500" />
                      <span className="text-xs font-bold">
                        Syllabus Ready ({syllabusText.length.toLocaleString()} chars)
                      </span>
                    </div>
                    <Button variant="ghost" size="sm" onClick={handleClearSyllabus} className="h-7 px-2 text-xs font-bold text-destructive">
                      Clear
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Step 1B: Past Papers Card */}
            <Card className="border-2 bg-card/50 shadow-xl transition-all hover:border-blue-500/40">
              <CardHeader className="p-4 sm:p-5 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold">
                    <History className="w-5 h-5 text-blue-500" />
                    2. Past Exam Papers
                  </CardTitle>
                  <div className="flex gap-1 bg-muted/40 p-0.5 rounded-lg border text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setPaperInputMode("upload")}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        paperInputMode === "upload" ? "bg-blue-600 text-white shadow" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Upload File
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaperInputMode("paste")}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        paperInputMode === "paste" ? "bg-blue-600 text-white shadow" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Paste Text
                    </button>
                  </div>
                </div>
                <CardDescription className="text-xs">Add previous question papers for better predictions (Optional)</CardDescription>
              </CardHeader>
              <CardContent className="p-4 sm:p-5 pt-0 space-y-3">
                {/* Foldable Year & Paper Name Tag */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowPaperMeta((v) => !v)}
                    className="text-xs font-bold text-blue-400 hover:text-blue-300 flex items-center gap-1"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Paper Tag: {activePaperYear} • {manualPaperName || "Historical Paper"}</span>
                    {showPaperMeta ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>

                  {showPaperMeta && (
                    <div className="mt-2 p-2.5 rounded-xl bg-muted/40 border grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Select value={String(activePaperYear)} onValueChange={(val) => setActivePaperYear(Number(val))}>
                        <SelectTrigger className="h-8 rounded-lg border bg-background font-bold text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="2025">2025 Paper</SelectItem>
                          <SelectItem value="2024">2024 Paper</SelectItem>
                          <SelectItem value="2023">2023 Paper</SelectItem>
                          <SelectItem value="2022">2022 Paper</SelectItem>
                          <SelectItem value="2021">2021 Paper</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input 
                        placeholder="Paper Name (e.g. Final Exam)"
                        value={manualPaperName}
                        onChange={(e) => setManualPaperName(e.target.value)}
                        className="h-8 text-xs rounded-lg"
                      />
                    </div>
                  )}
                </div>

                {paperInputMode === "upload" ? (
                  isProcessing && papers.length === 0 ? (
                    <div className="py-14 flex flex-col items-center">
                      <Spinner className="w-10 h-10 mb-3 text-blue-500" />
                      <p className="text-xs font-bold text-blue-500 animate-pulse">Reading Past Paper...</p>
                    </div>
                  ) : (
                    <FileUpload 
                      id="historical-paper-file-upload" 
                      title="Upload Past Exam Paper"
                      description="PDF, TXT, or Image"
                      onFileUpload={handleHistoricalPaperUpload} 
                    />
                  )
                ) : (
                  <div className="space-y-2">
                    <Textarea 
                      placeholder="Paste past exam questions here..."
                      value={manualPaperText}
                      onChange={(e) => setManualPaperText(e.target.value)}
                      className="min-h-[145px] font-mono text-xs rounded-xl border-2"
                    />
                    <Button 
                      onClick={handleAddManualPaper}
                      disabled={!manualPaperText.trim()}
                      size="sm"
                      className="w-full rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      <Plus className="w-4 h-4 mr-1" /> Add Past Paper
                    </Button>
                  </div>
                )}

                {papers.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-xs font-bold text-muted-foreground">
                      <span>Added Papers ({papers.length})</span>
                      <Button variant="ghost" size="sm" onClick={handleClearAllPapers} className="h-6 px-2 text-[11px] text-destructive">
                        Clear All
                      </Button>
                    </div>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {papers.map((p) => (
                        <div key={p.id} className="p-2.5 rounded-xl bg-muted/30 border flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <Badge className="bg-blue-600 text-white font-bold text-[10px] px-1.5 py-0">{p.academicYear}</Badge>
                            <span className="font-bold truncate">{p.name}</span>
                          </div>
                          <Button variant="ghost" size="icon" onClick={() => removePaper(p.id)} className="h-6 w-6 text-muted-foreground hover:text-destructive">
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
          
          <div className="flex justify-center pt-2">
            <Button 
              size="lg" 
              onClick={() => setStep("analyze")} 
              disabled={!syllabusText}
              className="h-12 sm:h-14 px-8 sm:px-12 rounded-xl shadow-xl gap-2 text-sm sm:text-base font-black bg-gradient-to-r from-primary to-blue-600"
            >
              Next: Choose Options <ChevronRight className="w-5 h-5" />
            </Button>
          </div>
        </TabsContent>

        {/* ── STEP 2: SIMPLE OPTIONS & ANALYZE ─────────────────────────────── */}
        <TabsContent value="analyze" className="mt-0 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-6">
            {/* Left 2 Columns: Clean Summary + Foldable Raw Text Editor */}
            <div className="lg:col-span-2 space-y-4">
              <Card className="border-2 border-primary/20 bg-muted/20 rounded-2xl">
                <CardHeader className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base sm:text-lg font-black flex items-center gap-2">
                        <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                        Ready to Analyze Your Exam Pattern
                      </CardTitle>
                      <CardDescription className="text-xs mt-0.5">
                        Review your uploaded files or customize optional notes below.
                      </CardDescription>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowCompareEditor((v) => !v)}
                      className="h-8 px-3 text-xs font-bold gap-1"
                    >
                      <span>{showCompareEditor ? "Hide Text Editor" : "Edit Syllabus / Constraints"}</span>
                      {showCompareEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="p-3 rounded-xl bg-background/70 border flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-2">
                        <BookOpen className="w-4 h-4 text-primary" /> Syllabus
                      </span>
                      <Badge variant="outline" className="text-[11px] text-emerald-400 border-emerald-500/30">
                        {syllabusText.length.toLocaleString()} chars
                      </Badge>
                    </div>
                    <div className="p-3 rounded-xl bg-background/70 border flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-2">
                        <History className="w-4 h-4 text-blue-500" /> Past Papers
                      </span>
                      <Badge variant="outline" className="text-[11px] text-blue-400 border-blue-500/30">
                        {papers.length > 0 ? `${papers.length} paper(s)` : "Optional"}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>

                {showCompareEditor && (
                  <CardContent className="p-4 sm:p-5 pt-0 space-y-4 border-t border-white/10 animate-in fade-in duration-200">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold text-primary">Syllabus Text</Label>
                        <Textarea 
                          value={syllabusText}
                          onChange={(e) => setSyllabusText(e.target.value)}
                          className="min-h-[180px] font-mono text-xs rounded-xl border-2"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold text-blue-400">Add / Edit Past Paper Text</Label>
                        {papers.length > 0 ? (
                          <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
                            {papers.map((p) => (
                              <div key={p.id} className="p-2 rounded-xl bg-background/60 border space-y-1.5">
                                <div className="flex items-center justify-between text-xs font-bold">
                                  <span>{p.academicYear} • {p.name}</span>
                                  <Button variant="ghost" size="sm" onClick={() => removePaper(p.id)} className="h-6 w-6 p-0 text-destructive">
                                    <Trash2 className="w-3 h-3" />
                                  </Button>
                                </div>
                                <Textarea
                                  value={p.text}
                                  onChange={(e) => {
                                    const newText = e.target.value
                                    setPapers(prev => prev.map(item => item.id === p.id ? { ...item, text: newText, charCount: newText.length } : item))
                                  }}
                                  className="min-h-[80px] font-mono text-xs rounded-lg"
                                />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <Textarea 
                              placeholder="Optional: paste past exam questions..."
                              value={manualPaperText}
                              onChange={(e) => setManualPaperText(e.target.value)}
                              className="min-h-[135px] text-xs font-mono rounded-xl"
                            />
                            <Button 
                              onClick={handleAddManualPaper} 
                              disabled={!manualPaperText.trim()}
                              size="sm" 
                              className="w-full rounded-lg text-xs font-bold bg-blue-600 text-white"
                            >
                              <Plus className="w-3.5 h-3.5 mr-1" /> Add Past Paper
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-muted-foreground">Special Focus Instructions (Optional)</Label>
                      <Textarea 
                        placeholder="e.g., Focus on Unit 2 & Unit 3, include numerical problems..."
                        value={requirements}
                        onChange={(e) => setRequirements(e.target.value)}
                        className="min-h-[60px] border rounded-xl text-xs"
                      />
                    </div>
                  </CardContent>
                )}
              </Card>
            </div>

            {/* Right Column: Clean Student Settings Card */}
            <Card className="shadow-xl border-2 border-primary/20 bg-muted/20 h-fit rounded-2xl">
              <CardHeader className="bg-primary/5 border-b p-4">
                <CardTitle className="text-base font-black flex items-center gap-2">
                  <Settings2 className="w-4 h-4 text-primary" /> Practice Options
                </CardTitle>
                <CardDescription className="text-xs">Choose what questions you want to generate</CardDescription>
              </CardHeader>
              <CardContent className="p-4 space-y-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold uppercase text-muted-foreground">Target Year</Label>
                    <Select value={String(targetYear)} onValueChange={(val) => setTargetYear(Number(val))}>
                      <SelectTrigger className="h-9 rounded-xl border bg-background text-xs font-bold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="2026">2026 Exam</SelectItem>
                        <SelectItem value="2027">2027 Exam</SelectItem>
                        <SelectItem value="2025">2025 Revision</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold uppercase text-muted-foreground">Difficulty</Label>
                    <Select value={difficulty} onValueChange={setDifficulty}>
                      <SelectTrigger className="h-9 rounded-xl border bg-background text-xs font-bold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Foundation">Easy</SelectItem>
                        <SelectItem value="Standard">Medium</SelectItem>
                        <SelectItem value="Advanced">Hard</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-bold uppercase text-muted-foreground">Exam Style</Label>
                  <Select value={paperFormat} onValueChange={setPaperFormat}>
                    <SelectTrigger className="h-9 rounded-xl border bg-background text-xs font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Academic Standard">University / College</SelectItem>
                      <SelectItem value="CBSE Board">School / Board Exam</SelectItem>
                      <SelectItem value="GATE">Engineering (GATE)</SelectItem>
                      <SelectItem value="UPSC">Competitive (UPSC)</SelectItem>
                      <SelectItem value="Custom">General Practice</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs">
                    <Label className="font-bold uppercase text-[11px] text-muted-foreground">Questions</Label>
                    <Badge variant="default" className="text-xs font-black px-2 py-0">{questionCount}</Badge>
                  </div>
                  <Slider value={[questionCount]} min={2} max={20} step={1} onValueChange={(val) => setQuestionCount(val[0])} />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs">
                    <Label className="font-bold uppercase text-[11px] text-muted-foreground">Question Format</Label>
                    <span className="text-[10px] font-bold text-muted-foreground">
                      {outputTypes.length === 0 ? "Pick at least 1" : `${outputTypes.length} chosen`}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { id: "mcq", label: "Multiple Choice (MCQs)" },
                      { id: "written", label: "Written / Long Answers" },
                    ].map((type) => {
                      const isChecked = outputTypes.includes(type.id)
                      return (
                        <div 
                          key={type.id} 
                          onClick={() => toggleOutputType(type.id)}
                          className={`flex items-center justify-between p-3 rounded-xl border-2 transition-all text-xs cursor-pointer select-none ${
                            isChecked ? "border-primary bg-primary/10" : "border-border bg-background hover:border-primary/40"
                          }`} 
                        >
                          <span className="font-bold">{type.label}</span>
                          <div onClick={(e) => e.stopPropagation()}>
                            <Checkbox 
                              id={`output-${type.id}`}
                              checked={isChecked} 
                              onCheckedChange={() => toggleOutputType(type.id)}
                              className="data-[state=checked]:bg-primary cursor-pointer h-4 w-4"
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {analysisProgress && (
                  <div className="p-3 bg-primary/10 border border-primary/30 rounded-xl space-y-1.5">
                    <div className="flex justify-between items-center text-[11px] font-bold text-primary">
                      <span>{analysisProgress.step}</span>
                      <span>{analysisProgress.percent}%</span>
                    </div>
                    <div className="w-full bg-primary/20 h-1.5 rounded-full overflow-hidden">
                      <div className="bg-primary h-full transition-all duration-300 rounded-full" style={{ width: `${analysisProgress.percent}%` }} />
                    </div>
                  </div>
                )}

                <Button 
                  onClick={handleAnalyze} 
                  disabled={isProcessing || outputTypes.length === 0 || Boolean(examQuota && examQuota.remaining <= 0 && Date.now() < examQuota.resetAt)} 
                  className="w-full h-12 text-sm font-black shadow-lg bg-primary hover:bg-primary/90 rounded-xl"
                >
                  {isProcessing ? (
                    <>
                      <Spinner className="mr-2 h-4 w-4" /> Analyzing...
                    </>
                  ) : examQuota && examQuota.remaining <= 0 && Date.now() < examQuota.resetAt ? (
                    <>Limit Reached • Resets {formatQuotaReset(examQuota.resetAt)}</>
                  ) : outputTypes.length === 0 ? (
                    <>
                      <CheckSquare className="mr-2 h-4 w-4" /> Pick Question Format
                    </>
                  ) : (
                    <>
                      <Brain className="mr-2 h-4 w-4" /> Analyze &amp; Generate
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── STEP 3: STUDY RESULTS ─────────────────────────── */}
        <TabsContent value="predict" className="mt-0 space-y-6">
          {analysisResult && (
            <div className="space-y-6 animate-in fade-in zoom-in-95 duration-500">
              <Card className="border-2 border-primary/25 bg-gradient-to-r from-primary/10 via-background to-blue-500/10 shadow-xl rounded-2xl">
                <CardContent className="p-4 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-primary/20 flex items-center justify-center text-primary border border-primary/30 flex-shrink-0">
                      <Sparkles className="w-6 h-6 sm:w-7 sm:h-7" />
                    </div>
                    <div>
                      <h3 className="text-lg sm:text-xl font-black tracking-tight">
                        Your Exam Study Guide is Ready
                      </h3>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold text-muted-foreground mt-0.5">
                        <span>{targetYear} ({paperFormat})</span>
                        <span>•</span>
                        <span>{analysisResult.topics?.length || 0} Key Topics</span>
                        <span>•</span>
                        <span>
                          {(analysisResult.predictedQuestions?.mcq?.length || 0) + (analysisResult.predictedQuestions?.written?.length || 0)} Practice Questions
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 w-full md:w-auto">
                    <Button 
                      onClick={handleLoadOtherPaperAndSyllabus} 
                      size="sm"
                      className="h-9 px-3.5 rounded-xl font-bold text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> New Analysis
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setStep("upload")} className="h-9 px-3 rounded-xl font-bold text-xs">
                      <ChevronLeft className="mr-1 w-3.5 h-3.5" /> Files
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setStep("analyze")} className="h-9 px-3 rounded-xl font-bold text-xs">
                      Options
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* View Switcher Subtabs */}
              <div className="flex justify-center">
                <div className="inline-flex flex-wrap justify-center p-1 rounded-xl bg-muted/30 border gap-1 w-full sm:w-auto">
                  <button
                    onClick={() => setResultsTab("topics")}
                    className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg font-bold text-xs transition-colors ${
                      resultsTab === "topics" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Priority Topics
                  </button>
                  <button
                    onClick={() => setResultsTab("predictions")}
                    className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg font-bold text-xs transition-colors ${
                      resultsTab === "predictions" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Practice Questions
                  </button>
                  <button
                    onClick={() => setResultsTab("report")}
                    className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg font-bold text-xs transition-colors ${
                      resultsTab === "report" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Summary Report
                  </button>
                </div>
              </div>

              {/* View 1: Topics Map */}
              {resultsTab === "topics" && (
                <TopicAnalysis 
                  extractedText={analysisResult.extractedText} 
                  topics={analysisResult.topics} 
                  patterns={analysisResult.patterns} 
                />
              )}

              {/* View 2: Predicted Questions Suite */}
              {resultsTab === "predictions" && (
                <QuestionPredictor analysisResult={analysisResult} />
              )}

              {/* View 3: Executive Blueprint Report */}
              {resultsTab === "report" && (
                <Card className="border-2 shadow-2xl rounded-3xl overflow-hidden animate-in fade-in duration-500">
                  <CardHeader className="bg-muted/30 border-b p-6 sm:p-8 flex flex-row items-center justify-between">
                    <div>
                      <div className="text-[10px] uppercase font-black tracking-widest text-primary mb-1">Aura Study AI • Official Assessment</div>
                      <CardTitle className="text-2xl font-black">Executive Examination Pattern Report</CardTitle>
                      <CardDescription>Comprehensive statistical blueprint and topic hierarchy summary</CardDescription>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => window.print()} className="font-bold text-xs gap-1.5 rounded-xl border-2">
                      <Printer className="w-3.5 h-3.5" /> Print Report
                    </Button>
                  </CardHeader>

                  <CardContent className="p-6 sm:p-8 space-y-8 font-sans">
                    {/* Method Overview */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
                      <div className="p-4 rounded-2xl bg-muted/40 border">
                        <div className="text-[10px] uppercase font-bold text-muted-foreground">Target Exam Year</div>
                        <div className="text-xl font-black text-primary mt-1">{targetYear}</div>
                      </div>
                      <div className="p-4 rounded-2xl bg-muted/40 border">
                        <div className="text-[10px] uppercase font-bold text-muted-foreground">Papers Analyzed</div>
                        <div className="text-xl font-black text-foreground mt-1">{papers.length || 1}</div>
                      </div>
                      <div className="p-4 rounded-2xl bg-muted/40 border">
                        <div className="text-[10px] uppercase font-bold text-muted-foreground">Topics Identified</div>
                        <div className="text-xl font-black text-foreground mt-1">{analysisResult.topics?.length || 0}</div>
                      </div>
                      <div className="p-4 rounded-2xl bg-muted/40 border">
                        <div className="text-[10px] uppercase font-bold text-muted-foreground">Scoring Formula</div>
                        <div className="text-xs font-black text-green-500 mt-2">Section 9 Weighted</div>
                      </div>
                    </div>

                    {/* Ranked Table */}
                    <div className="space-y-3">
                      <h4 className="text-base font-black uppercase tracking-wider flex items-center gap-2">
                        <FileCheck className="w-4 h-4 text-primary" /> Topic Priority Index Breakdown
                      </h4>
                      <div className="overflow-x-auto rounded-2xl border-2">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-muted/40 border-b text-[10px] uppercase font-black tracking-wider text-muted-foreground">
                            <tr>
                              <th className="py-3 px-4">Rank</th>
                              <th className="py-3 px-4">Topic Name</th>
                              <th className="py-3 px-4">Unit</th>
                              <th className="py-3 px-4">Priority Score</th>
                              <th className="py-3 px-4">Appearances</th>
                              <th className="py-3 px-4">Primary Statistical Evidence</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y font-medium">
                            {(analysisResult.topics || []).map((t, idx) => (
                              <tr key={idx} className="hover:bg-muted/20 transition-colors">
                                <td className="py-3 px-4 font-black">#{idx + 1}</td>
                                <td className="py-3 px-4 font-bold text-foreground">{t.name}</td>
                                <td className="py-3 px-4 text-muted-foreground">{t.unit || "Core"}</td>
                                <td className="py-3 px-4">
                                  <Badge className="bg-indigo-600 hover:bg-indigo-500 text-white font-black text-[11px] px-2.5 py-0.5 border-none shadow-sm">
                                    {t.priorityScore ?? t.probabilityMatch ?? 70}/100
                                  </Badge>
                                </td>
                                <td className="py-3 px-4 font-bold">{t.frequency} papers</td>
                                <td className="py-3 px-4 text-muted-foreground text-[11px]">
                                  {t.scoreExplanation?.[0] || "Evaluated by frequency, marks weight, and recency."}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Disclaimer Footnote */}
                    <div className="p-4 rounded-2xl bg-muted/30 border text-xs text-muted-foreground leading-relaxed">
                      <strong>Methodology & Evaluation Disclaimer:</strong> Scores are calculated using multivariable regression across historical question papers (30% appearance rate, 20% recency score, 20% marks weight, 15% trend trajectory, and 15% syllabus coverage). Priority indices do not represent guaranteed examination questions. Prepared for academic preparation and study optimization.
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
