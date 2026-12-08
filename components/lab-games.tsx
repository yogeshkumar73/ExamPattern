"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Input } from "@/components/ui/input"
import {
  Gamepad2,
  Trophy,
  Swords,
  Clock,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Bot,
  User,
  Play,
  Loader2,
  Bug,
  RotateCcw,
  HelpCircle,
  Copy,
  Check,
  Users,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from "lucide-react"
import Editor from "@monaco-editor/react"

interface LabGamesProps {
  points: number
  onUpdatePoints: (delta: number) => void
  userId: string | null
  userEmail: string | null
}

interface TestCaseItem {
  input: string
  output: string
}

interface TestCaseResult {
  index: number
  input: string
  expected: string
  actual: string
  passed: boolean
  error?: string
}

interface GeneratedQuestion {
  id?: string
  title: string
  description: string
  category: string
  difficulty: "Easy" | "Medium" | "Hard"
  tags: string[]
  functionName?: string
  boilerplate?: string
  pythonBoilerplate?: string
  testCases?: TestCaseItem[]
}

interface QuizQuestionItem {
  _id: string
  title: string
  description: string
  options: string[]
  correctAnswer: string
  explanation?: string
  category?: string
  difficulty?: string
}

const mockBattleQuestions: GeneratedQuestion[] = [
  {
    id: "b1",
    title: "Two Sum",
    difficulty: "Easy",
    description:
      "Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target.",
    functionName: "twoSum",
    boilerplate: "function twoSum(nums, target) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def two_sum(nums, target):\n    # Write your solution here\n    pass\n",
    category: "Array",
    tags: ["Array", "Hash Table"],
    testCases: [
      { input: "nums = [2,7,11,15], target = 9", output: "[0,1]" },
      { input: "nums = [3,2,4], target = 6", output: "[1,2]" },
      { input: "nums = [3,3], target = 6", output: "[0,1]" },
    ],
  },
  {
    id: "b2",
    title: "Reverse String",
    difficulty: "Easy",
    description:
      "Write a function that reverses a string. The input string is given as an array of characters s. Return the reversed array.",
    functionName: "reverseString",
    boilerplate: "function reverseString(s) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def reverse_string(s):\n    # Write your solution here\n    pass\n",
    category: "String",
    tags: ["String", "Two Pointers"],
    testCases: [
      { input: 's = ["h","e","l","l","o"]', output: '["o","l","l","e","h"]' },
      { input: 's = ["H","a","n","n","a","h"]', output: '["h","a","n","n","a","H"]' },
    ],
  },
  {
    id: "b3",
    title: "Valid Palindrome",
    difficulty: "Easy",
    description:
      "Given a string s, return true if it is a palindrome (ignoring case and non-alphanumeric characters), or false otherwise.",
    functionName: "isPalindrome",
    boilerplate: "function isPalindrome(s) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def is_palindrome(s):\n    # Write your solution here\n    pass\n",
    category: "String",
    tags: ["String", "Two Pointers"],
    testCases: [
      { input: 's = "A man, a plan, a canal: Panama"', output: "true" },
      { input: 's = "race a car"', output: "false" },
    ],
  },
  {
    id: "b4",
    title: "Max Subarray",
    difficulty: "Medium",
    description:
      "Given an integer array nums, find the contiguous subarray (containing at least one number) which has the largest sum and return its sum.",
    functionName: "maxSubArray",
    boilerplate: "function maxSubArray(nums) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def max_sub_array(nums):\n    # Write your solution here\n    pass\n",
    category: "Array",
    tags: ["Array", "Dynamic Programming"],
    testCases: [
      { input: "nums = [-2,1,-3,4,-1,2,1,-5,4]", output: "6" },
      { input: "nums = [1]", output: "1" },
      { input: "nums = [5,4,-1,7,8]", output: "23" },
    ],
  },
  {
    id: "b5",
    title: "Longest Substring Without Repeating",
    difficulty: "Medium",
    description: "Given a string s, find the length of the longest substring without duplicate characters.",
    functionName: "lengthOfLongestSubstring",
    boilerplate: "function lengthOfLongestSubstring(s) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def length_of_longest_substring(s):\n    # Write your solution here\n    pass\n",
    category: "String",
    tags: ["Sliding Window", "Hash Table"],
    testCases: [
      { input: 's = "abcabcbb"', output: "3" },
      { input: 's = "bbbbb"', output: "1" },
      { input: 's = "pwwkew"', output: "3" },
    ],
  },
  {
    id: "b6",
    title: "Coin Change",
    difficulty: "Medium",
    description: "Return the fewest number of coins needed to make up a given target amount, or -1 if impossible.",
    functionName: "coinChange",
    boilerplate: "function coinChange(coins, amount) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def coin_change(coins, amount):\n    # Write your solution here\n    pass\n",
    category: "Dynamic Programming",
    tags: ["DP", "BFS"],
    testCases: [
      { input: "coins = [1,2,5], amount = 11", output: "3" },
      { input: "coins = [2], amount = 3", output: "-1" },
      { input: "coins = [1], amount = 0", output: "0" },
    ],
  },
  {
    id: "b7",
    title: "Trapping Rain Water",
    difficulty: "Hard",
    description:
      "Given n non-negative integers representing an elevation map where the width of each bar is 1, compute how much water it can trap after raining.",
    functionName: "trap",
    boilerplate: "function trap(height) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def trap(height):\n    # Write your solution here\n    pass\n",
    category: "Algorithm",
    tags: ["Two Pointers", "Stack"],
    testCases: [
      { input: "height = [0,1,0,2,1,0,1,3,2,1,2,1]", output: "6" },
      { input: "height = [4,2,0,3,2,5]", output: "9" },
    ],
  },
  {
    id: "b8",
    title: "Median of Two Sorted Arrays",
    difficulty: "Hard",
    description: "Given two sorted arrays nums1 and nums2, return the median of the two sorted arrays.",
    functionName: "findMedianSortedArrays",
    boilerplate: "function findMedianSortedArrays(nums1, nums2) {\n  // Write your solution here\n  \n}",
    pythonBoilerplate: "def find_median_sorted_arrays(nums1, nums2):\n    # Write your solution here\n    pass\n",
    category: "Algorithm",
    tags: ["Binary Search", "Divide & Conquer"],
    testCases: [
      { input: "nums1 = [1,3], nums2 = [2]", output: "2" },
      { input: "nums1 = [1,2], nums2 = [3,4]", output: "2.5" },
    ],
  },
]

const DIFFICULTY_RULES: Record<
  "Easy" | "Medium" | "Hard",
  { timeLimit: number; winPoints: number; aiStepMs: number; aiMinInc: number; aiMaxInc: number }
> = {
  Easy: { timeLimit: 240, winPoints: 75, aiStepMs: 14000, aiMinInc: 10, aiMaxInc: 18 },
  Medium: { timeLimit: 300, winPoints: 100, aiStepMs: 11000, aiMinInc: 12, aiMaxInc: 20 },
  Hard: { timeLimit: 360, winPoints: 150, aiStepMs: 9000, aiMinInc: 12, aiMaxInc: 22 },
}

/** Strip pre-solved body if an upstream generator returned a full solution inside boilerplate. */
function toStarterStub(rawBoilerplate: string | undefined, title: string, lang: "javascript" | "python"): string {
  if (lang === "python") {
    const matchJs = (rawBoilerplate || "").match(/function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/)
    const fnName = matchJs
      ? matchJs[1].replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)
      : title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "") || "solve"
    const params = matchJs ? matchJs[2].trim() || "input_data" : "input_data"
    return `def ${fnName}(${params}):\n    # Write your solution here\n    pass\n`
  }

  if (rawBoilerplate) {
    const match = rawBoilerplate.match(/function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/)
    if (match) {
      return `function ${match[1]}(${match[2]}) {\n  // Write your solution here\n  \n}`
    }
  }
  const fallbackName =
    title
      .replace(/[^A-Za-z0-9 ]+/g, " ")
      .trim()
      .split(/\s+/)
      .map((w, idx) => (idx === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join("") || "solve"
  return `function ${fallbackName}(input) {\n  // Write your solution here\n  \n}`
}

export function LabGames({ points, onUpdatePoints, userId, userEmail }: LabGamesProps) {
  const [activityType, setActivityType] = useState<"coding" | "quiz">("coding")
  const [gameState, setGameState] = useState<"lobby" | "matching" | "playing" | "finished">("lobby")
  const [mode, setMode] = useState<"pvp" | "pve">("pve")
  const [selectedDifficulty, setSelectedDifficulty] = useState<"Auto" | "Easy" | "Medium" | "Hard">("Auto")
  const [codeLang, setCodeLang] = useState<"javascript" | "python">("javascript")
  const [quizCategory, setQuizCategory] = useState<"mixed" | "coding" | "math" | "puzzle" | "gk">("mixed")

  // 1v1 Live Room support
  const [duelId, setDuelId] = useState<string | null>(null)
  const [joinRoomInput, setJoinRoomInput] = useState("")
  const [copiedDuelCode, setCopiedDuelCode] = useState(false)
  const [isLiveHumanOpponent, setIsLiveHumanOpponent] = useState(false)

  // Coding game state
  const [question, setQuestion] = useState<GeneratedQuestion>(mockBattleQuestions[0])
  const [code, setCode] = useState("")
  const [timeLeft, setTimeLeft] = useState(300)
  const [playerProgress, setPlayerProgress] = useState(0)
  const [opponentProgress, setOpponentProgress] = useState(0)
  const [attemptsCount, setAttemptsCount] = useState(0)
  const [executionFeedback, setExecutionFeedback] = useState<{
    passed: boolean
    output: string
    error?: string
    passedCount: number
    totalCount: number
    testResults?: TestCaseResult[]
    engine?: string
    runtimeMs?: number
  } | null>(null)

  // Quiz game state
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestionItem[]>([])
  const [quizIdx, setQuizIdx] = useState(0)
  const [quizSelectedOption, setQuizSelectedOption] = useState<string | null>(null)
  const [quizFeedback, setQuizFeedback] = useState<{ isCorrect: boolean; explanation?: string; correctAnswer: string } | null>(null)
  const [quizCorrectCount, setQuizCorrectCount] = useState(0)

  const [opponent, setOpponent] = useState<{
    _id?: string
    name: string
    photoUrl?: string
    arenaRank?: string
    level?: number
    currentStreak?: number
  } | null>(null)
  const [gameResult, setGameResult] = useState<"win" | "loss" | "draw" | null>(null)
  const [endReason, setEndReason] = useState<string>("")
  const [lastPointsDelta, setLastPointsDelta] = useState<number>(0)
  const [isExecuting, setIsExecuting] = useState(false)
  const [leaderboard, setLeaderboard] = useState<any[]>([])
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false)
  const [questionsError, setQuestionsError] = useState<string | null>(null)
  const [showMatchSettings, setShowMatchSettings] = useState(false)
  const [showRoomJoinInput, setShowRoomJoinInput] = useState(false)
  const [showSampleCases, setShowSampleCases] = useState(false)
  const [showResultTests, setShowResultTests] = useState(false)

  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const opponentTimerRef = useRef<NodeJS.Timeout | null>(null)
  const duelSyncRef = useRef<NodeJS.Timeout | null>(null)
  const battleEndedRef = useRef(false)

  const activeDiff: "Easy" | "Medium" | "Hard" =
    selectedDifficulty !== "Auto"
      ? selectedDifficulty
      : points >= 1000
      ? "Hard"
      : points >= 200
      ? "Medium"
      : "Easy"

  useEffect(() => {
    fetch("/api/users")
      .then((res) => res.json())
      .then((data) => {
        if (data.users) {
          const sorted = [...data.users].sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, 5)
          setLeaderboard(sorted)
        }
      })
      .catch(() => {})
  }, [points])

  const endBattle = useCallback(
    async (result: "win" | "loss" | "draw", reasonText = "") => {
      if (battleEndedRef.current) return
      battleEndedRef.current = true

      if (timerRef.current) clearTimeout(timerRef.current)
      if (opponentTimerRef.current) clearInterval(opponentTimerRef.current)
      if (duelSyncRef.current) clearInterval(duelSyncRef.current)

      setGameState("finished")
      setGameResult(result)
      setEndReason(reasonText)

      const diffRule = DIFFICULTY_RULES[question.difficulty || activeDiff] || DIFFICULTY_RULES.Medium
      let pointDelta = 0
      if (result === "win") pointDelta = mode === "pvp" ? diffRule.winPoints + 25 : diffRule.winPoints
      else if (result === "loss") pointDelta = -25
      else pointDelta = 15 // fair Draw bonus

      setLastPointsDelta(pointDelta)

      if (pointDelta !== 0 && userId) {
        onUpdatePoints(pointDelta)
      }

      if (duelId && userId) {
        fetch("/api/arena/duel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "finish",
            duelId,
            userId,
            score: playerProgress,
            answered: attemptsCount,
            correct: result === "win" ? 1 : 0,
          }),
        }).catch(() => {})
      }

      try {
        await fetch("/api/arena/battle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: userId || "guest",
            result,
            mode: activityType === "quiz" ? quizCategory : "coding",
            difficulty: (question.difficulty || activeDiff).toLowerCase(),
            score: playerProgress,
            accuracy:
              activityType === "quiz" && quizQuestions.length > 0
                ? Math.round((quizCorrectCount / quizQuestions.length) * 100)
                : playerProgress,
            xpGained: result === "win" ? 150 : result === "draw" ? 50 : 25,
            pointsGained: pointDelta,
            opponentName: opponent?.name || (mode === "pve" ? "Aura AI Boss" : "Rival"),
          }),
        })

        const uRes = await fetch("/api/users")
        const uData = await uRes.json()
        if (uData.users) {
          const sorted = [...uData.users].sort((a: any, b: any) => (b.points || 0) - (a.points || 0)).slice(0, 5)
          setLeaderboard(sorted)
        }
      } catch {}
    },
    [
      activeDiff,
      activityType,
      attemptsCount,
      duelId,
      mode,
      onUpdatePoints,
      opponent?.name,
      playerProgress,
      question.difficulty,
      quizCategory,
      quizCorrectCount,
      quizQuestions.length,
      userId,
    ]
  )

  // Countdown timer & fair timeout resolution (NEVER inside state updater)
  useEffect(() => {
    if (gameState !== "playing") return
    if (timeLeft > 0) {
      timerRef.current = setTimeout(() => setTimeLeft((t) => Math.max(0, t - 1)), 1000)
      return () => {
        if (timerRef.current) clearTimeout(timerRef.current)
      }
    }

    // Time expired: compare real progress fairly
    if (playerProgress > opponentProgress) {
      endBattle("win", `Time expired — you led ${playerProgress}% vs ${opponentProgress}%!`)
    } else if (playerProgress < opponentProgress) {
      endBattle("loss", `Time expired — opponent led ${opponentProgress}% vs ${playerProgress}%.`)
    } else {
      endBattle("draw", `Time expired tied at ${playerProgress}% — Draw!`)
    }
  }, [gameState, timeLeft, playerProgress, opponentProgress, endBattle])

  // Watch progress completion OUTSIDE setState updaters so SmartLab never updates during LabGames render
  useEffect(() => {
    if (gameState !== "playing" || battleEndedRef.current) return
    if (playerProgress >= 100 && opponentProgress >= 100) {
      endBattle("draw", "Both fighters completed all challenges simultaneously!")
    } else if (playerProgress >= 100) {
      endBattle(
        "win",
        activityType === "quiz"
          ? "All quiz questions answered correctly first!"
          : "All test cases verified & passed via Game Engine!"
      )
    } else if (opponentProgress >= 100) {
      endBattle("loss", `${opponent?.name || "Opponent"} reached 100% completion first.`)
    }
  }, [gameState, playerProgress, opponentProgress, activityType, opponent?.name, endBattle])

  // AI / Simulated Rival progress loop (paused if synced with a real live 1v1 human room)
  useEffect(() => {
    if (gameState !== "playing" || isLiveHumanOpponent) return
    const rule = DIFFICULTY_RULES[question.difficulty || activeDiff] || DIFFICULTY_RULES.Medium
    const intervalMs = mode === "pve" ? rule.aiStepMs : Math.round(rule.aiStepMs * 1.25)

    opponentTimerRef.current = setInterval(() => {
      setOpponentProgress((prev) => {
        if (prev >= 100) return 100
        const inc = Math.floor(Math.random() * (rule.aiMaxInc - rule.aiMinInc + 1)) + rule.aiMinInc
        return Math.min(100, prev + inc)
      })
    }, intervalMs)

    return () => {
      if (opponentTimerRef.current) clearInterval(opponentTimerRef.current)
    }
  }, [gameState, mode, isLiveHumanOpponent, question.difficulty, activeDiff])

  // Live User-to-User 1v1 sync via /api/arena/duel
  useEffect(() => {
    if (gameState !== "playing" || mode !== "pvp" || !duelId || !userId) return

    const syncDuel = async () => {
      try {
        const res = await fetch("/api/arena/duel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "sync",
            duelId,
            userId,
            score: playerProgress,
            answered: attemptsCount,
            correct: activityType === "quiz" ? quizCorrectCount : playerProgress >= 100 ? 1 : 0,
          }),
        })
        const data = await res.json()
        if (data?.success && data.opponent) {
          setIsLiveHumanOpponent(true)
          setOpponent((prev) => ({
            ...(prev || { name: data.opponent.name || "Challenger" }),
            name: data.opponent.name || prev?.name || "Challenger",
            photoUrl: data.opponent.avatar || prev?.photoUrl,
          }))
          setOpponentProgress(Math.min(100, Number(data.opponent.score) || 0))
        }
      } catch {}
    }

    syncDuel()
    duelSyncRef.current = setInterval(syncDuel, 2500)
    return () => {
      if (duelSyncRef.current) clearInterval(duelSyncRef.current)
    }
  }, [gameState, mode, duelId, userId, playerProgress, attemptsCount, activityType, quizCorrectCount])

  const loadCodingChallenge = useCallback(
    async (difficulty: "Easy" | "Medium" | "Hard", lang: "javascript" | "python") => {
      setIsLoadingQuestions(true)
      setQuestionsError(null)
      const matchingMocks = mockBattleQuestions.filter((q) => q.difficulty === difficulty)
      const fallbackMock =
        matchingMocks[Math.floor(Math.random() * matchingMocks.length)] ||
        mockBattleQuestions[Math.floor(Math.random() * mockBattleQuestions.length)]

      try {
        const response = await fetch("/api/ai/content-generation", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "generate-questions",
            topic: "Coding Interview",
            difficulty,
            category: "Algorithm",
            count: 1,
          }),
        })
        if (!response.ok) throw new Error(`API ${response.status}`)
        const data = await response.json()
        const gq = data?.data?.questions?.[0]
        if (gq && Array.isArray(gq.testCases) && gq.testCases.length > 0) {
          const jsStub = toStarterStub(gq.boilerplate, gq.title, "javascript")
          const pyStub = toStarterStub(gq.boilerplate, gq.title, "python")
          const fnMatch = jsStub.match(/function\s+([A-Za-z_$][\w$]*)/)
          const pyFnMatch = pyStub.match(/def\s+([A-Za-z_]\w*)/)
          setQuestion({
            id: `ai_${Date.now()}`,
            title: gq.title,
            description: gq.description,
            category: gq.category || "Algorithm",
            difficulty: gq.difficulty || difficulty,
            tags: gq.tags || [],
            functionName: lang === "python" ? pyFnMatch?.[1] : fnMatch?.[1],
            boilerplate: jsStub,
            pythonBoilerplate: pyStub,
            testCases: gq.testCases,
          })
          setCode(lang === "python" ? pyStub : jsStub)
          return
        }
        throw new Error("Missing testCases")
      } catch {
        setQuestionsError("Using verified arena challenge bank")
        setQuestion(fallbackMock)
        setCode(lang === "python" ? fallbackMock.pythonBoilerplate || "" : fallbackMock.boilerplate || "")
      } finally {
        setIsLoadingQuestions(false)
      }
    },
    []
  )

  const loadQuizChallenge = useCallback(
    async (difficulty: "Easy" | "Medium" | "Hard") => {
      setIsLoadingQuestions(true)
      setQuestionsError(null)
      const diffMap = { Easy: "beginner", Medium: "intermediate", Hard: "advanced" }
      try {
        const res = await fetch(
          `/api/arena/questions?mode=${encodeURIComponent(quizCategory)}&difficulty=${diffMap[difficulty]}&limit=5`
        )
        const data = await res.json()
        if (data?.success && Array.isArray(data.questions) && data.questions.length > 0) {
          const filtered = data.questions.filter((q: any) => Array.isArray(q.options) && q.options.length >= 2 && q.correctAnswer)
          if (filtered.length > 0) {
            setQuizQuestions(filtered.slice(0, 5))
            setQuizIdx(0)
            setQuizSelectedOption(null)
            setQuizFeedback(null)
            setQuizCorrectCount(0)
            return
          }
        }
        throw new Error("No quiz questions")
      } catch {
        setQuestionsError("Using built-in quiz bank")
        setQuizQuestions([
          {
            _id: "qz1",
            title: "Time Complexity",
            description: "What is the average time complexity of looking up a key in a Hash Table?",
            options: ["O(1)", "O(log n)", "O(n)", "O(n log n)"],
            correctAnswer: "O(1)",
            explanation: "Hash tables compute bucket indices directly via a hash function, averaging O(1).",
          },
          {
            _id: "qz2",
            title: "Stack Operations",
            description: "Which data structure follows LIFO (Last In, First Out) ordering?",
            options: ["Queue", "Stack", "Binary Heap", "Graph"],
            correctAnswer: "Stack",
            explanation: "A Stack pushes and pops elements from the top (Last In, First Out).",
          },
          {
            _id: "qz3",
            title: "Binary Search",
            description: "What prerequisite must an array satisfy for standard Binary Search to work?",
            options: ["Contains only positive integers", "Must be sorted", "Length must be even", "No duplicates allowed"],
            correctAnswer: "Must be sorted",
            explanation: "Binary search relies on monotonic ordering to discard half the search space each step.",
          },
          {
            _id: "qz4",
            title: "JavaScript Event Loop",
            description: "Which queue runs immediately after the current call stack clears, before macrotasks?",
            options: ["Render queue", "Microtask queue", "Timer queue", "I/O callback queue"],
            correctAnswer: "Microtask queue",
            explanation: "Promise callbacks and queueMicrotask run in the microtask queue before the next macrotask.",
          },
          {
            _id: "qz5",
            title: "SQL Indexing",
            description: "Which data structure is most commonly used by relational databases for B-Tree indexes?",
            options: ["Linked List", "Balanced Tree (B+ Tree)", "Circular Buffer", "Bloom Filter"],
            correctAnswer: "Balanced Tree (B+ Tree)",
            explanation: "B+ Trees keep keys sorted in balanced leaf pages for fast equality and range scans.",
          },
        ])
        setQuizIdx(0)
        setQuizSelectedOption(null)
        setQuizFeedback(null)
        setQuizCorrectCount(0)
      } finally {
        setIsLoadingQuestions(false)
      }
    },
    [quizCategory]
  )

  const startMatchmaking = useCallback(
    async (selectedMode: "pvp" | "pve", customRoomAction?: "create" | "join") => {
      battleEndedRef.current = false
      setMode(selectedMode)
      setGameState("matching")
      setOpponent(null)
      setExecutionFeedback(null)
      setAttemptsCount(0)
      setIsLiveHumanOpponent(false)
      setDuelId(null)

      const difficulty = activeDiff
      const currentTier = points >= 1000 ? "Platinum" : points >= 500 ? "Gold" : points >= 200 ? "Silver" : "Bronze"

      const qPromise =
        activityType === "quiz" ? loadQuizChallenge(difficulty) : loadCodingChallenge(difficulty, codeLang)

      if (selectedMode === "pvp") {
        if (customRoomAction === "create" || customRoomAction === "join") {
          const roomCodeToUse =
            customRoomAction === "create"
              ? `LAB-${Math.random().toString(36).substring(2, 6).toUpperCase()}`
              : joinRoomInput.trim().toUpperCase()
          if (roomCodeToUse) {
            setDuelId(roomCodeToUse)
            setIsLiveHumanOpponent(true)
            try {
              await fetch("/api/arena/duel", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "join",
                  duelId: roomCodeToUse,
                  userId: userId || `guest_${Date.now()}`,
                  name: userEmail?.split("@")[0] || "Player",
                  mode: activityType === "quiz" ? quizCategory : "coding",
                  difficulty: difficulty.toLowerCase(),
                }),
              })
            } catch {}
            setOpponent({
              name: customRoomAction === "create" ? `Room ${roomCodeToUse} (Waiting)` : `Room ${roomCodeToUse}`,
              arenaRank: currentTier,
              level: 1,
              currentStreak: 0,
            })
          }
        } else {
          try {
            const matchRes = await fetch("/api/arena/battle", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "matchmake",
                userId: userId || "guest",
                rank: currentTier,
              }),
            })
            const matchData = await matchRes.json()
            if (matchData.success && matchData.opponent) {
              setOpponent(matchData.opponent)
            } else {
              setOpponent({
                name: "Cyber Contender",
                arenaRank: currentTier,
                level: 3,
                currentStreak: 1,
              })
            }
          } catch {
            setOpponent({
              name: "Apex Striker",
              arenaRank: currentTier,
              level: 4,
              currentStreak: 2,
            })
          }
        }
      } else {
        setOpponent({
          name: `Aura Neural AI (${difficulty})`,
          arenaRank: difficulty === "Hard" ? "Grandmaster" : difficulty === "Medium" ? "Diamond" : "Gold",
          level: difficulty === "Hard" ? 10 : difficulty === "Medium" ? 6 : 3,
          currentStreak: difficulty === "Hard" ? 8 : 3,
        })
      }

      await qPromise

      setTimeout(() => {
        setPlayerProgress(0)
        setOpponentProgress(0)
        setTimeLeft(DIFFICULTY_RULES[difficulty].timeLimit)
        setGameState("playing")
      }, 1200)
    },
    [activeDiff, activityType, codeLang, joinRoomInput, loadCodingChallenge, loadQuizChallenge, points, quizCategory, userEmail, userId]
  )

  const handleLanguageChange = (nextLang: "javascript" | "python") => {
    setCodeLang(nextLang)
    setExecutionFeedback(null)
    if (nextLang === "python") {
      setCode(question.pythonBoilerplate || toStarterStub(question.boilerplate, question.title, "python"))
    } else {
      setCode(question.boilerplate || toStarterStub(question.boilerplate, question.title, "javascript"))
    }
  }

  // Real Game Engine code validation & test-case execution
  const handleRunCode = async (isSubmit = false) => {
    setIsExecuting(true)
    setExecutionFeedback(null)
    setAttemptsCount((c) => c + 1)

    const targetFn =
      codeLang === "python"
        ? code.match(/def\s+([A-Za-z_]\w*)/)?.[1]
        : question.functionName || code.match(/function\s+([A-Za-z_$][\w$]*)/)?.[1]

    try {
      const res = await fetch("/api/lab/execution", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId || "guest",
          questionId: question.id || question.title,
          language: codeLang,
          code,
          functionName: targetFn,
          testCases: question.testCases || [],
          isSubmit,
        }),
      })

      const data = await res.json()
      const exec = data?.execution || {}
      const totalCount = exec.totalCount ?? (question.testCases?.length || 0)
      const passedCount = exec.passedCount ?? 0
      const realProgress =
        totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : data?.success ? 100 : 0

      setExecutionFeedback({
        passed: Boolean(data?.success),
        output: exec.output || "",
        error: data?.success ? undefined : exec.error || data?.message || "Code failed verification.",
        passedCount,
        totalCount,
        testResults: exec.testResults || [],
        engine: exec.engine || "game-engine",
        runtimeMs: exec.runtimeMs,
      })

      // Update player progress strictly to real verified test-case pass percentage
      setPlayerProgress((prev) => (isSubmit || realProgress > prev ? realProgress : prev))
    } catch (err: any) {
      setExecutionFeedback({
        passed: false,
        output: "",
        error: err?.message || "Failed to reach Game Engine evaluator.",
        passedCount: 0,
        totalCount: question.testCases?.length || 0,
      })
    } finally {
      setIsExecuting(false)
    }
  }

  const handleSelectQuizAnswer = (option: string) => {
    if (quizFeedback || gameState !== "playing") return
    const currentQuiz = quizQuestions[quizIdx]
    if (!currentQuiz) return

    setQuizSelectedOption(option)
    setAttemptsCount((c) => c + 1)

    const isCorrect = option.trim().toLowerCase() === currentQuiz.correctAnswer.trim().toLowerCase()
    setQuizFeedback({
      isCorrect,
      explanation: currentQuiz.explanation,
      correctAnswer: currentQuiz.correctAnswer,
    })

    const total = Math.max(1, quizQuestions.length)
    const nextCorrect = isCorrect ? quizCorrectCount + 1 : quizCorrectCount
    if (isCorrect) {
      setQuizCorrectCount(nextCorrect)
      setPlayerProgress(Math.min(100, Math.round((nextCorrect / total) * 100)))
    }

    setTimeout(() => {
      if (quizIdx + 1 < quizQuestions.length) {
        setQuizIdx((i) => i + 1)
        setQuizSelectedOption(null)
        setQuizFeedback(null)
      } else {
        // Finished all quiz questions
        const finalPct = Math.round((nextCorrect / total) * 100)
        if (finalPct > opponentProgress) {
          endBattle("win", `Quiz finished! Scored ${nextCorrect}/${total} (${finalPct}%).`)
        } else if (finalPct < opponentProgress) {
          endBattle("loss", `Quiz finished with ${nextCorrect}/${total} (${finalPct}%), behind opponent (${opponentProgress}%).`)
        } else {
          endBattle("draw", `Quiz finished tied at ${finalPct}%!`)
        }
      }
    }, 1100)
  }

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60)
    const s = sec % 60
    return `${m}:${s < 10 ? "0" : ""}${s}`
  }

  return (
    <div className="space-y-6 sm:space-y-8 animate-in fade-in slide-in-from-bottom-5 duration-700">
      {gameState === "lobby" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-8">
          <div className="lg:col-span-2 space-y-5">
            <Card className="border-2 border-indigo-500/20 shadow-2xl glass-morphism">
              <CardHeader className="bg-indigo-500/10 border-b border-indigo-500/20 p-4 sm:p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-lg sm:text-2xl font-black text-indigo-500">
                      <Swords className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
                      <span>GAMES &amp; QUIZZES ARENA</span>
                    </CardTitle>
                    <CardDescription className="font-bold text-muted-foreground text-xs sm:text-sm mt-1">
                      Compete against AI or real users with live Game Engine code verification &amp; timed quizzes.
                    </CardDescription>
                  </div>

                  {/* Activity Switch: Coding Battle vs Timed Quiz */}
                  <div className="flex bg-background/70 p-1 rounded-xl border border-indigo-500/20 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setActivityType("coding")}
                      className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                        activityType === "coding" ? "bg-indigo-600 text-white shadow" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Gamepad2 className="w-3.5 h-3.5" /> Coding Battle
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivityType("quiz")}
                      className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                        activityType === "quiz" ? "bg-purple-600 text-white shadow" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <HelpCircle className="w-3.5 h-3.5" /> Timed Quiz
                    </button>
                  </div>
                </div>

                {/* Foldable Competition Settings (Opens on Click) */}
                <div className="pt-2.5 mt-2.5 border-t border-indigo-500/10">
                  <button
                    type="button"
                    onClick={() => setShowMatchSettings((v) => !v)}
                    className="flex items-center justify-between w-full text-xs font-bold text-indigo-400 hover:text-indigo-300"
                  >
                    <span className="flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Match Settings ({selectedDifficulty} • {activityType === "coding" ? (codeLang === "javascript" ? "JS" : "Python") : quizCategory.toUpperCase()})
                    </span>
                    {showMatchSettings ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>

                  {showMatchSettings && (
                    <div className="flex flex-wrap items-center gap-2 pt-2.5 text-xs animate-in fade-in duration-200">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-muted-foreground">Difficulty:</span>
                        {(["Auto", "Easy", "Medium", "Hard"] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setSelectedDifficulty(d)}
                            className={`px-2 py-1 rounded-md font-bold transition-colors ${
                              selectedDifficulty === d
                                ? "bg-indigo-500 text-white"
                                : "bg-muted/60 text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>

                      {activityType === "coding" ? (
                        <div className="flex items-center gap-1.5 sm:ml-auto">
                          <span className="font-bold text-muted-foreground">Engine:</span>
                          {(["javascript", "python"] as const).map((l) => (
                            <button
                              key={l}
                              type="button"
                              onClick={() => setCodeLang(l)}
                              className={`px-2 py-1 rounded-md font-bold uppercase ${
                                codeLang === l ? "bg-cyan-600 text-white" : "bg-muted/60 text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {l === "javascript" ? "JS" : "Python"}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 sm:ml-auto flex-wrap">
                          <span className="font-bold text-muted-foreground">Topic:</span>
                          {(["mixed", "coding", "math", "puzzle", "gk"] as const).map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setQuizCategory(cat)}
                              className={`px-2 py-1 rounded-md font-bold uppercase ${
                                quizCategory === cat ? "bg-purple-600 text-white" : "bg-muted/60 text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </CardHeader>

              <CardContent className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card className="border hover:border-rose-500 hover:shadow-xl transition-all flex flex-col justify-between">
                  <CardHeader className="p-4 sm:p-6">
                    <div className="p-3 bg-rose-500/10 rounded-xl mb-2 w-max text-rose-500">
                      <Bot className="w-7 h-7 sm:w-8 sm:h-8" />
                    </div>
                    <CardTitle className="text-base sm:text-lg font-black text-rose-500">
                      AI Boss {activityType === "quiz" ? "Quiz Duel" : "Battle"}
                    </CardTitle>
                    <CardDescription className="text-xs sm:text-sm">
                      {activityType === "quiz"
                        ? "Race Aura Neural AI across 5 timed questions. Highest accuracy wins."
                        : `Real test-case grading via Game Engine (${activeDiff} • ${DIFFICULTY_RULES[activeDiff].timeLimit}s).`}
                    </CardDescription>
                  </CardHeader>
                  <CardFooter className="p-4 sm:p-6 pt-0">
                    <Button
                      onClick={() => startMatchmaking("pve")}
                      className="w-full bg-rose-500 hover:bg-rose-600 font-bold gap-2 text-xs sm:text-sm"
                    >
                      <Play className="w-4 h-4" /> Start AI Match
                    </Button>
                  </CardFooter>
                </Card>

                <Card className="border hover:border-indigo-500 hover:shadow-xl transition-all flex flex-col justify-between">
                  <CardHeader className="p-4 sm:p-6 space-y-2">
                    <div className="p-3 bg-indigo-500/10 rounded-xl mb-1 w-max text-indigo-500">
                      <User className="w-7 h-7 sm:w-8 sm:h-8" />
                    </div>
                    <CardTitle className="text-base sm:text-lg font-black text-indigo-500">
                      User-to-User 1v1
                    </CardTitle>
                    <CardDescription className="text-xs sm:text-sm">
                      Queue against a ranked peer or share a 1v1 Room Code for live head-to-head practice.
                    </CardDescription>
                    <button
                      type="button"
                      onClick={() => setShowRoomJoinInput((v) => !v)}
                      className="text-xs font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 pt-0.5"
                    >
                      <span>{showRoomJoinInput ? "Hide Room Code" : "Join with Room Code"}</span>
                      {showRoomJoinInput ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    {showRoomJoinInput && (
                      <div className="flex gap-1.5 pt-1 animate-in fade-in duration-200">
                        <Input
                          value={joinRoomInput}
                          onChange={(e) => setJoinRoomInput(e.target.value.toUpperCase())}
                          placeholder="Room Code (e.g. LAB-A1B2)"
                          className="h-8 text-xs font-mono"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!joinRoomInput.trim()}
                          onClick={() => startMatchmaking("pvp", "join")}
                          className="h-8 px-2.5 text-xs font-bold shrink-0"
                        >
                          Join
                        </Button>
                      </div>
                    )}
                  </CardHeader>
                  <CardFooter className="p-4 sm:p-6 pt-0 flex flex-col sm:flex-row gap-2">
                    <Button
                      onClick={() => startMatchmaking("pvp")}
                      className="w-full sm:flex-1 bg-indigo-500 hover:bg-indigo-600 font-bold gap-1.5 text-xs sm:text-sm"
                    >
                      <Swords className="w-4 h-4" /> Ranked 1v1
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => startMatchmaking("pvp", "create")}
                      className="w-full sm:w-auto font-bold gap-1.5 text-xs border-indigo-500/30 text-indigo-400"
                    >
                      <Users className="w-3.5 h-3.5" /> Create 1v1 Room
                    </Button>
                  </CardFooter>
                </Card>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card className="border-2 border-yellow-500/20 shadow-2xl glass-morphism">
              <CardHeader className="bg-yellow-500/10 border-b border-yellow-500/20 p-4 sm:p-6">
                <CardTitle className="flex items-center gap-2 text-lg sm:text-xl font-black text-yellow-600">
                  <Trophy className="w-5 h-5 sm:w-6 sm:h-6" /> ARENA LEADERBOARD
                </CardTitle>
              </CardHeader>
              <CardContent className="p-3 sm:p-4 divide-y">
                {leaderboard.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No ranked players loaded yet.</p>
                ) : (
                  leaderboard.map((u, i) => (
                    <div key={u._id || i} className="flex justify-between items-center py-3 sm:py-4 gap-2">
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-yellow-500 text-black flex items-center justify-center font-black text-xs sm:text-sm shrink-0">
                          {i + 1}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-xs sm:text-sm truncate">{u.name}</p>
                          <p className="text-[10px] text-muted-foreground uppercase font-black">{u.arenaRank || u.rank || "Bronze"}</p>
                        </div>
                      </div>
                      <Badge className="bg-yellow-500/20 text-yellow-600 shrink-0 text-xs">{u.points || 0} PTS</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {gameState === "matching" && (
        <Card className="border-2 border-indigo-500/20 shadow-2xl glass-morphism max-w-xl mx-auto py-10 sm:py-16 px-4 text-center animate-in fade-in zoom-in duration-500">
          <CardContent className="space-y-6 flex flex-col items-center">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-4 border-indigo-500 border-t-transparent animate-spin" />
            <h2 className="text-2xl sm:text-3xl font-black text-indigo-500 tracking-widest">
              {opponent ? "MATCH LOCKED!" : "SEARCHING ARENA..."}
            </h2>

            {opponent ? (
              <div className="flex items-center gap-3 sm:gap-4 bg-indigo-500/10 border border-indigo-500/30 p-3 sm:p-4 rounded-2xl w-full justify-center animate-in fade-in duration-300">
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-gradient-to-tr from-indigo-500 to-rose-500 flex items-center justify-center font-black text-white text-base sm:text-lg overflow-hidden shrink-0">
                  {opponent.photoUrl ? (
                    <img src={opponent.photoUrl} alt={opponent.name} className="w-full h-full object-cover" />
                  ) : (
                    opponent.name.charAt(0)
                  )}
                </div>
                <div className="text-left min-w-0">
                  <div className="font-black text-sm sm:text-base text-foreground flex flex-wrap items-center gap-2">
                    <span className="truncate">{opponent.name}</span>
                    <Badge variant="outline" className="text-[10px] border-indigo-400 text-indigo-400 shrink-0">
                      {opponent.arenaRank || "Bronze"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground font-bold mt-0.5">
                    Level {opponent.level || 1} • {opponent.currentStreak || 0} Win Streak
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-muted-foreground font-medium uppercase text-xs sm:text-sm">
                Finding a worthy opponent in the {mode === "pve" ? "AI Neural Matrix" : "Global Queue"}...
              </p>
            )}

            {isLoadingQuestions && (
              <div className="pt-4 border-t border-indigo-500/20 w-full">
                <p className="text-xs sm:text-sm text-indigo-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Preparing challenge...
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {gameState === "playing" && activityType === "coding" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:min-h-[72vh]">
          {/* Left Panel: Problem, Rules Progress & Game Engine Test Output */}
          <Card className="flex flex-col border-2 border-indigo-500 shadow-2xl glass-morphism overflow-hidden">
            <div className="bg-indigo-500/10 p-3 sm:p-4 border-b border-indigo-500/20 flex flex-wrap justify-between items-center gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="text-base sm:text-xl px-3 py-1 border-indigo-500 text-indigo-500 font-mono font-black">
                  <Clock className="w-4 h-4 sm:w-5 sm:h-5 inline mr-1.5" /> {formatTime(timeLeft)}
                </Badge>
                {duelId && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(duelId)
                      setCopiedDuelCode(true)
                      setTimeout(() => setCopiedDuelCode(false), 1600)
                    }}
                    className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-xs font-mono font-bold text-indigo-400 flex items-center gap-1"
                  >
                    {duelId}
                    {copiedDuelCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                )}
              </div>
              <Button variant="destructive" size="sm" onClick={() => endBattle("loss", "You surrendered the match.")} className="font-bold uppercase text-xs">
                Surrender
              </Button>
            </div>

            <div className="flex-1 p-4 sm:p-6 space-y-5 overflow-y-auto max-h-[65vh] lg:max-h-[70vh]">
              <div className="space-y-2">
                <div className="flex justify-between items-start gap-2">
                  <h2 className="text-lg sm:text-2xl font-black text-foreground break-words">{question.title}</h2>
                  <Badge variant={question.difficulty === "Easy" ? "secondary" : "destructive"} className="shrink-0">
                    {question.difficulty}
                  </Badge>
                </div>
                <p className="text-xs sm:text-sm text-muted-foreground font-medium leading-relaxed">{question.description}</p>
                {question.tags && question.tags.length > 0 && (
                  <div className="flex gap-1.5 flex-wrap pt-1">
                    {question.tags.map((tag) => (
                      <Badge key={tag} variant="outline" className="text-[11px]">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
                {question.testCases && question.testCases.length > 0 && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowSampleCases((v) => !v)}
                      className="text-[11px] font-black uppercase tracking-wider text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
                    >
                      <span>{showSampleCases ? "Hide Sample Cases" : `Show Sample Cases (${question.testCases.length})`}</span>
                      {showSampleCases ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    {showSampleCases && (
                      <div className="space-y-1 pt-1.5 animate-in fade-in duration-200">
                        {question.testCases.slice(0, 2).map((tc, idx) => (
                          <div key={idx} className="text-[11px] font-mono bg-muted/50 border rounded-lg px-2.5 py-1.5 break-all">
                            <span className="text-muted-foreground">In:</span> {tc.input}{" "}
                            <span className="text-muted-foreground ml-2">Out:</span>{" "}
                            <span className="text-emerald-400 font-bold">{tc.output}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {questionsError && (
                  <div className="text-xs text-yellow-600 bg-yellow-500/10 p-2 rounded border border-yellow-500/30 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" /> {questionsError}
                  </div>
                )}
              </div>

              {/* Competition Progress Bars */}
              <div className="space-y-4 pt-4 border-t">
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs sm:text-sm font-black uppercase text-indigo-500">
                    <span>You (Verified Tests)</span>
                    <span>{playerProgress}%</span>
                  </div>
                  <Progress value={playerProgress} className="h-3 sm:h-4 bg-indigo-500/20" />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center text-xs sm:text-sm font-black uppercase text-rose-500">
                    <span className="truncate max-w-[75%]">
                      {opponent ? `${opponent.name} (${opponent.arenaRank || (mode === "pve" ? "AI" : "Rival")})` : mode === "pve" ? "Aura AI Boss" : "Opponent"}
                    </span>
                    <span>{opponentProgress}%</span>
                  </div>
                  <Progress value={opponentProgress} className="h-3 sm:h-4 bg-rose-500/20" />
                </div>
              </div>

              {/* Real Game Engine Execution Feedback & Thrown Errors */}
              {executionFeedback && (
                <div
                  className={`p-3 rounded-xl border-2 space-y-2 ${
                    executionFeedback.passed ? "border-emerald-500/50 bg-emerald-500/10" : "border-rose-500/60 bg-rose-500/10"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-black">
                    <span className={`flex items-center gap-1.5 ${executionFeedback.passed ? "text-emerald-400" : "text-rose-400"}`}>
                      {executionFeedback.passed ? <CheckCircle className="w-4 h-4" /> : <Bug className="w-4 h-4" />}
                      {executionFeedback.passed
                        ? `PASSED (${executionFeedback.passedCount}/${executionFeedback.totalCount})`
                        : `ERROR / FAILED (${executionFeedback.passedCount}/${executionFeedback.totalCount})`}
                    </span>
                    <span className="text-[10px] text-muted-foreground font-mono">
                      {executionFeedback.engine} {executionFeedback.runtimeMs ? `• ${executionFeedback.runtimeMs}ms` : ""}
                    </span>
                  </div>

                  {executionFeedback.error && (
                    <pre className="text-xs text-rose-300 bg-black/40 p-2.5 rounded-lg font-mono whitespace-pre-wrap break-words border border-rose-500/30">
                      {executionFeedback.error}
                    </pre>
                  )}

                  {executionFeedback.testResults && executionFeedback.testResults.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowResultTests((v) => !v)}
                        className="text-[11px] font-bold text-muted-foreground hover:text-foreground flex items-center gap-1"
                      >
                        <span>{showResultTests ? "Hide Test Breakdown" : "Show Test Breakdown"}</span>
                        {showResultTests ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                      {showResultTests && (
                        <div className="space-y-1 pt-1.5 animate-in fade-in duration-200">
                          {executionFeedback.testResults.map((tr) => (
                            <div
                              key={tr.index}
                              className={`text-[11px] font-mono px-2 py-1 rounded flex flex-wrap justify-between gap-1 ${
                                tr.passed ? "bg-emerald-500/10 text-emerald-300" : "bg-rose-500/10 text-rose-300"
                              }`}
                            >
                              <span>
                                #{tr.index} {tr.passed ? "PASS" : "FAIL"}
                              </span>
                              <span className="truncate">
                                exp: {tr.expected} | got: {tr.error ? tr.error : tr.actual}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>

          {/* Right Panel: Responsive Code Editor & Non-overlapping Toolbar */}
          <Card className="flex flex-col border-2 border-slate-700 shadow-2xl overflow-hidden">
            <div className="bg-slate-900 border-b border-slate-700 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(["javascript", "python"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => handleLanguageChange(lang)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold uppercase ${
                      codeLang === lang ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleLanguageChange(codeLang)}
                className="h-7 px-2 text-xs text-slate-300 hover:text-white gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Stub
              </Button>
            </div>

            <div className="h-[320px] sm:h-[400px] lg:flex-1 lg:min-h-[420px] relative">
              {isLoadingQuestions ? (
                <div className="w-full h-full flex items-center justify-center bg-slate-950">
                  <div className="text-center">
                    <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">Generating challenge...</p>
                  </div>
                </div>
              ) : (
                <Editor
                  height="100%"
                  language={codeLang}
                  theme="vs-dark"
                  value={code}
                  onChange={(v) => setCode(v || "")}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 14,
                    wordWrap: "on",
                    automaticLayout: true,
                    scrollBeyondLastLine: false,
                    padding: { top: 14 },
                  }}
                />
              )}
            </div>

            <div className="bg-slate-900 border-t border-slate-700 p-2.5 sm:p-3 flex flex-wrap gap-2 justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleRunCode(false)}
                disabled={isExecuting || isLoadingQuestions}
                className="flex-1 sm:flex-initial border-slate-600 text-slate-100 hover:bg-slate-800 font-bold gap-1.5 text-xs sm:text-sm"
              >
                {isExecuting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Run Tests
              </Button>
              <Button
                type="button"
                onClick={() => handleRunCode(true)}
                disabled={isExecuting || isLoadingQuestions}
                className="flex-1 sm:flex-initial bg-indigo-500 hover:bg-indigo-600 font-black gap-1.5 text-xs sm:text-sm shadow-lg"
              >
                {isExecuting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                Submit Solution
              </Button>
            </div>
          </Card>
        </div>
      )}

      {gameState === "playing" && activityType === "quiz" && (
        <div className="max-w-3xl mx-auto space-y-4">
          <Card className="border-2 border-purple-500/40 shadow-2xl glass-morphism">
            <CardHeader className="bg-purple-500/10 border-b border-purple-500/20 p-3 sm:p-5 flex flex-row flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-sm sm:text-base px-3 py-1 border-purple-500 text-purple-400 font-mono font-black">
                  <Clock className="w-4 h-4 mr-1.5" /> {formatTime(timeLeft)}
                </Badge>
                <Badge className="bg-purple-600 text-white text-xs">
                  Q {quizIdx + 1}/{Math.max(1, quizQuestions.length)}
                </Badge>
              </div>
              <Button variant="destructive" size="sm" onClick={() => endBattle("loss", "You surrendered the quiz.")} className="text-xs font-bold">
                Surrender
              </Button>
            </CardHeader>

            <CardContent className="p-4 sm:p-6 space-y-5">
              {/* Dual Progress */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-black text-indigo-400">
                    <span>You ({quizCorrectCount}/{quizQuestions.length})</span>
                    <span>{playerProgress}%</span>
                  </div>
                  <Progress value={playerProgress} className="h-2.5 bg-indigo-500/20" />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-black text-rose-400">
                    <span className="truncate">{opponent?.name || "Opponent"}</span>
                    <span>{opponentProgress}%</span>
                  </div>
                  <Progress value={opponentProgress} className="h-2.5 bg-rose-500/20" />
                </div>
              </div>

              {quizQuestions[quizIdx] && (
                <div className="space-y-4">
                  <h3 className="text-base sm:text-xl font-black text-foreground leading-snug">
                    {quizQuestions[quizIdx].description}
                  </h3>
                  <div className="grid grid-cols-1 gap-2.5">
                    {quizQuestions[quizIdx].options.map((opt, idx) => {
                      const isPicked = quizSelectedOption === opt
                      const isRight = quizFeedback && opt.trim().toLowerCase() === quizFeedback.correctAnswer.trim().toLowerCase()
                      const isWrongPicked = quizFeedback && isPicked && !quizFeedback.isCorrect
                      return (
                        <button
                          key={idx}
                          type="button"
                          disabled={Boolean(quizFeedback)}
                          onClick={() => handleSelectQuizAnswer(opt)}
                          className={`w-full text-left p-3 sm:p-4 rounded-xl border-2 text-xs sm:text-sm font-bold transition-all ${
                            isRight
                              ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                              : isWrongPicked
                              ? "border-rose-500 bg-rose-500/15 text-rose-300"
                              : "border-muted hover:border-purple-500 hover:bg-purple-500/5"
                          }`}
                        >
                          <span className="inline-block w-6 font-mono text-muted-foreground">{String.fromCharCode(65 + idx)}.</span>
                          {opt}
                        </button>
                      )
                    })}
                  </div>

                  {quizFeedback && (
                    <div
                      className={`p-3 rounded-xl border text-xs sm:text-sm font-medium ${
                        quizFeedback.isCorrect ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-rose-500/40 bg-rose-500/10 text-rose-300"
                      }`}
                    >
                      <div className="font-black mb-1">
                        {quizFeedback.isCorrect ? "Correct!" : `Incorrect — Answer: ${quizFeedback.correctAnswer}`}
                      </div>
                      {quizFeedback.explanation && <p className="text-xs opacity-90">{quizFeedback.explanation}</p>}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {gameState === "finished" && (
        <Card className="border-4 border-indigo-500 shadow-2xl glass-morphism max-w-md mx-auto text-center mt-6 sm:mt-14">
          <CardHeader className="bg-indigo-500/10 border-b border-indigo-500/20 py-6 sm:py-8 px-4">
            <div className="flex justify-center mb-4">
              {gameResult === "win" ? (
                <div className="w-16 h-16 sm:w-20 sm:h-20 bg-green-500/20 border-2 border-green-500 rounded-full flex items-center justify-center text-green-500 animate-bounce">
                  <CheckCircle className="w-10 h-10 sm:w-12 sm:h-12" />
                </div>
              ) : gameResult === "draw" ? (
                <div className="w-16 h-16 sm:w-20 sm:h-20 bg-amber-500/20 border-2 border-amber-500 rounded-full flex items-center justify-center text-amber-500">
                  <Swords className="w-10 h-10 sm:w-12 sm:h-12" />
                </div>
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 bg-destructive/20 border-2 border-destructive rounded-full flex items-center justify-center text-destructive animate-pulse">
                  <XCircle className="w-10 h-10 sm:w-12 sm:h-12" />
                </div>
              )}
            </div>
            <CardTitle className="text-2xl sm:text-3xl font-black">
              {gameResult === "win" ? "VICTORY!" : gameResult === "draw" ? "MATCH DRAW!" : "DEFEAT!"}
            </CardTitle>
            <CardDescription className="font-bold text-xs sm:text-sm uppercase mt-2">
              {lastPointsDelta >= 0 ? `+${lastPointsDelta}` : lastPointsDelta} Rating Points
            </CardDescription>
            {endReason && <p className="text-xs text-muted-foreground mt-2">{endReason}</p>}
          </CardHeader>
          <CardFooter className="bg-muted/10 p-4 flex flex-col sm:flex-row gap-2.5">
            <Button onClick={() => setGameState("lobby")} className="w-full sm:flex-1 bg-indigo-500 hover:bg-indigo-600 font-black">
              Return to Arena
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  )
}
