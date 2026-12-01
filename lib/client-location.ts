"use client";

import type { UserLocationResponse } from "@/lib/types/social";

const BROWSER_GEO_CACHE_KEY = "aura_browser_geo_v2";
const USER_LOC_SYNC_PREFIX = "aura_user_loc_sync_v2:";
const IP_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const LOC_SYNC_TTL_MS = 10 * 60 * 1000; // 10 minutes per user session

let inFlightGeoPromise: Promise<BrowserGeoSnapshot | null> | null = null;
const inFlightSyncMap = new Map<string, Promise<UserLocationResponse | null>>();

export interface BrowserGeoSnapshot {
  ip: string;
  city?: string;
  region?: string;
  country?: string;
  countryCode?: string;
}

function isValidPublicIpClient(ip?: string | null): boolean {
  if (!ip) return false;
  const clean = ip.trim().toLowerCase().replace(/^::ffff:/, "");
  if (!clean || clean.length < 7 || clean.length > 45) return false;
  if (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "localhost" ||
    clean === "0.0.0.0" ||
    clean.startsWith("10.") ||
    clean.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean) ||
    clean.startsWith("fe80:") ||
    clean.startsWith("fc00:") ||
    clean.startsWith("fd00:")
  ) {
    return false;
  }
  const isV4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(clean);
  const isV6 = clean.includes(":");
  return isV4 || isV6;
}

function getCountryFlagClient(countryCode?: string): string {
  if (!countryCode || countryCode.length !== 2) return "🌍";
  try {
    const codePoints = countryCode
      .toUpperCase()
      .split("")
      .map((char) => 127397 + char.charCodeAt(0));
    return String.fromCodePoint(...codePoints);
  } catch {
    return "🌍";
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCloudflareTraceIp(timeoutMs = 3500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://www.cloudflare.com/cdn-cgi/trace", {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const text = await res.text();
    const match = text.match(/^ip=(.+)$/m);
    const ip = match?.[1]?.trim();
    return ip && isValidPublicIpClient(ip) ? ip.replace(/^::ffff:/i, "") : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch real-time public IP (and geolocation when available) directly from the user's browser network,
 * bypassing cloud server/CDN datacenter IPs (e.g., Netlify AWS Singapore).
 */
export async function getBrowserRealTimeGeo(forceRefresh = false): Promise<BrowserGeoSnapshot | null> {
  if (typeof window === "undefined") return null;

  if (!forceRefresh) {
    try {
      const cachedRaw = sessionStorage.getItem(BROWSER_GEO_CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (
          cached?.snap?.ip &&
          Date.now() - Number(cached.ts || 0) < IP_CACHE_TTL_MS &&
          isValidPublicIpClient(cached.snap.ip)
        ) {
          return cached.snap as BrowserGeoSnapshot;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  if (inFlightGeoPromise && !forceRefresh) return inFlightGeoPromise;

  const promise = (async (): Promise<BrowserGeoSnapshot | null> => {
    const saveCache = (snap: BrowserGeoSnapshot) => {
      try {
        sessionStorage.setItem(BROWSER_GEO_CACHE_KEY, JSON.stringify({ snap, ts: Date.now() }));
      } catch {
        // ignore storage errors
      }
    };

    // 1. Try direct browser IP+geo endpoints (gives both real client IP & city/country in 1 hit)
    const richGeoTries: Array<() => Promise<BrowserGeoSnapshot | null>> = [
      async () => {
        const d = await fetchJsonWithTimeout("https://ipwho.is/", 4000);
        if (d?.success !== false && isValidPublicIpClient(d?.ip)) {
          return {
            ip: d.ip.trim().replace(/^::ffff:/i, ""),
            city: d.city || undefined,
            region: d.region || undefined,
            country: d.country || undefined,
            countryCode: d.country_code ? String(d.country_code).toUpperCase() : undefined,
          };
        }
        return null;
      },
      async () => {
        const d = await fetchJsonWithTimeout("https://freeipapi.com/api/json", 4000);
        const ip = d?.ipAddress || d?.ip;
        if (isValidPublicIpClient(ip)) {
          return {
            ip: String(ip).trim().replace(/^::ffff:/i, ""),
            city: d.cityName || d.city || undefined,
            region: d.regionName || d.region || undefined,
            country: d.countryName || d.country || undefined,
            countryCode: (d.countryCode || d.country_code)
              ? String(d.countryCode || d.country_code).toUpperCase()
              : undefined,
          };
        }
        return null;
      },
      async () => {
        const d = await fetchJsonWithTimeout("https://ipapi.co/json/", 4000);
        if (!d?.error && isValidPublicIpClient(d?.ip)) {
          return {
            ip: String(d.ip).trim().replace(/^::ffff:/i, ""),
            city: d.city || undefined,
            region: d.region || undefined,
            country: d.country_name || d.country || undefined,
            countryCode: d.country_code ? String(d.country_code).toUpperCase() : undefined,
          };
        }
        return null;
      },
    ];

    for (const attempt of richGeoTries) {
      const snap = await attempt();
      if (snap?.ip) {
        saveCache(snap);
        return snap;
      }
    }

    // 2. Fallback to lightweight IP-only endpoints if rich geo APIs are blocked/throttled
    const ipOnlyUrls = [
      "https://api.ipify.org?format=json",
      "https://api64.ipify.org?format=json",
    ];
    for (const url of ipOnlyUrls) {
      const d = await fetchJsonWithTimeout(url, 3500);
      if (typeof d?.ip === "string" && isValidPublicIpClient(d.ip)) {
        const snap: BrowserGeoSnapshot = { ip: d.ip.trim().replace(/^::ffff:/i, "") };
        saveCache(snap);
        return snap;
      }
    }

    const cfIp = await fetchCloudflareTraceIp(3500);
    if (cfIp) {
      const snap: BrowserGeoSnapshot = { ip: cfIp };
      saveCache(snap);
      return snap;
    }

    return null;
  })().finally(() => {
    if (inFlightGeoPromise === promise) {
      inFlightGeoPromise = null;
    }
  });

  inFlightGeoPromise = promise;
  return promise;
}

export async function getBrowserPublicIp(forceRefresh = false): Promise<string | null> {
  const snap = await getBrowserRealTimeGeo(forceRefresh);
  return snap?.ip || null;
}

export interface SyncBrowserLocationParams {
  userId?: string;
  email?: string;
  currentIp?: string;
  currentCity?: string;
  currentCountry?: string;
  force?: boolean;
}

/**
 * Sync the current user's location using the browser's real public IP.
 * Multi-user safe: caches sync state per user key and invalidates stale cloud-server entries.
 */
export async function syncUserLocationFromBrowser(
  params: SyncBrowserLocationParams
): Promise<UserLocationResponse | null> {
  if (typeof window === "undefined") return null;

  const userKey = params.userId || params.email;
  if (!userKey) {
    // Wait until a user identity exists so we never poison cache with an anonymous pass
    const snap = await getBrowserRealTimeGeo(Boolean(params.force));
    if (snap?.city && snap?.country && snap?.countryCode) {
      return {
        success: true,
        ip: snap.ip,
        city: snap.city,
        region: snap.region || "",
        country: snap.country,
        countryCode: snap.countryCode,
        locationFormatted: `${snap.city}, ${snap.countryCode}`,
        isLocationVerified: true,
        flag: getCountryFlagClient(snap.countryCode),
        source: "browser-ip",
      };
    }
    return null;
  }

  const cacheKey = `${USER_LOC_SYNC_PREFIX}${userKey}`;
  const snap = await getBrowserRealTimeGeo(Boolean(params.force));
  const browserIp = snap?.ip || null;

  const storedLooksServerPoisoned =
    params.currentCity?.toLowerCase() === "singapore" ||
    params.currentCountry?.toLowerCase() === "singapore";

  const ipChanged = Boolean(browserIp && params.currentIp !== browserIp);

  if (!params.force && !storedLooksServerPoisoned && !ipChanged) {
    try {
      const cachedRaw = sessionStorage.getItem(cacheKey);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        const cachedLooksPoisoned =
          cached?.data?.city?.toLowerCase() === "singapore" &&
          snap?.city &&
          snap.city.toLowerCase() !== "singapore";
        if (
          !cachedLooksPoisoned &&
          cached?.data &&
          Date.now() - Number(cached.ts || 0) < LOC_SYNC_TTL_MS &&
          (!browserIp || cached.ip === browserIp)
        ) {
          return cached.data as UserLocationResponse;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const dedupeKey = `${userKey}:${browserIp || "hdr"}:${params.force ? "f" : "n"}`;
  const existingPromise = inFlightSyncMap.get(dedupeKey);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      let res: Response;
      if (browserIp && snap?.city && snap?.country && snap?.countryCode) {
        // Persist directly using browser-resolved real-time geo + verified browser IP
        res = await fetch("/api/user/location", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-browser-ip": browserIp,
          },
          body: JSON.stringify({
            userId: params.userId,
            email: params.email,
            browserIp,
            ip: browserIp,
            city: snap.city,
            region: snap.region || "",
            country: snap.country,
            countryCode: snap.countryCode,
          }),
        });
      } else {
        const query = new URLSearchParams();
        if (params.userId) query.set("userId", params.userId);
        if (params.email) query.set("email", params.email);
        if (browserIp) query.set("browserIp", browserIp);

        res = await fetch(`/api/user/location${query.toString() ? `?${query.toString()}` : ""}`, {
          headers: browserIp ? { "x-browser-ip": browserIp } : undefined,
        });
      }

      if (!res.ok) return null;
      const raw = await res.json();
      const locPayload: UserLocationResponse | null = raw?.location
        ? {
            success: true,
            protocol: raw.protocol,
            ip: raw.location.ip || browserIp || "",
            country: raw.location.country,
            countryCode: raw.location.countryCode,
            city: raw.location.city,
            region: raw.location.region,
            locationFormatted: raw.location.locationFormatted,
            isLocationVerified: raw.location.isLocationVerified ?? true,
            flag: raw.location.flag || getCountryFlagClient(raw.location.countryCode),
            source: "browser-ip",
          }
        : raw;

      if (locPayload && locPayload.country) {
        try {
          sessionStorage.setItem(
            cacheKey,
            JSON.stringify({ data: locPayload, ip: browserIp || locPayload.ip || "", ts: Date.now() })
          );
        } catch {
          // ignore storage errors
        }
        return locPayload;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightSyncMap.delete(dedupeKey);
    }
  })();

  inFlightSyncMap.set(dedupeKey, promise);
  return promise;
}
