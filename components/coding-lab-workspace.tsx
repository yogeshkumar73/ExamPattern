"use client"

import { useState, useEffect, useMemo } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Code2,
  Play,
  Save,
  CheckCircle,
  XCircle,
  Sparkles,
  RefreshCw,
  Zap,
  Bug,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  Terminal,
  RotateCcw,
  AlertTriangle,
  SlidersHorizontal,
  ListFilter,
} from "lucide-react"
import Editor from "@monaco-editor/react"
import {
  FUNDAMENTAL_CATEGORIES,
  FUNDAMENTAL_PROBLEMS,
  validateLabCustomInput,
  type FundamentalProblem,
  type InputSpec,
} from "@/lib/data/labFundamentals"

interface Question {
  _id: string
  title: string
  description: string
  difficulty: "Easy" | "Medium" | "Hard"
  category: string
  fundamental?: string
  topic?: string
  sampleInput?: string
  sampleOutput?: string
  constraints?: string[]
  tags?: string[]
  acceptanceRate?: string
  companyQuestions?: string[]
  inputSpec?: InputSpec
  functionName?: { javascript?: string; python?: string }
  starterCode?: Record<string, string>
  testCases?: Array<{ input: string; output: string }>
  debugHint?: string
}

interface DebuggerInfo {
  stage: "input" | "syntax" | "runtime" | "logic"
  errorType: string
  line?: number
  hint: string
  expected?: string
  actual?: string
  failingInput?: string
}

interface TestCaseResult {
  index: number
  input: string
  expected: string
  actual: string
  passed: boolean
  error?: string
}

interface ExecutionResult {
  passed: boolean
  output: string
  error?: string
  runtimeMs?: number
  memoryMb?: number
  isSubmit?: boolean
  passedCount?: number
  totalCount?: number
  testResults?: TestCaseResult[]
  debuggerInfo?: DebuggerInfo | null
  engine?: string
}

export function CodingLabWorkspace({
  points = 0,
  onUpdatePoints,
}: {
  points?: number
  onUpdatePoints?: (delta: number) => void
}) {
  const [track, setTrack] = useState<"fundamentals" | "dsa">("fundamentals")
  const [fundamentals, setFundamentals] = useState<FundamentalProblem[]>(FUNDAMENTAL_PROBLEMS)
  const [dsaQuestions, setDsaQuestions] = useState<Question[]>([])

  const [selectedFundamental, setSelectedFundamental] = useState<string>("All")
  const [selectedTopic, setSelectedTopic] = useState<string>("All")
  const [selectedQuestion, setSelectedQuestion] = useState<Question | null>(FUNDAMENTAL_PROBLEMS[0])

  const [loading, setLoading] = useState(true)
  const [code, setCode] = useState(FUNDAMENTAL_PROBLEMS[0].starterCode.javascript || "")
  const [language, setLanguage] = useState("javascript")
  const [customInput, setCustomInput] = useState("")
  const [executionResult, setExecutionResult] = useState<ExecutionResult | null>(null)
  const [isExecuting, setIsExecuting] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set())

  // Progressive disclosure (folded by default to keep UI clean)
  const [showFilters, setShowFilters] = useState(false)
  const [showProblemList, setShowProblemList] = useState(false)
  const [showTaskDetails, setShowTaskDetails] = useState(false)
  const [showCustomInput, setShowCustomInput] = useState(false)
  const [showTestBreakdown, setShowTestBreakdown] = useState(false)
  const [showAiAssistant, setShowAiAssistant] = useState(false)
  const [activeAiTab, setActiveAiTab] = useState("hint")

  const [aiLoading, setAiLoading] = useState<Record<string, boolean>>({
    hint: false,
    explain: false,
    review: false,
    optimize: false,
    debug: false,
  })
  const [aiResponse, setAiResponse] = useState<Record<string, string>>({
    hint: "",
    explain: "",
    review: "",
    optimize: "",
    debug: "",
  })

  const languages = [
    { id: "javascript", label: "JavaScript (Live)" },
    { id: "python", label: "Python (Live)" },
    { id: "java", label: "Java" },
    { id: "cpp", label: "C++" },
    { id: "csharp", label: "C#" },
    { id: "go", label: "Go" },
    { id: "rust", label: "Rust" },
    { id: "php", label: "PHP" },
  ]

  const languageBoilerplates: Record<string, string> = {
    javascript: "/**\n * @param {any} input\n * @return {any}\n */\nfunction solve(input) {\n  // Write your code here\n  return input;\n}",
    python: "def solve(input):\n    # Write your code here\n    return input",
    java: "class Solution {\n    public Object solve(Object input) {\n        // Write your code here\n        return input;\n    }\n}",
    cpp: "class Solution {\npublic:\n    auto solve(auto input) {\n        // Write your code here\n        return input;\n    }\n};",
    csharp: "public class Solution {\n    public object Solve(object input) {\n        // Write your code here\n        return input;\n    }\n}",
    go: "func solve(input interface{}) interface{} {\n    // Write your code here\n    return input\n}",
    rust: "impl Solution {\n    pub fn solve(input: i32) -> i32 {\n        // Write your code here\n        input\n    }\n}",
    php: "class Solution {\n    function solve($input) {\n        // Write your code here\n        return $input;\n    }\n}",
  }

  const difficultyColors: Record<string, string> = {
    Easy: "bg-green-500",
    Medium: "bg-yellow-500",
    Hard: "bg-red-500",
  }

  useEffect(() => {
    const session = localStorage.getItem("aura_session")
    if (session) {
      try {
        const parsed = JSON.parse(session)
        setUserId(parsed.user?.id || "guest")
      } catch {
        setUserId("guest")
      }
    } else {
      setUserId("guest")
    }
    loadQuestions()
  }, [])

  const loadQuestions = async () => {
    try {
      setLoading(true)
      const response = await fetch("/api/lab/questions")
      const data = await response.json()
      if (data.success) {
        if (Array.isArray(data.fundamentals) && data.fundamentals.length > 0) {
          setFundamentals(data.fundamentals)
        }
        if (Array.isArray(data.questions)) {
          setDsaQuestions(data.questions)
        }
      }
    } catch (error) {
      console.error("Failed to load questions:", error)
    } finally {
      setLoading(false)
    }
  }

  const availableTopics = useMemo(() => {
    const base =
      selectedFundamental === "All"
        ? fundamentals
        : fundamentals.filter((f) => f.fundamental === selectedFundamental)
    return Array.from(new Set(base.map((f) => f.topic)))
  }, [fundamentals, selectedFundamental])

  const visibleQuestions: Question[] = useMemo(() => {
    if (track === "dsa") return dsaQuestions
    return fundamentals.filter((f) => {
      if (selectedFundamental !== "All" && f.fundamental !== selectedFundamental) return false
      if (selectedTopic !== "All" && f.topic !== selectedTopic) return false
      return true
    })
  }, [track, dsaQuestions, fundamentals, selectedFundamental, selectedTopic])

  useEffect(() => {
    if (visibleQuestions.length === 0) return
    if (!selectedQuestion || !visibleQuestions.some((q) => q._id === selectedQuestion._id)) {
      setSelectedQuestion(visibleQuestions[0])
      setExecutionResult(null)
      setCustomInput("")
    }
  }, [visibleQuestions, selectedQuestion])

  const currentIndex = useMemo(() => {
    if (!selectedQuestion) return -1
    return visibleQuestions.findIndex((q) => q._id === selectedQuestion._id)
  }, [visibleQuestions, selectedQuestion])

  const stepQuestion = (dir: -1 | 1) => {
    if (visibleQuestions.length === 0) return
    const nextIdx = (currentIndex + dir + visibleQuestions.length) % visibleQuestions.length
    setSelectedQuestion(visibleQuestions[nextIdx])
  }

  const getStarterForQuestion = (q: Question | null, lang: string): string => {
    if (q?.starterCode?.[lang]) return q.starterCode[lang]
    if (q?.starterCode && lang === "python" && q.functionName?.python) {
      return `def ${q.functionName.python}(*args):\n    # Write your solution here\n    pass\n`
    }
    return languageBoilerplates[lang] || ""
  }

  useEffect(() => {
    setAiResponse({
      hint: "",
      explain: "",
      review: "",
      optimize: "",
      debug: "",
    })
    setExecutionResult(null)
    setShowTestBreakdown(false)
    if (selectedQuestion) {
      const saved = localStorage.getItem(`code_${selectedQuestion._id}_${language}`)
      setCode(saved || getStarterForQuestion(selectedQuestion, language))
    }
  }, [selectedQuestion?._id, language])

  const inputValidationPreview = useMemo(() => {
    if (!selectedQuestion?.inputSpec || !customInput.trim()) return null
    return validateLabCustomInput(selectedQuestion.inputSpec, customInput)
  }, [selectedQuestion, customInput])

  const runViaLabEngine = async (isSubmit: boolean) => {
    if (!selectedQuestion) return
    const activeUserId = userId || "guest"

    if (isSubmit) setIsSubmitting(true)
    else setIsExecuting(true)
    setExecutionResult(null)
    setShowTestBreakdown(false)

    const targetFn =
      language === "python"
        ? selectedQuestion.functionName?.python || code.match(/def\s+([A-Za-z_]\w*)/)?.[1]
        : selectedQuestion.functionName?.javascript || code.match(/function\s+([A-Za-z_$][\w$]*)/)?.[1]

    try {
      const response = await fetch("/api/lab/execution", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: activeUserId,
          questionId: selectedQuestion._id,
          language,
          code,
          customInput,
          functionName: targetFn,
          testCases: selectedQuestion.testCases || [],
          sampleInput: selectedQuestion.sampleInput,
          sampleOutput: selectedQuestion.sampleOutput,
          inputSpec: selectedQuestion.inputSpec,
          debugHint: selectedQuestion.debugHint,
          isSubmit,
        }),
      })

      const data = await response.json()
      const exec = data.execution || {}

      if (data.success) {
        setExecutionResult({
          passed: true,
          output: isSubmit
            ? `Solution Accepted!\n${exec.output || "All test cases verified via Coding Lab Engine."}`
            : exec.output || "Execution successful.",
          runtimeMs: exec.runtimeMs ?? 12,
          memoryMb: exec.memoryMb ?? 2.8,
          passedCount: exec.passedCount,
          totalCount: exec.totalCount,
          testResults: exec.testResults || [],
          debuggerInfo: null,
          engine: exec.engine,
          isSubmit,
        })

        if (isSubmit && !solvedIds.has(selectedQuestion._id)) {
          setSolvedIds((prev) => new Set(prev).add(selectedQuestion._id))
          if (onUpdatePoints) onUpdatePoints(50)
        }
      } else {
        if (exec.debuggerInfo?.stage === "input") {
          setShowCustomInput(true)
        }
        setExecutionResult({
          passed: false,
          output: exec.output || "",
          error: exec.error || data.message || "Code verification failed",
          runtimeMs: exec.runtimeMs,
          memoryMb: exec.memoryMb,
          passedCount: exec.passedCount ?? 0,
          totalCount: exec.totalCount ?? (selectedQuestion.testCases?.length || 0),
          testResults: exec.testResults || [],
          debuggerInfo: exec.debuggerInfo || {
            stage: "runtime",
            errorType: "ExecutionError",
            hint: selectedQuestion.debugHint || "Review the error details and check your logic.",
          },
          engine: exec.engine,
          isSubmit,
        })
      }
    } catch (error: any) {
      setExecutionResult({
        passed: false,
        output: "",
        error: error.message || "Failed to reach Coding Lab Engine.",
        debuggerInfo: {
          stage: "runtime",
          errorType: "NetworkError",
          hint: "Check your connection and retry.",
        },
        isSubmit,
      })
    } finally {
      setIsExecuting(false)
      setIsSubmitting(false)
    }
  }

  const handleSaveCode = () => {
    if (selectedQuestion) {
      localStorage.setItem(`code_${selectedQuestion._id}_${language}`, code)
      alert("Code saved locally!")
    }
  }

  const handleResetCode = () => {
    if (!selectedQuestion) return
    localStorage.removeItem(`code_${selectedQuestion._id}_${language}`)
    setCode(getStarterForQuestion(selectedQuestion, language))
    setExecutionResult(null)
  }

  const handleRequestAi = async (type: string, extraErrorContext = "") => {
    if (!selectedQuestion) return

    setActiveAiTab(type)
    setShowAiAssistant(true)
    setAiLoading((prev) => ({ ...prev, [type]: true }))
    setAiResponse((prev) => ({ ...prev, [type]: "" }))

    try {
      const response = await fetch(`/api/ai/${type}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId || "guest",
          code,
          language,
          questionTitle: selectedQuestion.title,
          questionDescription: extraErrorContext
            ? `${selectedQuestion.description}\n\nDebugger Error:\n${extraErrorContext}`
            : selectedQuestion.description,
        }),
      })

      const data = await response.json()
      if (response.ok && data.success) {
        let textResult = ""
        if (type === "hint") textResult = data.result.hint
        else if (type === "explain") textResult = data.result.explanation
        else if (type === "review") textResult = data.result.review
        else if (type === "optimize") textResult = data.result.optimization
        else if (type === "debug") textResult = data.result.debug

        setAiResponse((prev) => ({ ...prev, [type]: textResult }))
      } else {
        throw new Error(data.message || "AI failed to respond")
      }
    } catch {
      let fallbackText = selectedQuestion.debugHint || "Review your loop bounds, variable types, and return statement."
      if (type === "hint") {
        fallbackText = selectedQuestion.debugHint || "Break the problem into small steps: read inputs, process logic, and return the result."
      } else if (type === "explain") {
        fallbackText = `This program (${selectedQuestion.title}) takes ${selectedQuestion.sampleInput || "input"} and returns ${selectedQuestion.sampleOutput || "the computed output"}.`
      } else if (type === "review") {
        fallbackText = "Keep variable names clear and verify edge cases like 0, negative numbers, or empty inputs."
      } else if (type === "optimize") {
        fallbackText = "Use a single pass or direct arithmetic formula where possible to keep time complexity minimal."
      } else if (type === "debug") {
        fallbackText =
          executionResult?.debuggerInfo?.hint ||
          selectedQuestion.debugHint ||
          "Check syntax, return type, and test with the Sample Input first."
      }

      setAiResponse((prev) => ({ ...prev, [type]: fallbackText }))
    } finally {
      setAiLoading((prev) => ({ ...prev, [type]: false }))
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-96 space-y-4">
        <RefreshCw className="w-12 h-12 text-primary animate-spin" />
        <p className="text-muted-foreground font-bold">Booting coding workspace...</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Compact Primary Control Bar */}
      <Card className="border-2 border-indigo-500/20 bg-indigo-500/5">
        <CardContent className="p-3 sm:p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            {/* Left: Track Switch + Browse Programs Toggle */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex bg-background/80 p-1 rounded-xl border border-indigo-500/20 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setTrack("fundamentals")}
                  className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                    track === "fundamentals" ? "bg-indigo-600 text-white shadow" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>Fundamentals</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrack("dsa")}
                  className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                    track === "dsa" ? "bg-blue-600 text-white shadow" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5 shrink-0" />
                  <span>DSA</span>
                </button>
              </div>

              <Button
                type="button"
                variant={showProblemList ? "default" : "outline"}
                size="sm"
                onClick={() => setShowProblemList((v) => !v)}
                className="h-9 px-3 text-xs font-bold gap-1.5"
              >
                <ListFilter className="w-3.5 h-3.5" />
                <span>Programs ({visibleQuestions.length})</span>
                {showProblemList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </Button>

              {track === "fundamentals" && (
                <Button
                  type="button"
                  variant={showFilters ? "default" : "outline"}
                  size="sm"
                  onClick={() => setShowFilters((v) => !v)}
                  className="h-9 px-3 text-xs font-bold gap-1.5"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Topic Filter</span>
                  {(selectedFundamental !== "All" || selectedTopic !== "All") && (
                    <Badge className="bg-indigo-500 text-white text-[10px] px-1.5 py-0 h-4 border-none">Active</Badge>
                  )}
                  {showFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </Button>
              )}
            </div>

            {/* Right: Quick Prev/Next + Language Selector */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-background/70 border rounded-lg p-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => stepQuestion(-1)}
                  className="h-7 w-7 p-0"
                  title="Previous Program"
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <span className="text-[11px] font-mono font-bold px-1.5 text-muted-foreground">
                  {currentIndex >= 0 ? `${currentIndex + 1}/${visibleQuestions.length}` : "0/0"}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => stepQuestion(1)}
                  className="h-7 w-7 p-0"
                  title="Next Program"
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>

              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger className="w-40 sm:w-44 h-9 border-2 bg-background text-xs font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {languages.map((lang) => (
                    <SelectItem key={lang.id} value={lang.id}>
                      {lang.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Folded Fundamental & Topic Selectors (Opens on Click) */}
          {track === "fundamentals" && showFilters && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-indigo-500/15 animate-in fade-in duration-200">
              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Fundamental
                </label>
                <Select
                  value={selectedFundamental}
                  onValueChange={(val) => {
                    setSelectedFundamental(val)
                    setSelectedTopic("All")
                  }}
                >
                  <SelectTrigger className="h-9 border-2 bg-background text-xs font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">All Fundamentals ({fundamentals.length})</SelectItem>
                    {FUNDAMENTAL_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Topic
                </label>
                <Select value={selectedTopic} onValueChange={setSelectedTopic}>
                  <SelectTrigger className="h-9 border-2 bg-background text-xs font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">All Topics ({availableTopics.length})</SelectItem>
                    {availableTopics.map((topic) => (
                      <SelectItem key={topic} value={topic}>
                        {topic}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {/* Folded Programs Drawer (Opens on Click) */}
          {showProblemList && (
            <div className="pt-2.5 border-t border-indigo-500/15 animate-in fade-in duration-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                {visibleQuestions.length === 0 ? (
                  <p className="text-xs text-muted-foreground col-span-full py-2">No programs match this filter.</p>
                ) : (
                  visibleQuestions.map((q) => (
                    <button
                      key={q._id}
                      type="button"
                      onClick={() => {
                        setSelectedQuestion(q)
                        setShowProblemList(false)
                      }}
                      className={`text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                        selectedQuestion?._id === q._id
                          ? "border-indigo-500 bg-indigo-500/15"
                          : "border-muted bg-background/60 hover:border-indigo-500/50"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-xs truncate flex items-center gap-1.5">
                          {solvedIds.has(q._id) && <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                          <span className="truncate">{q.title}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                          {q.topic || q.category}
                        </p>
                      </div>
                      <Badge className={`${difficultyColors[q.difficulty]} text-white text-[10px] px-1.5 py-0 border-none shrink-0`}>
                        {q.difficulty}
                      </Badge>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {selectedQuestion && (
        <div className="space-y-4">
          {/* Concise Task Card with Foldable Details */}
          <Card className="border-2 border-indigo-500/10">
            <CardHeader className="p-3.5 sm:p-4 pb-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <CardTitle className="text-base sm:text-xl font-black break-words">
                    {selectedQuestion.title}
                  </CardTitle>
                  <Badge className={`${difficultyColors[selectedQuestion.difficulty]} text-white border-none text-[11px]`}>
                    {selectedQuestion.difficulty}
                  </Badge>
                  {selectedQuestion.topic && (
                    <Badge variant="outline" className="text-[11px]">
                      {selectedQuestion.topic}
                    </Badge>
                  )}
                  {solvedIds.has(selectedQuestion._id) && (
                    <Badge className="bg-emerald-500/20 text-emerald-400 border-none text-[11px]">Solved</Badge>
                  )}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowTaskDetails((v) => !v)}
                  className="h-8 px-2.5 text-xs font-bold text-indigo-400 hover:text-indigo-300 gap-1"
                >
                  <span>{showTaskDetails ? "Hide Details" : "Sample I/O & Details"}</span>
                  {showTaskDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </Button>
              </div>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed pt-1">
                {selectedQuestion.description}
              </p>
            </CardHeader>

            {/* Folded Details: Tags, Constraints, Sample I/O */}
            {showTaskDetails && (
              <CardContent className="p-3.5 sm:p-4 pt-2 border-t border-indigo-500/10 space-y-3 animate-in fade-in duration-200">
                <div className="flex flex-wrap gap-1.5">
                  {selectedQuestion.fundamental && (
                    <Badge variant="secondary" className="text-xs bg-indigo-500/15 text-indigo-400">
                      {selectedQuestion.fundamental}
                    </Badge>
                  )}
                  {selectedQuestion.tags?.map((tag) => (
                    <Badge key={tag} variant="outline" className="bg-muted/50 text-muted-foreground text-xs">
                      {tag}
                    </Badge>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {selectedQuestion.sampleInput && (
                    <div>
                      <h4 className="font-bold text-[11px] text-indigo-400 uppercase tracking-wider mb-1">Sample Input</h4>
                      <pre className="bg-muted/50 p-2.5 border rounded-xl font-mono text-xs overflow-x-auto text-foreground">
                        {selectedQuestion.sampleInput}
                      </pre>
                    </div>
                  )}
                  {selectedQuestion.sampleOutput && (
                    <div>
                      <h4 className="font-bold text-[11px] text-indigo-400 uppercase tracking-wider mb-1">Sample Output</h4>
                      <pre className="bg-muted/50 p-2.5 border rounded-xl font-mono text-xs overflow-x-auto text-foreground">
                        {selectedQuestion.sampleOutput}
                      </pre>
                    </div>
                  )}
                </div>
              </CardContent>
            )}
          </Card>

          {/* Primary Code Editor Card */}
          <Card className="border-2 border-indigo-500/15">
            <CardHeader className="bg-muted/20 border-b px-3.5 py-2.5 flex flex-row flex-wrap justify-between items-center gap-2">
              <CardTitle className="text-xs sm:text-sm flex items-center gap-2 font-bold">
                <Terminal className="w-4 h-4 text-indigo-500 shrink-0" />
                <span>Coding Lab Engine • {language.toUpperCase()}</span>
              </CardTitle>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowCustomInput((v) => !v)}
                  className="h-7 px-2 text-xs font-bold text-muted-foreground hover:text-foreground gap-1"
                >
                  <span>{showCustomInput ? "Hide Input" : "Custom Input"}</span>
                  {customInput.trim() && <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />}
                  {showCustomInput ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetCode}
                  className="h-7 px-2 text-xs font-bold gap-1 text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </Button>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 p-3.5 sm:p-4">
              <div className="h-[290px] sm:h-[360px] lg:h-[400px] border-2 rounded-xl overflow-hidden border-indigo-500/20">
                <Editor
                  height="100%"
                  language={language}
                  theme="vs-dark"
                  value={code}
                  onChange={(value) => setCode(value || "")}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 13,
                    wordWrap: "on",
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 2,
                    padding: { top: 12 },
                  }}
                />
              </div>

              {/* Folded Custom Input Box (Opens on Click or Input Error) */}
              {showCustomInput && (
                <div className="space-y-1.5 p-3 rounded-xl bg-muted/30 border animate-in fade-in duration-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      {selectedQuestion.inputSpec ? selectedQuestion.inputSpec.label : "Custom Input"}
                    </label>
                    {inputValidationPreview && (
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          inputValidationPreview.valid
                            ? "border-emerald-500/50 text-emerald-400"
                            : "border-rose-500/60 text-rose-400"
                        }`}
                      >
                        {inputValidationPreview.valid ? "Valid Input" : "Invalid Input"}
                      </Badge>
                    )}
                  </div>
                  <Textarea
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    placeholder={selectedQuestion.inputSpec?.placeholder || "Enter custom input..."}
                    className={`font-mono h-14 resize-none border-2 rounded-xl p-2.5 text-xs ${
                      inputValidationPreview && !inputValidationPreview.valid ? "border-rose-500/70" : ""
                    }`}
                  />
                  {inputValidationPreview && !inputValidationPreview.valid && (
                    <p className="text-xs text-rose-400 font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {inputValidationPreview.error} {inputValidationPreview.hint}
                      </span>
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  onClick={() => runViaLabEngine(false)}
                  disabled={isExecuting || isSubmitting}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 h-10 px-4 sm:px-5 font-bold bg-muted text-foreground border-2 border-border hover:bg-muted/80 text-xs sm:text-sm"
                  variant="outline"
                >
                  {isExecuting ? <RefreshCw className="w-4 h-4 animate-spin shrink-0" /> : <Play className="w-4 h-4 shrink-0" />}
                  <span>Run &amp; Check</span>
                </Button>
                <Button
                  onClick={() => runViaLabEngine(true)}
                  disabled={isExecuting || isSubmitting}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 h-10 px-4 sm:px-6 font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white shadow-lg shadow-indigo-500/20 text-xs sm:text-sm"
                >
                  {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin shrink-0" /> : <Zap className="w-4 h-4 shrink-0" />}
                  <span>Submit Solution</span>
                </Button>
                <Button
                  onClick={handleSaveCode}
                  variant="ghost"
                  title="Save Code"
                  className="h-10 w-10 shrink-0 border-2 hover:bg-muted/30 p-0 flex items-center justify-center"
                >
                  <Save className="w-4 h-4 text-muted-foreground" />
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Compact Engine Result & Foldable Debugger Breakdown */}
          {executionResult && (
            <Card
              className={`border-2 animate-in slide-in-from-top-3 duration-300 ${
                executionResult.passed ? "border-green-500 bg-green-500/5" : "border-red-500 bg-red-500/5"
              }`}
            >
              <CardHeader className="border-b p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm flex items-center gap-2 font-bold">
                    {executionResult.passed ? (
                      <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                    )}
                    <span>
                      {executionResult.passed
                        ? executionResult.isSubmit
                          ? "Solution Accepted!"
                          : "Test Cases Passed!"
                        : `Debugger: ${executionResult.debuggerInfo?.errorType || "Error"}`}
                    </span>
                    {executionResult.totalCount ? (
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {executionResult.passedCount || 0}/{executionResult.totalCount} tests
                      </Badge>
                    ) : null}
                  </CardTitle>

                  <div className="flex items-center gap-1.5">
                    {executionResult.testResults && executionResult.testResults.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowTestBreakdown((v) => !v)}
                        className="h-7 px-2 text-xs font-bold gap-1"
                      >
                        <span>{showTestBreakdown ? "Hide Tests" : "Show Tests"}</span>
                        {showTestBreakdown ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </Button>
                    )}
                    {executionResult.error && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleRequestAi("debug", executionResult.error || "")}
                        className="h-7 px-2.5 text-[11px] font-bold border-red-500/40 text-red-300 hover:bg-red-500/20 gap-1"
                      >
                        <Sparkles className="w-3 h-3" /> Debug with AI
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3 p-3 sm:p-4">
                {executionResult.output && (
                  <pre className="bg-slate-950 text-slate-200 p-2.5 border rounded-xl font-mono text-xs overflow-x-auto max-h-32 overflow-y-auto">
                    {executionResult.output}
                  </pre>
                )}

                {executionResult.error && (
                  <div className="bg-red-500/10 border border-red-500/30 p-3 rounded-xl space-y-2">
                    <p className="text-xs font-bold text-red-400 flex items-center gap-1.5">
                      <Bug className="w-3.5 h-3.5 shrink-0" />
                      {executionResult.error}
                    </p>
                    {executionResult.debuggerInfo?.hint && (
                      <p className="text-xs text-amber-300 font-medium">
                        <span className="font-black">Hint:</span> {executionResult.debuggerInfo.hint}
                      </p>
                    )}
                  </div>
                )}

                {/* Folded Per-Test Breakdown (Opens on Click) */}
                {showTestBreakdown && executionResult.testResults && executionResult.testResults.length > 0 && (
                  <div className="space-y-1.5 pt-1 animate-in fade-in duration-200">
                    {executionResult.testResults.map((tr) => (
                      <div
                        key={tr.index}
                        className={`text-xs font-mono px-2.5 py-1.5 rounded-lg border flex flex-wrap justify-between gap-2 ${
                          tr.passed
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                            : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                        }`}
                      >
                        <span className="font-bold">
                          #{tr.index} {tr.passed ? "PASS" : "FAIL"} ({tr.input})
                        </span>
                        <span>
                          Expected: {tr.expected} | Got: {tr.error ? tr.error : tr.actual}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Folded AI Copilot Lab Assistant (Opens on Click) */}
          <Card className="border-2 border-indigo-500/20 bg-indigo-500/5">
            <CardHeader
              onClick={() => setShowAiAssistant((v) => !v)}
              className="p-3.5 sm:p-4 cursor-pointer select-none flex flex-row items-center justify-between"
            >
              <CardTitle className="text-sm sm:text-base flex items-center gap-2 font-black">
                <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
                <span>AI Copilot Assistant</span>
                <span className="text-[11px] font-medium text-muted-foreground hidden sm:inline">
                  (Hint • Explain • Review • Optimize • Debug)
                </span>
              </CardTitle>
              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs font-bold gap-1">
                <span>{showAiAssistant ? "Collapse" : "Open"}</span>
                {showAiAssistant ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </Button>
            </CardHeader>

            {showAiAssistant && (
              <CardContent className="p-3.5 sm:p-4 pt-0 animate-in fade-in duration-200">
                <Tabs value={activeAiTab} onValueChange={setActiveAiTab} className="w-full">
                  <TabsList className="grid grid-cols-3 sm:grid-cols-5 h-auto p-1 bg-muted/50 rounded-xl mb-3 gap-1">
                    {["hint", "explain", "review", "optimize", "debug"].map((tab) => (
                      <TabsTrigger
                        key={tab}
                        value={tab}
                        className="rounded-lg py-1.5 px-2 text-[11px] font-bold uppercase"
                      >
                        {tab}
                      </TabsTrigger>
                    ))}
                  </TabsList>

                  {["hint", "explain", "review", "optimize", "debug"].map((tab) => (
                    <TabsContent key={tab} value={tab} className="space-y-3">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                        <p className="text-xs text-muted-foreground">
                          Context-aware AI guidance for {selectedQuestion.title}.
                        </p>
                        <Button
                          onClick={() => handleRequestAi(tab, tab === "debug" ? executionResult?.error || "" : "")}
                          disabled={aiLoading[tab]}
                          className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white font-bold h-8 px-3 text-xs gap-1.5 shrink-0"
                        >
                          {aiLoading[tab] ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                          {aiResponse[tab] ? "Regenerate" : `Ask AI ${tab.toUpperCase()}`}
                        </Button>
                      </div>

                      {aiLoading[tab] && (
                        <div className="py-5 text-center text-xs font-semibold text-indigo-500 animate-pulse flex items-center justify-center gap-2 bg-background/50 border rounded-xl">
                          <RefreshCw className="w-4 h-4 animate-spin" /> Analyzing your logic...
                        </div>
                      )}

                      {aiResponse[tab] && (
                        <div className="p-3 bg-background border border-indigo-500/15 rounded-xl text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
                          {aiResponse[tab]}
                        </div>
                      )}
                    </TabsContent>
                  ))}
                </Tabs>
              </CardContent>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
