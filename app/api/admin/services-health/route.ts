import { NextRequest, NextResponse } from 'next/server'
import { lazyServiceManager } from '@/lib/services/lazy-service-manager'
import { failureLogger } from '@/lib/services/failure-logger'
import { runNumPyPandasAnalysis } from '@/lib/services/service-analyzer-bridge'
import { verifyAdminRequest, secureJson } from '@/lib/security'

export async function GET(request: NextRequest) {
  const auth = verifyAdminRequest(request)
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason || 'Unauthorized: Service health monitor is restricted to administrators.' },
      { status: 401 }
    )
  }

  try {
    const url = new URL(request.url)
    const reqOrigin = url.origin
    const knownHash = url.searchParams.get('hash')
    const forceRecheck = url.searchParams.get('recheck') === '1'

    if (forceRecheck) {
      await lazyServiceManager.verifyAllServices(reqOrigin, true)
    } else {
      await lazyServiceManager.ensureInitialProbes(reqOrigin)
    }

    const services = lazyServiceManager.getAllServices()
    const failures = failureLogger.getFailures(40)
    const statusCodes = failureLogger.getStatusCodeDistribution()
    const analytics = await runNumPyPandasAnalysis()
    const geoDistribution = await failureLogger.getRealPlatformGeoDistribution(analytics?.latency?.mean || 0)

    const hash = [
      services.map((s) => `${s.id}:${s.status}:${s.lastPingMs}:${s.requestsHandled}:${s.failureCount}`).join('|'),
      failures.length,
      statusCodes.totalRequests,
      geoDistribution.reduce((acc, g) => acc + g.users, 0),
    ].join('#')

    if (knownHash && knownHash === hash) {
      return NextResponse.json({ success: true, unchanged: true, hash })
    }

    return NextResponse.json({
      success: true,
      hash,
      timestamp: new Date().toISOString(),
      services,
      failures,
      statusCodes,
      geoDistribution,
      analytics,
      summary: {
        totalServices: services.length,
        operationalCount: services.filter(s => s.status === 'operational').length,
        standbyLazyCount: services.filter(s => s.status === 'standby').length,
        degradedCount: services.filter(s => s.status === 'degraded' || s.status === 'failed').length,
        systemHealth: analytics.healthScore,
        uptime: analytics.uptimePct
      }
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to fetch services health telemetry' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  const auth = verifyAdminRequest(request)
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason || 'Unauthorized: Service controls can only be operated by administrators.' },
      { status: 401 }
    )
  }

  try {
    let body: any = {}
    try {
      const text = await request.text()
      if (text) {
        // Strip any wrapping single quotes if command-line tool sent them
        const cleaned = text.trim().replace(/^'|'$/g, '')
        body = JSON.parse(cleaned)
      }
    } catch (_) {
      body = {}
    }
    const action = body.action || 'verify-all'
    const serviceId = body.serviceId
    const reqOrigin = new URL(request.url).origin

    switch (action) {
      case 'recheck': {
        if (serviceId) {
          const probe = await lazyServiceManager.recheckService(serviceId, reqOrigin, true)
          const analytics = await runNumPyPandasAnalysis()
          const failures = failureLogger.getFailures(40)
          const statusCodes = failureLogger.getStatusCodeDistribution()
          return NextResponse.json({
            success: Boolean(probe.service),
            probe,
            message: probe.service
              ? `${probe.service.name}: ${probe.service.status.toUpperCase()} (${probe.latencyMs}ms) — ${probe.details}`
              : probe.details,
            services: lazyServiceManager.getAllServices(),
            failures,
            statusCodes,
            analytics,
          }, { status: probe.service ? 200 : 404 })
        }
        // Fallback to checking all services when no serviceId specified
        const verifyResult = await lazyServiceManager.verifyAllServices(reqOrigin, true)
        const analytics = await runNumPyPandasAnalysis()
        const failures = failureLogger.getFailures(40)
        const statusCodes = failureLogger.getStatusCodeDistribution()
        const geoDistribution = await failureLogger.getRealPlatformGeoDistribution(analytics?.latency?.mean || 0)
        return NextResponse.json({
          success: true,
          message: `Rechecked ${verifyResult.verifiedCount} services: ${verifyResult.healthyCount} operational, ${verifyResult.degradedCount} degraded, ${verifyResult.failedCount} failed.`,
          services: lazyServiceManager.getAllServices(),
          verifyResult,
          failures,
          statusCodes,
          geoDistribution,
          analytics,
        })
      }

      case 'verify-all': {
        const verifyResult = await lazyServiceManager.verifyAllServices(reqOrigin, true)
        const analytics = await runNumPyPandasAnalysis()
        const failures = failureLogger.getFailures(40)
        const statusCodes = failureLogger.getStatusCodeDistribution()
        const geoDistribution = await failureLogger.getRealPlatformGeoDistribution(analytics?.latency?.mean || 0)
        return NextResponse.json({
          success: true,
          message: `Checked ${verifyResult.verifiedCount} platform services: ${verifyResult.healthyCount} operational${verifyResult.degradedCount ? `, ${verifyResult.degradedCount} degraded` : ''}${verifyResult.failedCount ? `, ${verifyResult.failedCount} failed` : ''}.`,
          services: lazyServiceManager.getAllServices(),
          verifyResult,
          failures,
          statusCodes,
          geoDistribution,
          analytics
        })
      }

      case 'warmup': {
        if (!serviceId) {
          await lazyServiceManager.verifyAllServices(reqOrigin, true)
          const analytics = await runNumPyPandasAnalysis()
          return NextResponse.json({
            success: true,
            message: 'All services warmed up and verified live.',
            services: lazyServiceManager.getAllServices(),
            analytics,
          })
        }
        const ok = await lazyServiceManager.warmupService(serviceId, reqOrigin)
        const analytics = await runNumPyPandasAnalysis()
        return NextResponse.json({
          success: Boolean(lazyServiceManager.getService(serviceId)),
          message: ok ? `Service '${serviceId}' warmed up and verified operational.` : `Service '${serviceId}' probe returned degraded/failed.`,
          services: lazyServiceManager.getAllServices(),
          analytics,
        })
      }

      case 'lazy-standby': {
        if (!serviceId) {
          return NextResponse.json({ success: false, error: 'serviceId is required for lazy-standby' }, { status: 400 })
        }
        const ok = lazyServiceManager.setLazyStandby(serviceId)
        return NextResponse.json({
          success: ok,
          message: ok ? `Service '${serviceId}' placed into lazy standby.` : `Service '${serviceId}' not found.`,
          services: lazyServiceManager.getAllServices()
        })
      }

      case 'restart': {
        if (!serviceId) {
          return NextResponse.json({ success: false, error: 'serviceId is required for restart' }, { status: 400 })
        }
        const ok = await lazyServiceManager.restartService(serviceId, reqOrigin)
        const analytics = await runNumPyPandasAnalysis()
        const failures = failureLogger.getFailures(40)
        const statusCodes = failureLogger.getStatusCodeDistribution()
        return NextResponse.json({
          success: ok,
          message: ok ? `Service '${serviceId}' reset and re-verified.` : `Service '${serviceId}' not found.`,
          services: lazyServiceManager.getAllServices(),
          failures,
          statusCodes,
          analytics,
        })
      }

      case 'clear-failures': {
        failureLogger.clearFailures()
        return NextResponse.json({
          success: true,
          message: 'Failure request log queue cleared.',
          failures: []
        })
      }

      case 'record-failure': {
        // Log a failed request directly from another API route or game engine component
        const rec = failureLogger.recordFailure({
          endpoint: body.endpoint || '/api/unknown',
          method: body.method || 'POST',
          statusCode: body.statusCode || 500,
          errorMessage: body.errorMessage || 'Internal service error',
          latencyMs: body.latencyMs || 60,
          service: body.service || 'game-engine',
          clientIp: body.clientIp,
          userAgent: body.userAgent
        })
        if (body.service) {
          lazyServiceManager.incrementFailure(body.service)
        }
        return NextResponse.json({ success: true, failure: rec })
      }

      case 'run-pandas-analysis': {
        const analytics = await runNumPyPandasAnalysis()
        return NextResponse.json({
          success: true,
          message: 'NumPy and Pandas statistical telemetry recalculation completed.',
          analytics
        })
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unrecognized action: ${action}` },
          { status: 400 }
        )
    }
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Error processing service management action' },
      { status: 500 }
    )
  }
}
