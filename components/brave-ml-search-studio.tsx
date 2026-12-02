"use client"

import React, { useState, useEffect, useCallback } from "react"
import { useNav } from "@/hooks/use-nav"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Search,
  Sparkles,
  Database,
  ShieldCheck,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  Cpu,
  Layers,
  Key,
  Clock,
  CheckCircle2,
  AlertCircle,
  TrendingUp,
} from "lucide-react"
import {
  clearUserBraveCache,
  getCachedBraveSearchForUser,
  listRecentUserCachedQueries,
  saveBraveSearchToUserCache,
} from "@/lib/brave-browser-cache"
import type {
  BraveFreshnessFilter,
  BraveMlSearchResponse,
  BraveMlServiceHealth,
} from "@/lib/types/brave-ml"

function safeExternalUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    if (u.protocol === "https:" || u.protocol === "http:") return u.href
  } catch {}
  return "#"
}

export function BraveMlSearchStudio() {
  const { sessionUser } = useNav()
  const userKey = sessionUser?.id || sessionUser?.email || ""

  const [query, setQuery] = useState("")
  const [focusPattern, setFocusPattern] = useState("")
  const [freshness, setFreshness] = useState<BraveFreshnessFilter>("")
  const [personalBraveKey, setPersonalBraveKey] = useState("")
  const [showKeyInput, setShowKeyInput] = useState(false)

  const [health, setHealth] = useState<BraveMlServiceHealth | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BraveMlSearchResponse | null>(null)
  const [selectedClusterId, setSelectedClusterId] = useState<number | null>(null)
  const [recentCached, setRecentCached] = useState<Array<{ query: string; cachedAt: number; totalResults: number }>>([])

  const refreshRecentCache = useCallback(() => {
    setRecentCached(listRecentUserCachedQueries(userKey))
  }, [userKey])

  useEffect(() => {
    refreshRecentCache()
    setResult(null)
    setSelectedClusterId(null)
  }, [userKey, refreshRecentCache])

  useEffect(() => {
    let active = true
    fetch("/api/ai/brave-search")
      .then((r) => r.json())
      .then((d) => {
        if (active) setHealth(d)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const runSearch = async (overrideQuery?: string, forceRefresh = false) => {
    const q = (overrideQuery !== undefined ? overrideQuery : query).trim()
    setError(null)
    setSelectedClusterId(null)

    if (!userKey) {
      setError("Please sign in first to use isolated multi-user Brave ML search.")
      return
    }
    if (q.length < 2) {
      setError("Please enter at least 2 characters to search.")
      return
    }
    if (overrideQuery !== undefined) {
      setQuery(overrideQuery)
    }

    // 1. Check user-scoped browser cache first unless forceRefresh requested
    if (!forceRefresh) {
      const cached = getCachedBraveSearchForUser(userKey, q, freshness, focusPattern)
      if (cached) {
        setResult(cached)
        refreshRecentCache()
        return
      }
    }

    setLoading(true)
    try {
      const res = await fetch("/api/ai/brave-search", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(personalBraveKey.trim() ? { "x-brave-api-key": personalBraveKey.trim() } : {}),
        },
        body: JSON.stringify({
          userId: userKey,
          query: q,
          count: 12,
          freshness,
          focusPattern: focusPattern.trim(),
          forceRefresh,
        }),
      })

      const data: BraveMlSearchResponse = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || "Failed to retrieve search results.")
        return
      }

      saveBraveSearchToUserCache(userKey, q, freshness, focusPattern, data)
      setResult(data)
      refreshRecentCache()
    } catch (err: any) {
      setError(err?.message || "Network error querying Brave ML Pattern container.")
    } finally {
      setLoading(false)
    }
  }

  const handleClearMyCache = () => {
    clearUserBraveCache(userKey)
    refreshRecentCache()
    if (result?.fromBrowserCache) {
      setResult(null)
    }
  }

  const displayedResults =
    result?.results?.filter((r) => selectedClusterId === null || r.clusterId === selectedClusterId) || []

  return (
    <div className="container mx-auto py-6 sm:py-8 px-4 max-w-6xl space-y-6 animate-in fade-in duration-300">
      {/* Header Container */}
      <div className="rounded-3xl p-6 sm:p-8 border border-orange-500/30 bg-gradient-to-br from-slate-950 via-orange-950/25 to-slate-950 shadow-2xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-orange-500/20 text-orange-300 border border-orange-500/40 font-black text-[11px] px-3 py-0.5">
                <Search className="w-3.5 h-3.5 mr-1.5" /> BRAVE ML PATTERN SEARCH
              </Badge>
              <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px]">
                <ShieldCheck className="w-3 h-3 mr-1" /> Isolated User Cache: {sessionUser?.name || "Student"}
              </Badge>
              <Badge className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px]">
                <Cpu className="w-3 h-3 mr-1" /> {health?.mlEngine || "scikit-learn:Tfidf+KMeans+Cosine"}
              </Badge>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              Brave Web Search + Python ML Pattern Discovery
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
              Search via Brave Search API and run Python Machine Learning (TF-IDF + K-Means Clustering) in an isolated container to uncover recurring patterns—served directly from your private browser cache for instant repeats.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowKeyInput((v) => !v)}
              className="border-white/15 bg-white/5 text-white hover:bg-white/10 text-xs font-bold"
            >
              <Key className="w-3.5 h-3.5 mr-1.5 text-orange-400" />
              {personalBraveKey ? "Brave Key Active" : "Brave API Key"}
            </Button>
            {recentCached.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleClearMyCache}
                className="border-rose-500/30 text-rose-300 hover:bg-rose-500/10 text-xs font-bold"
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" /> Clear My Cache ({recentCached.length})
              </Button>
            )}
          </div>
        </div>

        {showKeyInput && (
          <div className="mt-4 pt-4 border-t border-white/10 flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
            <div className="flex-1">
              <Label className="text-[11px] font-bold text-slate-300 mb-1 block">
                Personal Brave Search API Key (Kept strictly in memory for your session, never stored on server)
              </Label>
              <Input
                type="password"
                value={personalBraveKey}
                onChange={(e) => setPersonalBraveKey(e.target.value)}
                placeholder={
                  health?.braveApiKeyConfigured
                    ? "Server BRAVE_SEARCH_API_KEY active — leave empty or override..."
                    : "Enter Brave Search API X-Subscription-Token (optional)..."
                }
                className="bg-black/50 border-white/15 text-white text-xs rounded-xl"
              />
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => setShowKeyInput(false)}
              className="bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold h-9 px-4 rounded-xl"
            >
              Done
            </Button>
          </div>
        )}
      </div>

      {/* Search Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          runSearch(undefined, false)
        }}
        className="rounded-2xl p-5 border border-white/10 bg-slate-950/80 shadow-xl space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6">
            <Label className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1 block">
              Search Query
            </Label>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Transformer attention mechanism time complexity..."
              className="bg-black/40 border-white/15 text-white text-sm h-10 rounded-xl"
            />
          </div>

          <div className="md:col-span-4">
            <Label className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1 block">
              ML Pattern Focus (Optional)
            </Label>
            <Input
              value={focusPattern}
              onChange={(e) => setFocusPattern(e.target.value)}
              placeholder="e.g. formulas, exam questions, pitfalls"
              className="bg-black/40 border-white/15 text-white text-sm h-10 rounded-xl"
            />
          </div>

          <div className="md:col-span-2">
            <Label className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1 block">
              Freshness
            </Label>
            <select
              value={freshness}
              onChange={(e) => setFreshness(e.target.value as BraveFreshnessFilter)}
              className="w-full h-10 bg-slate-900 border border-white/15 text-white rounded-xl px-3 text-xs font-semibold"
            >
              <option value="">All Time</option>
              <option value="pd">Past 24h</option>
              <option value="pw">Past Week</option>
              <option value="pm">Past Month</option>
              <option value="py">Past Year</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {recentCached.slice(0, 5).map((item) => (
              <button
                key={`${item.query}-${item.cachedAt}`}
                type="button"
                onClick={() => runSearch(item.query, false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 hover:bg-orange-500/20 border border-white/10 hover:border-orange-500/40 text-[11px] text-slate-300 hover:text-white transition"
              >
                <Database className="w-3 h-3 text-emerald-400" />
                <span className="max-w-[160px] truncate">{item.query}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {result && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => runSearch(undefined, true)}
                className="border-white/15 text-slate-200 hover:bg-white/10 text-xs font-bold h-10 px-4 rounded-xl"
              >
                <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Fresh Live Search
              </Button>
            )}
            <Button
              type="submit"
              disabled={loading}
              className="bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white font-black text-xs h-10 px-6 rounded-xl shadow-lg"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Analyzing Patterns...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 mr-2" /> Search & Find ML Patterns
                </>
              )}
            </Button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </form>

      {/* Results & ML Pattern Analysis */}
      {result && (
        <div className="space-y-6">
          {/* Status Strip */}
          <div className="p-3.5 rounded-2xl border border-white/10 bg-black/40 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-200">
              {result.fromBrowserCache ? (
                <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-black text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Served From Your Browser Cache
                </Badge>
              ) : (
                <Badge className="bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-black text-[11px]">
                  Live Container Result ({result.source === "brave-api" ? "Brave Search API" : "Public Search Index"})
                </Badge>
              )}
              <span className="text-slate-300 font-medium">{result.insightsSummary}</span>
            </div>
            {result.cachedAt && (
              <span className="text-[11px] text-slate-400 flex items-center gap-1 font-mono">
                <Clock className="w-3 h-3" /> {new Date(result.cachedAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Python ML Clusters + Top TF-IDF Patterns */}
            <div className="lg:col-span-4 space-y-4">
              {/* Topic Clusters */}
              <div className="rounded-2xl p-4 border border-white/10 bg-slate-950/80 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase tracking-wider text-orange-300 flex items-center gap-1.5">
                    <Layers className="w-4 h-4" /> K-Means Topic Clusters
                  </h3>
                  {selectedClusterId !== null && (
                    <button
                      type="button"
                      onClick={() => setSelectedClusterId(null)}
                      className="text-[11px] text-cyan-400 hover:underline font-bold"
                    >
                      Show All
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {result.clusters?.map((cl) => {
                    const isSelected = selectedClusterId === cl.clusterId
                    return (
                      <button
                        key={cl.clusterId}
                        type="button"
                        onClick={() => setSelectedClusterId(isSelected ? null : cl.clusterId)}
                        className={`w-full text-left p-3 rounded-xl border transition space-y-1.5 ${
                          isSelected
                            ? "bg-orange-500/15 border-orange-400/60"
                            : "bg-white/5 border-white/10 hover:border-white/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-white truncate">{cl.label}</span>
                          <Badge className="bg-black/60 text-orange-300 border border-orange-500/30 text-[10px] shrink-0">
                            {cl.docCount} docs
                          </Badge>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug">{cl.summary}</p>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {cl.topTerms.map((t, idx) => (
                            <span
                              key={idx}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-black/50 text-slate-300 font-mono"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* TF-IDF Pattern Signals */}
              <div className="rounded-2xl p-4 border border-white/10 bg-slate-950/80 space-y-3">
                <h3 className="text-xs font-black uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4" /> Top ML Pattern Signals (TF-IDF)
                </h3>
                <div className="space-y-2">
                  {result.topKeywords?.map((kw) => (
                    <div key={kw.term} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-200">{kw.term}</span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {Math.round(kw.documentShare * 100)}% docs • score {kw.tfidfScore}
                        </span>
                      </div>
                      <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-cyan-500 to-orange-500 rounded-full"
                          style={{ width: `${Math.min(100, Math.round(kw.documentShare * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right: Ranked Search Results */}
            <div className="lg:col-span-8 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-white">
                  Ranked Sources ({displayedResults.length})
                </h3>
                <span className="text-[11px] text-slate-400 font-mono">
                  Ordered by Cosine Similarity + Position Prior
                </span>
              </div>

              {displayedResults.map((item, idx) => (
                <div
                  key={`${item.url}-${idx}`}
                  className="p-4 rounded-2xl border border-white/10 bg-slate-950/75 hover:border-orange-500/40 transition space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
                        <span>{item.domain}</span>
                        {item.age && <span>• {item.age}</span>}
                      </div>
                      <a
                        href={safeExternalUrl(item.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm sm:text-base font-black text-cyan-300 hover:text-orange-300 inline-flex items-center gap-1.5 break-words"
                      >
                        <span>{item.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    </div>

                    <Badge className="bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono text-[10px] shrink-0">
                      {(item.relevanceScore * 100).toFixed(0)}% Match
                    </Badge>
                  </div>

                  {item.description && (
                    <p className="text-xs text-slate-300 leading-relaxed">{item.description}</p>
                  )}

                  {item.matchedPatterns?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[10px] font-bold uppercase text-slate-500">Patterns:</span>
                      {item.matchedPatterns.map((pat, pIdx) => (
                        <Badge
                          key={pIdx}
                          variant="outline"
                          className="text-[10px] border-orange-500/30 text-orange-200 bg-orange-500/10"
                        >
                          {pat}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default BraveMlSearchStudio
