"use client"

import React, { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Film,
  Upload,
  FileText,
  Sparkles,
  Play,
  Download,
  Code2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Wand2,
  Layers,
  Trash2,
  RefreshCw,
} from "lucide-react"
import type {
  ManimAnimationStyle,
  ManimRenderQuality,
  ManimServiceHealth,
  ManimVideoGenerationResult,
} from "@/lib/types/manim-service"

const STYLE_OPTIONS: Array<{ id: ManimAnimationStyle; label: string; desc: string }> = [
  { id: "concept-flow", label: "Concept Flow", desc: "Nodes + arrows + bullet takeaways" },
  { id: "formula-breakdown", label: "Formula Breakdown", desc: "Highlights equations & variable rules" },
  { id: "step-by-step", label: "Step-by-Step Guide", desc: "Ordered algorithm / process walk-through" },
  { id: "architecture-diagram", label: "System Architecture", desc: "Component boxes & data pipeline" },
]

export function ManimVideoStudio() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [pastedText, setPastedText] = useState("")
  const [videoTitle, setVideoTitle] = useState("")
  const [animationStyle, setAnimationStyle] = useState<ManimAnimationStyle>("concept-flow")
  const [renderQuality, setRenderQuality] = useState<ManimRenderQuality>("low")

  const [health, setHealth] = useState<ManimServiceHealth | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [statusMessage, setStatusMessage] = useState("")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [result, setResult] = useState<ManimVideoGenerationResult | null>(null)
  const [editableCode, setEditableCode] = useState("")
  const [outputTab, setOutputTab] = useState<"video" | "code" | "storyboard">("video")
  const [copiedCode, setCopiedCode] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let mounted = true
    fetch("/api/ai/manim-video?action=health")
      .then((r) => r.json())
      .then((d) => {
        if (mounted) setHealth(d)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 15 * 1024 * 1024) {
      setErrorMessage("PDF or document exceeds 15MB limit. Please choose a smaller file.")
      return
    }
    setErrorMessage(null)
    setSelectedFile(file)
    if (!videoTitle.trim()) {
      setVideoTitle(file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " "))
    }
  }

  const runGeneration = async (mode: "full" | "script-only" | "render-code") => {
    setErrorMessage(null)
    if (mode !== "render-code" && !selectedFile && pastedText.trim().length < 20) {
      setErrorMessage("Please upload a PDF/notes file OR paste at least 20 characters of study content.")
      return
    }
    if (mode === "render-code" && !editableCode.trim()) {
      setErrorMessage("Manim Python code cannot be empty.")
      return
    }

    setIsGenerating(true)
    setStatusMessage(
      mode === "script-only"
        ? "Analyzing PDF & generating Manim Python animation script..."
        : mode === "render-code"
        ? "Rendering custom Manim Python script into MP4 animation..."
        : "Extracting PDF concepts, synthesizing code with lightweight AI, & rendering MP4 video..."
    )

    try {
      const form = new FormData()
      if (selectedFile && mode !== "render-code") {
        form.append("file", selectedFile)
      }
      form.append("pastedText", pastedText)
      form.append("title", videoTitle.trim())
      form.append("style", animationStyle)
      form.append("quality", renderQuality)
      form.append("mode", mode)
      if (mode === "render-code") {
        form.append("customCode", editableCode)
      }

      const res = await fetch("/api/ai/manim-video", {
        method: "POST",
        credentials: "include",
        body: form,
      })
      const data: ManimVideoGenerationResult = await res.json()

      if (!res.ok || !data.success) {
        setErrorMessage(data.error || "Failed to generate Manim animation.")
        return
      }

      setResult((prev) => ({
        ...prev,
        ...data,
        storyboard: data.storyboard || prev?.storyboard,
        extractedPreview: data.extractedPreview || prev?.extractedPreview,
      }))
      if (data.manimCode) {
        setEditableCode(data.manimCode)
      }
      setOutputTab(mode === "script-only" ? "code" : "video")
    } catch (err: any) {
      setErrorMessage(err?.message || "Network error connecting to Manim Video service.")
    } finally {
      setIsGenerating(false)
      setStatusMessage("")
    }
  }

  const handleCopyCode = () => {
    if (!editableCode) return
    navigator.clipboard.writeText(editableCode)
    setCopiedCode(true)
    setTimeout(() => setCopiedCode(false), 2500)
  }

  const handleLoadSample = () => {
    setVideoTitle("QuickSort Divide & Conquer")
    setAnimationStyle("step-by-step")
    setPastedText(
      "QuickSort Algorithm Overview:\n" +
        "1. Pick a Pivot element from the array (last, middle, or random element).\n" +
        "2. Partition elements smaller than Pivot to left, larger elements to right.\n" +
        "3. Recursively apply QuickSort to Left and Right sub-arrays.\n" +
        "Time Complexity: Average O(n log n), Worst Case O(n^2)."
    )
    setErrorMessage(null)
  }

  const handleClear = () => {
    setSelectedFile(null)
    setPastedText("")
    setVideoTitle("")
    setResult(null)
    setEditableCode("")
    setErrorMessage(null)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  return (
    <div className="container mx-auto py-6 sm:py-8 px-4 max-w-6xl space-y-6 animate-in fade-in duration-300">
      {/* Header Banner */}
      <div className="rounded-3xl p-6 sm:p-8 border border-cyan-500/30 bg-gradient-to-br from-slate-950 via-indigo-950/50 to-slate-950 shadow-2xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-black text-[11px] px-3 py-0.5">
                <Film className="w-3.5 h-3.5 mr-1.5" /> MANIM VIDEO STUDIO
              </Badge>
              {health?.ollamaAvailable ? (
                <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px]">
                  <Sparkles className="w-3 h-3 mr-1" /> Lightweight Model: {health.lightweightModel || "qwen3:4b"}
                </Badge>
              ) : (
                <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px]">
                  Python Smart Storyboard Ready
                </Badge>
              )}
              {health?.manimReady && (
                <Badge className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px]">
                  Python + Manim Isolated Service
                </Badge>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              PDF & Notes to Animated Explainer Video
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
              Upload a study PDF or paste your notes. Our isolated Python Manim engine + lightweight local model automatically extracts core concepts, generates clean Manim animation code, and renders a downloadable MP4 lesson video.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleLoadSample}
              className="border-white/15 bg-white/5 text-white hover:bg-white/10 text-xs font-bold"
            >
              <Wand2 className="w-3.5 h-3.5 mr-1.5 text-cyan-400" /> Load Sample Notes
            </Button>
            {(selectedFile || pastedText || result) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClear}
                className="border-rose-500/30 text-rose-300 hover:bg-rose-500/10 text-xs font-bold"
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" /> Clear
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Main Split Studio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Input Controls */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl p-5 border border-white/10 bg-slate-950/80 shadow-xl space-y-4">
            <div>
              <Label className="text-xs font-black uppercase tracking-wider text-slate-300 mb-1.5 block">
                1. Video Title (Optional)
              </Label>
              <Input
                value={videoTitle}
                onChange={(e) => setVideoTitle(e.target.value)}
                placeholder="e.g. Backpropagation & Chain Rule"
                className="bg-black/40 border-white/15 text-white text-sm rounded-xl"
              />
            </div>

            {/* PDF Upload Drop Box */}
            <div>
              <Label className="text-xs font-black uppercase tracking-wider text-slate-300 mb-1.5 block">
                2. Upload Study PDF (Optional)
              </Label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full p-4 rounded-xl border-2 border-dashed border-cyan-500/30 hover:border-cyan-400/60 bg-cyan-500/5 hover:bg-cyan-500/10 transition flex items-center justify-center gap-3 text-left"
              >
                <div className="w-10 h-10 rounded-xl bg-cyan-500/20 flex items-center justify-center text-cyan-300 shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  {selectedFile ? (
                    <>
                      <div className="text-xs font-black text-white truncate">{selectedFile.name}</div>
                      <div className="text-[11px] text-emerald-400">
                        {(selectedFile.size / 1024).toFixed(1)} KB ready to extract
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-xs font-bold text-white">Click to attach PDF, TXT, or MD</div>
                      <div className="text-[11px] text-slate-400">Supports lecture slides, notes, & formulas (up to 15MB)</div>
                    </>
                  )}
                </div>
              </button>
            </div>

            {/* Pasted PDF / Study Notes */}
            <div>
              <Label className="text-xs font-black uppercase tracking-wider text-slate-300 mb-1.5 block">
                3. Or Paste PDF Text / Topic Notes
              </Label>
              <Textarea
                rows={6}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste paragraphs, definitions, formulas, or algorithm steps directly from your PDF..."
                className="bg-black/40 border-white/15 text-white text-xs sm:text-sm rounded-xl resize-y"
              />
              <div className="flex justify-between text-[10px] text-slate-400 mt-1">
                <span>{pastedText.length.toLocaleString()} characters pasted</span>
                <span>LaTeX-free crisp Manim graphics</span>
              </div>
            </div>

            {/* Style & Quality Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-[11px] font-bold text-slate-300 mb-1 block">Animation Style</Label>
                <select
                  value={animationStyle}
                  onChange={(e) => setAnimationStyle(e.target.value as ManimAnimationStyle)}
                  className="w-full bg-slate-900 border border-white/15 text-white rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  {STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-[11px] font-bold text-slate-300 mb-1 block">Render Quality</Label>
                <select
                  value={renderQuality}
                  onChange={(e) => setRenderQuality(e.target.value as ManimRenderQuality)}
                  className="w-full bg-slate-900 border border-white/15 text-white rounded-xl px-3 py-2 text-xs font-semibold"
                >
                  <option value="low">480p Fast Lite (Recommended)</option>
                  <option value="medium">720p HD Crisp</option>
                </select>
              </div>
            </div>

            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="space-y-2 pt-1">
              <Button
                type="button"
                onClick={() => runGeneration("full")}
                disabled={isGenerating}
                className="w-full h-11 bg-gradient-to-r from-cyan-600 via-indigo-600 to-purple-600 hover:from-cyan-500 hover:to-purple-500 text-white font-black text-xs sm:text-sm rounded-xl shadow-lg"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Generating Animation Video...
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 mr-2" /> Generate Manim Video & Auto-Code
                  </>
                )}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => runGeneration("script-only")}
                disabled={isGenerating}
                className="w-full h-9 border-white/15 text-slate-200 hover:bg-white/5 text-xs font-bold rounded-xl"
              >
                <Code2 className="w-3.5 h-3.5 mr-1.5 text-cyan-400" /> Generate Manim Python Code Only
              </Button>
            </div>

            {isGenerating && statusMessage && (
              <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-200 text-xs flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-cyan-400" />
                <span>{statusMessage}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Video Preview, Editable Manim Code & Storyboard */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl p-5 border border-white/10 bg-slate-950/80 shadow-xl h-full flex flex-col">
            <Tabs value={outputTab} onValueChange={(v) => setOutputTab(v as any)} className="flex-1 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                <TabsList className="bg-black/50 border border-white/10">
                  <TabsTrigger value="video" className="text-xs font-bold gap-1.5">
                    <Film className="w-3.5 h-3.5" /> Video Output
                  </TabsTrigger>
                  <TabsTrigger value="code" className="text-xs font-bold gap-1.5">
                    <Code2 className="w-3.5 h-3.5" /> Manim Python Code
                  </TabsTrigger>
                  <TabsTrigger value="storyboard" className="text-xs font-bold gap-1.5">
                    <Layers className="w-3.5 h-3.5" /> AI Storyboard
                  </TabsTrigger>
                </TabsList>

                {result?.engine && (
                  <Badge variant="outline" className="text-[10px] text-cyan-300 border-cyan-500/30 font-mono">
                    Engine: {result.engine}
                  </Badge>
                )}
              </div>

              {/* VIDEO PREVIEW TAB */}
              <TabsContent value="video" className="flex-1 pt-4 space-y-4">
                {result?.videoUrl ? (
                  <>
                    <div className="rounded-2xl overflow-hidden border border-white/15 bg-black aspect-video flex items-center justify-center shadow-2xl">
                      <video
                        key={result.videoUrl}
                        src={result.videoUrl}
                        controls
                        autoPlay
                        playsInline
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
                      <div className="flex items-center gap-2 text-emerald-300 font-bold">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          Rendered MP4 Ready
                          {result.sizeBytes ? ` (${(result.sizeBytes / 1024).toFixed(0)} KB)` : ""}
                        </span>
                      </div>
                      <a
                        href={result.videoUrl}
                        download={result.videoFilename || "aura-manim-lesson.mp4"}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs transition"
                      >
                        <Download className="w-3.5 h-3.5" /> Download MP4
                      </a>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 min-h-[360px] rounded-2xl border border-dashed border-white/10 bg-black/30 flex flex-col items-center justify-center p-8 text-center space-y-3">
                    <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                      <Film className="w-8 h-8" />
                    </div>
                    <h3 className="text-base font-black text-white">Your Animated Study Video Appears Here</h3>
                    <p className="text-xs text-slate-400 max-w-md">
                      Attach a PDF or paste lecture notes on the left, then click{" "}
                      <strong className="text-cyan-300">Generate Manim Video & Auto-Code</strong> to build automated animations.
                    </p>
                  </div>
                )}
              </TabsContent>

              {/* EDITABLE MANIM CODE TAB */}
              <TabsContent value="code" className="flex-1 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-300 font-bold">
                    Auto-Generated Manim Script (Editable Python)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleCopyCode}
                      disabled={!editableCode}
                      className="h-8 text-xs border-white/15 text-slate-200"
                    >
                      {copiedCode ? <Check className="w-3.5 h-3.5 mr-1 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                      {copiedCode ? "Copied" : "Copy Code"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => runGeneration("render-code")}
                      disabled={isGenerating || !editableCode.trim()}
                      className="h-8 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 mr-1 ${isGenerating ? "animate-spin" : ""}`} />
                      Render Video from Code
                    </Button>
                  </div>
                </div>

                <Textarea
                  rows={16}
                  value={editableCode}
                  onChange={(e) => setEditableCode(e.target.value)}
                  placeholder="# Generated Manim Python scene code will appear here..."
                  className="font-mono text-xs bg-black/70 border-white/15 text-cyan-200 rounded-xl leading-relaxed"
                />
              </TabsContent>

              {/* AI STORYBOARD TAB */}
              <TabsContent value="storyboard" className="flex-1 pt-4 space-y-3">
                {result?.storyboard ? (
                  <div className="space-y-3">
                    <div className="p-4 rounded-xl bg-white/5 border border-white/10">
                      <div className="text-sm font-black text-white">{result.storyboard.topicTitle}</div>
                      <div className="text-xs text-slate-300 mt-1">{result.storyboard.summary}</div>
                    </div>

                    <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                      {result.storyboard.scenes.map((sc, i) => (
                        <div key={i} className="p-3.5 rounded-xl bg-black/40 border border-white/10 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-black text-cyan-300">
                              Slide {i + 1}: {sc.heading}
                            </span>
                            <div className="flex gap-1 flex-wrap">
                              {sc.diagramNodes?.map((n, j) => (
                                <Badge key={j} variant="outline" className="text-[10px] border-white/15 text-slate-300">
                                  {n}
                                </Badge>
                              ))}
                            </div>
                          </div>
                          <ul className="space-y-1 text-xs text-slate-300 list-disc list-inside">
                            {sc.bullets.map((b, k) => (
                              <li key={k}>{b}</li>
                            ))}
                          </ul>
                          {sc.formulaOrCode && (
                            <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 font-mono text-[11px]">
                              {sc.formulaOrCode}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {result.extractedPreview && (
                      <div className="p-3 rounded-xl bg-black/40 border border-white/10 space-y-1">
                        <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5" /> Extracted Content Preview
                          {result.pageCount ? ` (${result.pageCount} pages)` : ""}
                        </div>
                        <p className="text-[11px] text-slate-300 line-clamp-4">{result.extractedPreview}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="min-h-[300px] flex items-center justify-center text-xs text-slate-400">
                    Generate a script or video first to view the extracted scene storyboard.
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ManimVideoStudio
