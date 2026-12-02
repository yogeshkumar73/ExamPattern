/**
 * Failure Logger & High-Traffic Telemetry Buffer
 * Collects failed requests (4xx/5xx/exceptions), latency streams, and traffic rates
 * for real-time NumPy & Pandas statistical health monitoring in the Admin section.
 */

export interface FailureRecord {
  id: string
  timestamp: string
  endpoint: string
  method: string
  statusCode: number
  errorMessage: string
  latencyMs: number
  clientIp?: string
  userAgent?: string
  service: string
}

export interface TrafficSample {
  timestamp: number
  latencyMs: number
  isSuccess: boolean
  service: string
  statusCode: number
}

class FailureLoggerService {
  private static instance: FailureLoggerService
  private failures: FailureRecord[] = []
  private trafficSamples: TrafficSample[] = []
  private maxFailures = 300
  private maxSamples = 2000

  private constructor() {
    // Telemetry buffer starts empty and populates only from real runtime requests & probes
  }

  public static getInstance(): FailureLoggerService {
    if (!FailureLoggerService.instance) {
      FailureLoggerService.instance = new FailureLoggerService()
    }
    return FailureLoggerService.instance
  }

  public recordFailure(record: Omit<FailureRecord, 'id' | 'timestamp'>): FailureRecord {
    const failure: FailureRecord = {
      ...record,
      id: `fail-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      timestamp: new Date().toISOString()
    }

    this.failures.unshift(failure)
    if (this.failures.length > this.maxFailures) {
      this.failures = this.failures.slice(0, this.maxFailures)
    }

    this.recordTraffic({
      latencyMs: record.latencyMs || 50,
      isSuccess: false,
      service: record.service,
      statusCode: record.statusCode
    })

    return failure
  }

  public recordTraffic(sample: Omit<TrafficSample, 'timestamp'>) {
    this.trafficSamples.push({
      ...sample,
      timestamp: Date.now()
    })

    if (this.trafficSamples.length > this.maxSamples) {
      this.trafficSamples = this.trafficSamples.slice(this.trafficSamples.length - this.maxSamples)
    }
  }

  public getFailures(limit = 50): FailureRecord[] {
    return this.failures.slice(0, limit)
  }

  public getTrafficSamples(limit = 1000): TrafficSample[] {
    return this.trafficSamples.slice(-limit)
  }

  public clearFailures(): void {
    this.failures = []
  }

  public getStatusCodeDistribution(): {
    totals: Record<number, number>
    breakdown: Array<{ code: number; label: string; count: number; percentage: number; color: string }>
    totalRequests: number
  } {
    const counts: Record<number, number> = {
      200: 0,
      201: 0,
      400: 0,
      401: 0,
      403: 0,
      404: 0,
      429: 0,
      500: 0,
    }

    const totalRequests = this.trafficSamples.length
    const denom = Math.max(1, totalRequests)
    for (const sample of this.trafficSamples) {
      const code = sample.statusCode || (sample.isSuccess ? 200 : 500)
      counts[code] = (counts[code] || 0) + 1
    }

    const meta: Record<number, { label: string; color: string }> = {
      200: { label: 'OK (Success)', color: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30' },
      201: { label: 'Created', color: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30' },
      400: { label: 'Bad Request', color: 'text-amber-400 bg-amber-500/10 border-amber-500/30' },
      401: { label: 'Unauthorized', color: 'text-orange-400 bg-orange-500/10 border-orange-500/30' },
      403: { label: 'Forbidden', color: 'text-rose-400 bg-rose-500/10 border-rose-500/30' },
      404: { label: 'Not Found', color: 'text-purple-400 bg-purple-500/10 border-purple-500/30' },
      429: { label: 'Rate Limited', color: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/30' },
      500: { label: 'Server Error', color: 'text-red-500 bg-red-500/20 border-red-500/40' },
    }

    const breakdown = Object.entries(counts)
      .map(([codeStr, count]) => {
        const code = Number(codeStr)
        const info = meta[code] || { label: 'Other', color: 'text-gray-400 bg-gray-500/10 border-gray-500/30' }
        return {
          code,
          label: info.label,
          count,
          percentage: totalRequests > 0 ? Math.round((count / denom) * 1000) / 10 : 0,
          color: info.color
        }
      })
      .filter(item => item.count > 0 || [200, 400, 401, 500].includes(item.code))
      .sort((a, b) => b.count - a.count)

    return { totals: counts, breakdown, totalRequests }
  }

  public async getRealPlatformGeoDistribution(avgLatencyMs = 0): Promise<Array<{
    country: string
    countryCode: string
    flag: string
    city: string
    users: number
    sharePct: number
    latencyMs: number
    lat: number
    lng: number
    status: 'optimal' | 'good' | 'fair'
  }>> {
    try {
      const dbConnect = (await import('@/lib/mongodb')).default
      const mongoose = await dbConnect()
      if (!mongoose || mongoose.connection?.readyState !== 1) {
        return []
      }

      const User = (await import('@/models/User')).default
      const grouped = await User.aggregate([
        {
          $project: {
            country: { $ifNull: ['$country', 'Local / Unverified'] },
            countryCode: { $ifNull: ['$countryCode', 'UN'] },
            city: { $ifNull: ['$city', 'Unknown City'] },
            isOnline: { $ifNull: ['$isOnline', false] },
          },
        },
        {
          $group: {
            _id: {
              countryCode: '$countryCode',
              country: '$country',
            },
            users: { $sum: 1 },
            onlineUsers: { $sum: { $cond: ['$isOnline', 1, 0] } },
            cities: { $addToSet: '$city' },
          },
        },
        { $sort: { users: -1 } },
        { $limit: 12 },
      ]).option({ maxTimeMS: 5000 })

      const totalUsers = grouped.reduce((sum: number, g: any) => sum + (g.users || 0), 0) || 1
      const toFlag = (code: string) => {
        const clean = (code || '').trim().toUpperCase()
        if (!/^[A-Z]{2}$/.test(clean) || clean === 'UN') return '🌐'
        return String.fromCodePoint(...clean.split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
      }

      const roundedLat = Math.max(0, Math.round(avgLatencyMs || 0))
      return grouped.map((g: any) => {
        const code = String(g._id?.countryCode || 'UN').toUpperCase()
        const country = String(g._id?.country || 'Unknown')
        const cities = (Array.isArray(g.cities) ? g.cities : []).filter((c: string) => c && c !== 'Unknown City')
        return {
          country,
          countryCode: code,
          flag: toFlag(code),
          city: cities.slice(0, 2).join(' / ') || 'Active Node',
          users: Number(g.users || 0),
          sharePct: Math.round(((g.users || 0) / totalUsers) * 1000) / 10,
          latencyMs: roundedLat,
          lat: 0,
          lng: 0,
          status: roundedLat <= 40 ? 'optimal' : roundedLat <= 120 ? 'good' : 'fair',
        }
      })
    } catch {
      return []
    }
  }

  public getPlatformGeoDistribution(): Array<{
    country: string
    countryCode: string
    flag: string
    city: string
    users: number
    sharePct: number
    latencyMs: number
    lat: number
    lng: number
    status: 'optimal' | 'good' | 'fair'
  }> {
    return []
  }
}

export const failureLogger = FailureLoggerService.getInstance()
