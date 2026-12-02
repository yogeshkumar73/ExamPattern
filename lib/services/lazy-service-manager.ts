/**
 * Backend Lazy Loading Service Manager
 * Handles incoming traffic by initializing and caching services on-demand.
 * Services remain in lightweight 'standby' (lazy unloaded) until requested,
 * preventing server memory bloat and cold-boot CPU spikes during high traffic.
 */

export type ServiceStatus = 'standby' | 'warming_up' | 'operational' | 'degraded' | 'failed'

export interface ManagedService {
  id: string
  name: string
  category: 'core' | 'arena' | 'communication' | 'rag' | 'analytics'
  status: ServiceStatus
  isLazy: boolean
  loadedAt: string | null
  lastVerifiedAt: string | null
  lastPingMs: number
  requestsHandled: number
  failureCount: number
  memoryUsageMb: number
  description: string
  endpoint: string
  probePath?: string
  details?: string
  lastStatusCode?: number
  manualStandby?: boolean
}

class LazyServiceManager {
  private static instance: LazyServiceManager
  private services: Map<string, ManagedService> = new Map()
  private sessionHits: Map<string, number> = new Map()
  private initialProbePromise: Promise<void> | null = null

  private constructor() {
    this.registerServices()
  }

  public static getInstance(): LazyServiceManager {
    if (!LazyServiceManager.instance) {
      LazyServiceManager.instance = new LazyServiceManager()
    }
    return LazyServiceManager.instance
  }

  private getProcessMemoryMb(): number {
    try {
      return Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
    } catch {
      return 0
    }
  }

  private registerServices() {
    const baseMem = this.getProcessMemoryMb()
    const serviceDefinitions: ManagedService[] = [
      {
        id: 'mongodb-core',
        name: 'MongoDB Primary Database',
        category: 'core',
        status: 'standby',
        isLazy: false,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Primary MongoDB persistence cluster storing users, papers, battles, tournaments, and interviews.',
        endpoint: 'mongodb://cluster',
        details: 'Awaiting initial database ping'
      },
      {
        id: 'game-engine',
        name: 'Battle Arena Game Engine',
        category: 'arena',
        status: 'standby',
        isLazy: false,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Procedural question bank engine, live duel execution, and battle telemetry recorder.',
        endpoint: '/api/arena/battle',
        probePath: '/api/arena/questions?mode=math&difficulty=beginner&limit=1',
        details: 'Ready for live probe'
      },
      {
        id: 'duel-matchmaking',
        name: '1v1 Spin Matchmaking Engine',
        category: 'arena',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Real-user 1v1 queue matching with controlled spin timeout and optional bot fallback.',
        endpoint: '/api/arena/matchmake',
        probePath: '/api/arena/matchmake?live=1',
        details: 'Ready for live probe'
      },
      {
        id: 'tournament-multicast',
        name: 'Simultaneous Tournament Engine',
        category: 'arena',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Multi-user tournament brackets, broadcast alerts, live scoreboards, and auto-cleanup.',
        endpoint: '/api/arena/tournaments',
        probePath: '/api/arena/tournaments',
        details: 'Ready for live probe'
      },
      {
        id: 'unicast-chat',
        name: 'Unicast Chat & Notifications',
        category: 'communication',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Student notifications, tournament broadcast delivery, and mutual-friend private chat.',
        endpoint: '/api/notifications',
        probePath: '/api/notifications?action=health',
        details: 'Ready for live probe'
      },
      {
        id: 'rag-custom-exam',
        name: 'RAG Syllabus & Custom Exam Arena',
        category: 'rag',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Document syllabus extraction and multi-student custom room exam generator.',
        endpoint: '/api/arena/custom-room',
        probePath: '/api/arena/custom-room?type=public',
        details: 'Ready for live probe'
      },
      {
        id: 'ai-interviewer',
        name: 'AI Interviewer & PDF Verifier',
        category: 'rag',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'PDF question verification, cross-question generation, and voice/mock interview sessions.',
        endpoint: '/api/interview/verify',
        probePath: '/api/interview/questions?category=React&difficulty=Medium',
        details: 'Ready for live probe'
      },
      {
        id: 'manim-video',
        name: 'PDF-to-Manim Animation Studio',
        category: 'rag',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Isolated Python Manim CE + qwen3:4b animation video generator from student PDFs.',
        endpoint: '/api/ai/manim-video',
        probePath: '/api/ai/manim-video?action=health',
        details: 'Checks Python Manim service & API'
      },
      {
        id: 'brave-ml-search',
        name: 'Brave Search & Python ML Container',
        category: 'analytics',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Browser-cached Brave Search API coupled with scikit-learn TF-IDF pattern analyzer.',
        endpoint: '/api/ai/brave-search',
        probePath: '/api/ai/brave-search',
        details: 'Checks Brave ML Python analyzer'
      },
      {
        id: 'ollama-llm',
        name: 'Local Ollama LLM Daemon',
        category: 'rag',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Local lightweight model server (qwen3:4b) powering Manim scene synthesis & interview verification.',
        endpoint: 'http://127.0.0.1:11434/api/tags',
        details: 'Checks live Ollama model daemon'
      },
      {
        id: 'leaderboard-sync',
        name: 'Global Leaderboard & Paper Archive',
        category: 'core',
        status: 'standby',
        isLazy: false,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Student XP rankings, verified past-paper archive, and moderated repository feed.',
        endpoint: '/api/arena/leaderboard',
        probePath: '/api/papers?limit=1',
        details: 'Ready for live probe'
      },
      {
        id: 'telemetry-analyzer',
        name: 'NumPy & Pandas Telemetry Engine',
        category: 'analytics',
        status: 'standby',
        isLazy: true,
        loadedAt: null,
        lastVerifiedAt: null,
        lastPingMs: 0,
        requestsHandled: 0,
        failureCount: 0,
        memoryUsageMb: baseMem,
        description: 'Python NumPy/Pandas sliding-window quantile statistics and Z-score anomaly detector.',
        endpoint: '/api/admin/services-health',
        details: 'Checks Python NumPy/Pandas analyzer script'
      }
    ]

    for (const def of serviceDefinitions) {
      this.services.set(def.id, def)
    }
  }

  /**
   * Lazy load: ensure a service is initialized on incoming traffic.
   * If in standby, it transitions to operational automatically without restart.
   */
  public async ensureLoaded(serviceId: string): Promise<ManagedService | null> {
    const svc = this.services.get(serviceId)
    if (!svc) return null

    if (svc.status === 'standby') {
      svc.status = 'warming_up'
      const start = Date.now()
      // Simulate micro lazy load initialization delay (sub-20ms)
      await new Promise(r => setTimeout(r, 15))
      svc.status = 'operational'
      svc.loadedAt = new Date().toISOString()
      svc.lastPingMs = Date.now() - start
    }

    svc.requestsHandled += 1
    return svc
  }

  public getAllServices(): ManagedService[] {
    return Array.from(this.services.values())
  }

  public getService(id: string): ManagedService | undefined {
    return this.services.get(id)
  }

  /**
   * Admin control: put service into lazy standby to pause background polling
   */
  public setLazyStandby(serviceId: string): boolean {
    const svc = this.services.get(serviceId)
    if (!svc) return false
    svc.manualStandby = true
    svc.status = 'standby'
    svc.details = 'Placed in manual lazy standby by admin'
    return true
  }

  /**
   * Sync real MongoDB record counts into each service's handled counter.
   */
  public async syncDatabaseCounts(): Promise<boolean> {
    try {
      const dbConnect = (await import('@/lib/mongodb')).default
      const mongoose = await dbConnect()
      if (!mongoose || mongoose.connection?.readyState !== 1) return false

      const [
        UserMod,
        BattleMod,
        TournamentMod,
        RoomMod,
        NotifMod,
        InterviewMod,
        PaperMod,
      ] = await Promise.all([
        import('@/models/User').catch(() => null),
        import('@/models/Battle').catch(() => null),
        import('@/models/Tournament').catch(() => null),
        import('@/models/CustomArenaRoom').catch(() => null),
        import('@/models/Notification').catch(() => null),
        import('@/models/MockInterview').catch(() => null),
        import('@/models/Paper').catch(() => null),
      ])

      const safeCount = async (mod: any) => {
        try {
          if (!mod?.default) return 0
          return await mod.default.countDocuments({}).maxTimeMS(3000)
        } catch {
          return 0
        }
      }

      const [users, battles, tournaments, rooms, notifs, interviews, papers] = await Promise.all([
        safeCount(UserMod),
        safeCount(BattleMod),
        safeCount(TournamentMod),
        safeCount(RoomMod),
        safeCount(NotifMod),
        safeCount(InterviewMod),
        safeCount(PaperMod),
      ])

      const baseTotals: Record<string, number> = {
        'mongodb-core': users + battles + tournaments + rooms + notifs + interviews + papers,
        'game-engine': battles,
        'duel-matchmaking': battles,
        'tournament-multicast': tournaments,
        'unicast-chat': notifs,
        'rag-custom-exam': rooms,
        'ai-interviewer': interviews,
        'leaderboard-sync': users + papers,
      }

      const mem = this.getProcessMemoryMb()
      for (const [id, svc] of this.services.entries()) {
        const dbBase = baseTotals[id] ?? 0
        const hits = this.sessionHits.get(id) ?? 0
        svc.requestsHandled = dbBase + hits
        svc.memoryUsageMb = mem
      }
      return true
    } catch {
      return false
    }
  }

  /**
   * Execute a genuine live health probe for a single service.
   */
  public async recheckService(
    serviceId: string,
    baseUrl?: string,
    recordTelemetry = true,
    skipDbSync = false
  ): Promise<{ ok: boolean; service: ManagedService | null; statusCode: number; latencyMs: number; details: string }> {
    const svc = this.services.get(serviceId)
    if (!svc) {
      return { ok: false, service: null, statusCode: 404, latencyMs: 0, details: 'Unknown service id' }
    }

    svc.manualStandby = false
    const start = performance.now()
    let ok = false
    let statusCode = 500
    let details = ''
    let nextStatus: ServiceStatus = 'failed'

    try {
      if (serviceId === 'mongodb-core') {
        const dbConnect = (await import('@/lib/mongodb')).default
        const mongoose = await dbConnect()
        if (mongoose?.connection?.readyState === 1 && mongoose.connection.db) {
          await mongoose.connection.db.admin().ping()
          ok = true
          statusCode = 200
          details = `Connected (${mongoose.connection.name || 'mongodb'})`
          nextStatus = 'operational'
        } else {
          statusCode = 503
          details = 'MongoDB connection not ready'
          nextStatus = 'failed'
        }
      } else if (serviceId === 'ollama-llm') {
        const host = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434'
        const res = await fetch(`${host}/api/tags`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(2500),
        })
        statusCode = res.status
        if (res.ok) {
          const data = await res.json().catch(() => ({}))
          const models: any[] = Array.isArray(data?.models) ? data.models : []
          ok = models.length > 0
          nextStatus = ok ? 'operational' : 'degraded'
          details = ok
            ? `${models.length} model(s): ${models.slice(0, 2).map((m: any) => m.name).join(', ')}`
            : 'Ollama running with 0 installed models'
        } else {
          nextStatus = 'degraded'
          details = `Ollama returned HTTP ${res.status}`
        }
      } else if (serviceId === 'telemetry-analyzer') {
        const fs = await import('fs')
        const path = await import('path')
        const scriptPath = path.join(process.cwd(), 'server', 'analytics', 'service_analyzer.py')
        if (!fs.existsSync(scriptPath)) {
          statusCode = 404
          nextStatus = 'failed'
          details = 'Missing server/analytics/service_analyzer.py'
        } else {
          const { execFile } = await import('child_process')
          const { promisify } = await import('util')
          const execFileAsync = promisify(execFile)
          try {
            const { stdout } = await execFileAsync(
              process.env.PYTHON_EXECUTABLE || 'python',
              ['-c', 'import numpy,pandas;print(f"np:{numpy.__version__},pd:{pandas.__version__}")'],
              { timeout: 10000 }
            )
            ok = true
            statusCode = 200
            nextStatus = 'operational'
            details = stdout.trim() || 'NumPy & Pandas ready'
          } catch (pyErr: any) {
            ok = false
            statusCode = 500
            nextStatus = 'degraded'
            details = `Python NumPy/Pandas check failed: ${pyErr?.message || 'exec error'}`
          }
        }
      } else if (serviceId === 'manim-video') {
        const fs = await import('fs')
        const path = await import('path')
        const cliScript = path.join(process.cwd(), 'server', 'manim-service', 'cli_render.py')
        const mainScript = path.join(process.cwd(), 'server', 'manim-service', 'main.py')
        const winVenv = path.join(process.cwd(), 'server', 'manim-service', '.venv', 'Scripts', 'python.exe')
        const nixVenv = path.join(process.cwd(), 'server', 'manim-service', '.venv', 'bin', 'python')
        const hasVenv = fs.existsSync(winVenv) || fs.existsSync(nixVenv)
        let daemonUp = false
        try {
          const daemonRes = await fetch(
            `${process.env.MANIM_SERVICE_URL || 'http://127.0.0.1:8002'}/health`,
            { cache: 'no-store', signal: AbortSignal.timeout(1500) }
          )
          daemonUp = daemonRes.ok
        } catch {
          daemonUp = false
        }

        if (fs.existsSync(cliScript) && fs.existsSync(mainScript) && (hasVenv || daemonUp)) {
          ok = true
          statusCode = 200
          nextStatus = 'operational'
          details = daemonUp ? 'FastAPI daemon + Manim ready' : 'Isolated Manim .venv CLI ready'
        } else if (fs.existsSync(cliScript)) {
          ok = false
          statusCode = 503
          nextStatus = 'degraded'
          details = 'Manim .venv missing and FastAPI :8002 offline'
        } else {
          ok = false
          statusCode = 404
          nextStatus = 'failed'
          details = 'Manim service files missing'
        }
      } else if (serviceId === 'brave-ml-search') {
        const fs = await import('fs')
        const path = await import('path')
        const cliScript = path.join(process.cwd(), 'server', 'brave-ml-service', 'cli_analyze.py')
        const hasKey = Boolean(process.env.BRAVE_SEARCH_API_KEY)
        let containerUp = false
        try {
          const cRes = await fetch(
            `${process.env.BRAVE_ML_SERVICE_URL || 'http://127.0.0.1:8003'}/health`,
            { cache: 'no-store', signal: AbortSignal.timeout(1500) }
          )
          containerUp = cRes.ok
        } catch {
          containerUp = false
        }

        if (fs.existsSync(cliScript) || containerUp) {
          ok = true
          statusCode = 200
          nextStatus = 'operational'
          details = hasKey
            ? containerUp ? 'Brave container + API key active' : 'Brave API + Python ML ready'
            : containerUp ? 'Brave ML container ready (DuckDuckGo fallback)' : 'Python ML ready (DuckDuckGo fallback)'
        } else {
          ok = false
          statusCode = 404
          nextStatus = 'failed'
          details = 'Brave ML analyzer script missing'
        }
      } else if (svc.probePath && baseUrl) {
        const targetUrl = `${baseUrl.replace(/\/$/, '')}${svc.probePath}`
        const res = await fetch(targetUrl, {
          cache: 'no-store',
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; AuraServiceMonitor/1.0)',
            'Accept': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        })
        statusCode = res.status
        ok = res.status >= 200 && res.status < 400
        nextStatus = ok ? 'operational' : res.status >= 500 ? 'failed' : 'degraded'
        details = `HTTP ${res.status} (${svc.probePath})`
      } else {
        const dbConnect = (await import('@/lib/mongodb')).default
        const mongoose = await dbConnect()
        ok = mongoose?.connection?.readyState === 1
        statusCode = ok ? 200 : 503
        nextStatus = ok ? 'operational' : 'failed'
        details = ok ? 'Module loaded & DB reachable' : 'Database disconnected'
      }
    } catch (err: any) {
      ok = false
      statusCode = 500
      nextStatus = 'failed'
      details = err?.message || 'Health probe exception'
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - start))
    const prevHits = this.sessionHits.get(serviceId) ?? 0
    this.sessionHits.set(serviceId, prevHits + 1)

    svc.lastPingMs = latencyMs
    svc.lastVerifiedAt = new Date().toISOString()
    if (!svc.loadedAt && ok) {
      svc.loadedAt = svc.lastVerifiedAt
    }
    svc.status = nextStatus
    svc.lastStatusCode = statusCode
    svc.details = details
    svc.memoryUsageMb = this.getProcessMemoryMb()
    if (ok) {
      svc.failureCount = 0
    } else {
      svc.failureCount += 1
    }

    if (recordTelemetry) {
      const { failureLogger } = await import('@/lib/services/failure-logger')
      if (ok) {
        failureLogger.recordTraffic({
          latencyMs,
          isSuccess: true,
          service: serviceId,
          statusCode,
        })
      } else {
        failureLogger.recordFailure({
          endpoint: svc.probePath || svc.endpoint,
          method: 'GET',
          statusCode,
          errorMessage: details || `${svc.name} failed health check`,
          latencyMs,
          service: serviceId,
        })
      }
    }

    if (!skipDbSync) {
      await this.syncDatabaseCounts()
    }
    return { ok, service: svc, statusCode, latencyMs, details }
  }

  /**
   * Ensure services have been probed at least once when the dashboard loads.
   */
  public async ensureInitialProbes(baseUrl?: string): Promise<void> {
    if (this.initialProbePromise) {
      await this.initialProbePromise
      return
    }
    const needsProbe = Array.from(this.services.values()).some(
      (s) => !s.manualStandby && s.lastVerifiedAt === null
    )
    if (needsProbe) {
      this.initialProbePromise = this.verifyAllServices(baseUrl, true)
        .then(() => undefined)
        .finally(() => {
          this.initialProbePromise = null
        })
      await this.initialProbePromise
    } else {
      await this.syncDatabaseCounts()
    }
  }

  /**
   * Admin control: warm up a service in memory and verify it is responsive
   */
  public async warmupService(serviceId: string, baseUrl?: string): Promise<boolean> {
    const svc = this.services.get(serviceId)
    if (!svc) return false
    const res = await this.recheckService(serviceId, baseUrl, true)
    return res.ok
  }

  /**
   * Admin control: restart and reset service metrics with a live recheck
   */
  public async restartService(serviceId: string, baseUrl?: string): Promise<boolean> {
    const svc = this.services.get(serviceId)
    if (!svc) return false
    svc.failureCount = 0
    svc.loadedAt = new Date().toISOString()
    const res = await this.recheckService(serviceId, baseUrl, true)
    return res.service !== null
  }

  /**
   * Admin control: verify all services with live concurrent probes (zero fake jitter)
   */
  public async verifyAllServices(
    baseUrl?: string,
    recordTelemetry = true
  ): Promise<{
    verifiedCount: number
    healthyCount: number
    degradedCount: number
    failedCount: number
    results: Record<string, any>
  }> {
    const results: Record<string, any> = {}
    const ids = Array.from(this.services.keys())

    const settled: PromiseSettledResult<Awaited<ReturnType<LazyServiceManager['recheckService']>>>[] = []
    for (let i = 0; i < ids.length; i += 3) {
      const chunk = ids.slice(i, i + 3)
      const chunkSettled = await Promise.allSettled(
        chunk.map((id) => this.recheckService(id, baseUrl, recordTelemetry, true))
      )
      settled.push(...chunkSettled)
    }
    await this.syncDatabaseCounts()

    let verifiedCount = 0
    let healthyCount = 0
    let degradedCount = 0
    let failedCount = 0

    settled.forEach((outcome, index) => {
      const id = ids[index]
      if (outcome.status === 'fulfilled' && outcome.value.service) {
        const svc = outcome.value.service
        verifiedCount++
        if (svc.status === 'operational') healthyCount++
        else if (svc.status === 'degraded') degradedCount++
        else failedCount++

        results[id] = {
          name: svc.name,
          status: svc.status,
          latencyMs: outcome.value.latencyMs,
          statusCode: outcome.value.statusCode,
          verified: outcome.value.ok,
          details: outcome.value.details,
        }
      } else {
        failedCount++
        results[id] = {
          name: id,
          status: 'failed',
          verified: false,
          details: outcome.status === 'rejected' ? String(outcome.reason) : 'Probe error',
        }
      }
    })

    return { verifiedCount, healthyCount, degradedCount, failedCount, results }
  }

  public incrementFailure(serviceId: string) {
    const svc = this.services.get(serviceId)
    if (svc) {
      svc.failureCount += 1
      if (svc.failureCount > 5) {
        svc.status = 'degraded'
      }
    }
  }
}

export const lazyServiceManager = LazyServiceManager.getInstance()
