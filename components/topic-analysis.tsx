"use client"

import { useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  FileSearch,
  Sparkles,
  Target,
  TrendingUp,
  Layers,
  AlertCircle,
  ShieldCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  BookOpen,
  Lightbulb,
  HelpCircle,
  Link2
} from "lucide-react"

export type TopicUpcomingQuestion = {
  question: string
  type: "Written" | "MCQ"
  possibilityPct: number
  marks: number
  difficulty: string
  answer: string
  realExample: string
  relatedContent: string
  sourceEvidence?: string[]
}

export type TopicItem = {
  name: string
  unit?: string
  frequency: number
  totalPapers?: number
  importance: number
  priorityScore?: number
  mlConfidence?: number
  probabilityMatch?: number
  totalMarks?: number
  marksSharePct?: number
  recentTrend?: number
  recencyScore?: number
  similarityClusters?: number
  matchedYears?: number[]
  sampleEvidence?: string[]
  scoreExplanation?: string[]
  upcomingQuestions?: TopicUpcomingQuestion[]
}

type TopicAnalysisProps = {
  extractedText: string
  topics?: TopicItem[]
  patterns?: Array<{ pattern: string; description: string }>
}

export default function TopicAnalysis({ extractedText, topics = [], patterns = [] }: TopicAnalysisProps) {
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null)
  const [openQuestions, setOpenQuestions] = useState<Record<string, boolean>>({})

  const toggleQuestion = (key: string) => {
    setOpenQuestions((prev) => ({
      ...prev,
      [key]: !prev[key]
    }))
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-700">
      {/* Disclaimer Banner */}
      <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-3 text-xs sm:text-sm text-amber-500 font-medium leading-relaxed">
        <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-amber-500" />
        <div>
          <span className="font-black uppercase tracking-wider block text-amber-400">ML Pattern & Statistical Analysis Notice</span>
          Topic priority scores (0–100) and upcoming question possibilities are computed via TF-IDF bigram cosine clustering, recency weighting, marks share, and logistic likelihood modeling. Click any Strategic Topic Card to inspect upcoming questions, and click any question to reveal its answer, real example, and related study content.
        </div>
      </div>

      {/* Interactive Topics Grid */}
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Target className="w-7 h-7 sm:w-8 sm:h-8 text-primary" />
            <div>
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight">STRATEGIC TOPIC RANKING</h2>
              <p className="text-xs sm:text-sm text-muted-foreground font-medium">
                ML-ranked by cosine pattern clustering, marks weightage, recency &amp; upcoming question possibility
              </p>
            </div>
          </div>
          <Badge variant="outline" className="h-8 px-3 rounded-xl border-primary/30 text-primary font-bold text-xs self-start sm:self-auto">
            {topics.length} Topics Analyzed
          </Badge>
        </div>

        {topics.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {topics.map((topic, index) => {
              const pScore = topic.priorityScore ?? topic.probabilityMatch ?? 70
              const possibility = topic.probabilityMatch ?? topic.mlConfidence ?? pScore
              const isSelected = selectedTopic === topic.name
              const topicQuestions: TopicUpcomingQuestion[] =
                topic.upcomingQuestions && topic.upcomingQuestions.length > 0
                  ? topic.upcomingQuestions
                  : [
                      {
                        question: `Explain the core concepts and analytical workflow of ${topic.name} (${topic.unit || "Core"}) with reference to recent exam patterns.`,
                        type: "Written",
                        possibilityPct: possibility,
                        marks: topic.totalMarks || 10,
                        difficulty: "Standard",
                        answer: `1. Core Theory: Define ${topic.name} and state its fundamental conditions.\n2. Step-by-Step Analysis: Walk through standard exam derivations or mechanisms.\n3. Verification: Highlight edge cases and expected output constraints.`,
                        realExample: `Worked Example (${topic.name}): Trace ${topic.name} with concrete sample inputs, show intermediate transitions, and verify final results against standard unit rules.`,
                        relatedContent: `${topic.unit || "Syllabus Core"} • High-priority exam topic (${possibility}% predicted possibility).`,
                        sourceEvidence: topic.sampleEvidence
                      }
                    ]

              return (
                <Card
                  key={`${topic.name}_${index}`}
                  onClick={() => setSelectedTopic(isSelected ? null : topic.name)}
                  className={`group transition-all duration-300 cursor-pointer border-2 rounded-3xl overflow-hidden ${
                    isSelected
                      ? "lg:col-span-2 border-primary bg-primary/5 shadow-2xl"
                      : "hover:border-primary/40 hover:scale-[1.01] shadow-md"
                  }`}
                >
                  <CardContent className="p-6 space-y-5">
                    {/* Header */}
                    <div className="flex justify-between items-start gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-black text-base flex-shrink-0 shadow-inner">
                          #{index + 1}
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-black text-lg sm:text-xl truncate group-hover:text-primary transition-colors">
                            {topic.name}
                          </h4>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5">
                            {topic.unit && (
                              <span className="text-xs text-muted-foreground font-semibold flex items-center gap-1 truncate">
                                <Layers className="w-3 h-3 text-primary flex-shrink-0" /> {topic.unit}
                              </span>
                            )}
                            <span className="text-[11px] font-bold text-emerald-500">
                              • {possibility}% Upcoming Possibility
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Badge
                          className={`px-3 py-1 rounded-full font-black text-xs ${
                            pScore >= 80 ? "bg-emerald-600 text-white" : pScore >= 60 ? "bg-indigo-600 text-white" : "bg-amber-600 text-white"
                          }`}
                        >
                          {pScore} PRIORITY
                        </Badge>
                        {isSelected ? (
                          <ChevronUp className="w-4 h-4 text-primary" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-muted-foreground group-hover:text-primary" />
                        )}
                      </div>
                    </div>

                    {/* Feature Metric Pills */}
                    <div className="grid grid-cols-3 gap-2 text-center pt-1">
                      <div className="p-2.5 rounded-xl bg-muted/40 border">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">Appearances</div>
                        <div className="text-sm font-black text-foreground mt-0.5">
                          {topic.frequency}% {topic.totalPapers ? `/ ${topic.totalPapers}p` : ""}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-muted/40 border">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">Total Marks</div>
                        <div className="text-sm font-black text-primary mt-0.5">
                          {topic.totalMarks ? `${topic.totalMarks}M` : "12M"}
                          {topic.marksSharePct ? ` (${topic.marksSharePct}%)` : ""}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-muted/40 border">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">ML Possibility</div>
                        <div className="text-sm font-black mt-0.5 flex items-center justify-center gap-1 text-green-500">
                          <TrendingUp className="w-3 h-3" />
                          {possibility}%
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-bold text-muted-foreground">
                        <span>Relative Examination Weight &amp; ML Likelihood</span>
                        <span>{pScore}%</span>
                      </div>
                      <Progress value={pScore} className="h-2 rounded-full" />
                    </div>

                    {!isSelected && (
                      <div className="text-[11px] font-bold text-primary/90 flex items-center justify-between pt-1">
                        <span>{topicQuestions.length} Upcoming Questions Ready</span>
                        <span className="underline">Click card to view questions &amp; answers →</span>
                      </div>
                    )}

                    {/* Expanded Card: ML Evidence + Interactive Questions + Expandable Answer / Real Example / Related Content */}
                    {isSelected && (
                      <div
                        className="pt-4 border-t border-border/60 space-y-5 animate-in slide-in-from-top-2 duration-300"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* ML Evidence */}
                        <div className="space-y-2 p-4 rounded-2xl bg-background/60 border">
                          <div className="text-xs font-black uppercase tracking-wider text-primary flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4 text-primary" /> ML Pattern Evidence &amp; Scoring Signals
                          </div>
                          {topic.scoreExplanation && topic.scoreExplanation.length > 0 ? (
                            <ul className="space-y-1.5 text-xs text-muted-foreground font-medium">
                              {topic.scoreExplanation.map((exp, eIdx) => (
                                <li key={eIdx} className="flex items-start gap-2">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-green-500 flex-shrink-0 mt-0.5" />
                                  <span>{exp}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-muted-foreground italic">
                              Evaluated across historical paper frequency, marks share, and curriculum coverage.
                            </p>
                          )}
                        </div>

                        {/* Upcoming Predicted Questions for this Strategic Card */}
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <div className="text-xs font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                              <HelpCircle className="w-4 h-4" /> Higher-Possibility Upcoming Questions ({topicQuestions.length})
                            </div>
                            <span className="text-[10px] font-semibold text-muted-foreground">
                              Click any question to open Answer, Real Example &amp; Related Content
                            </span>
                          </div>

                          <div className="space-y-3">
                            {topicQuestions.map((qItem, qIdx) => {
                              const qKey = `${topic.name}::${qIdx}`
                              const isQOpen = !!openQuestions[qKey]

                              return (
                                <div
                                  key={qKey}
                                  onClick={() => toggleQuestion(qKey)}
                                  className={`rounded-2xl border-2 p-4 transition-all cursor-pointer ${
                                    isQOpen
                                      ? "border-emerald-500/50 bg-background/90 shadow-lg"
                                      : "border-border/70 bg-background/50 hover:border-primary/50"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Badge variant="outline" className="text-[10px] font-black border-primary/40 text-primary">
                                        {qItem.type} • {qItem.marks}M
                                      </Badge>
                                      <Badge className="bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-black">
                                        {qItem.possibilityPct}% Possibility
                                      </Badge>
                                    </div>
                                    <span className="text-[11px] font-bold text-primary flex items-center gap-1">
                                      {isQOpen ? (
                                        <>
                                          Hide Answer &amp; Example <ChevronUp className="w-3.5 h-3.5" />
                                        </>
                                      ) : (
                                        <>
                                          Open Answer &amp; Real Example <ChevronDown className="w-3.5 h-3.5" />
                                        </>
                                      )}
                                    </span>
                                  </div>

                                  <p className="text-xs sm:text-sm font-bold text-foreground whitespace-pre-line leading-relaxed">
                                    Q{qIdx + 1}. {qItem.question}
                                  </p>

                                  {/* Question Answer + Real Example + Related Content Drawer */}
                                  {isQOpen && (
                                    <div
                                      className="mt-4 pt-3 border-t border-border/60 space-y-3 animate-in fade-in duration-200"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {/* Answer */}
                                      <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-1">
                                        <div className="text-[11px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                                          <BookOpen className="w-3.5 h-3.5" /> Answer &amp; Key Solution Steps
                                        </div>
                                        <p className="text-xs text-foreground/90 whitespace-pre-line leading-relaxed">
                                          {qItem.answer}
                                        </p>
                                      </div>

                                      {/* Real Example */}
                                      <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/25 space-y-1">
                                        <div className="text-[11px] font-black uppercase tracking-wider text-blue-400 flex items-center gap-1.5">
                                          <Lightbulb className="w-3.5 h-3.5" /> Real Example &amp; Worked Illustration
                                        </div>
                                        <p className="text-xs text-foreground/90 whitespace-pre-line leading-relaxed">
                                          {qItem.realExample}
                                        </p>
                                      </div>

                                      {/* Related Content */}
                                      <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/25 space-y-1">
                                        <div className="text-[11px] font-black uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                                          <Link2 className="w-3.5 h-3.5" /> Related Syllabus Content &amp; Evidence
                                        </div>
                                        <p className="text-xs text-muted-foreground leading-relaxed">
                                          {qItem.relatedContent}
                                        </p>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => setSelectedTopic(null)}
                            className="text-[11px] font-bold text-muted-foreground hover:text-primary underline cursor-pointer"
                          >
                            Collapse Strategic Topic Card ↑
                          </button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        ) : (
          <div className="py-20 text-center border-4 border-dashed rounded-3xl bg-muted/10">
            <p className="text-xl font-black text-muted-foreground uppercase tracking-widest">Awaiting Analysis...</p>
          </div>
        )}
      </div>

      {/* Patterns Discovered */}
      {patterns.length > 0 && (
        <Card className="border-2 shadow-xl overflow-hidden rounded-3xl">
          <CardHeader className="bg-muted/20 border-b py-4">
            <CardTitle className="text-base font-black uppercase tracking-wider flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary" /> Examination Pattern Highlights
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
            {patterns.map((pat, idx) => (
              <div key={idx} className="p-4 rounded-2xl bg-primary/5 border border-primary/20 space-y-1">
                <div className="text-sm font-black text-foreground">{pat.pattern}</div>
                <div className="text-xs text-muted-foreground font-medium">{pat.description}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Source Material Insight */}
      <Card className="border-2 shadow-xl overflow-hidden rounded-3xl">
        <CardHeader className="bg-muted/20 py-4 border-b">
          <CardTitle className="text-sm font-black uppercase tracking-widest flex items-center gap-2">
            <FileSearch className="w-5 h-5 text-primary" /> Source Syllabus Preview
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-6">
          <ScrollArea className="h-36 w-full rounded-2xl border-2 p-4 bg-muted/10">
            <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed font-mono">
              {extractedText || "No context provided for this session..."}
            </p>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
