"use client";

import type {
  BraveFreshnessFilter,
  BraveMlSearchResponse,
  UserScopedSearchCacheEntry,
} from "@/lib/types/brave-ml";

const CACHE_PREFIX = "aura_brave_ml_cache_v1:";
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_CACHED_QUERIES_PER_USER = 15;

function sanitizeUserKey(userId?: string | null): string {
  const raw = String(userId || "").trim().toLowerCase();
  if (!raw) return "";
  return raw.replace(/[^a-z0-9@._-]/g, "_").slice(0, 80);
}

export function buildBraveSearchCacheKey(
  query: string,
  freshness: BraveFreshnessFilter = "",
  focusPattern = ""
): string {
  const normQ = query.trim().toLowerCase().replace(/\s+/g, " ");
  const normF = focusPattern.trim().toLowerCase().replace(/\s+/g, " ");
  return `${normQ}|${freshness}|${normF}`;
}

function readUserCacheBucket(userKey: string): UserScopedSearchCacheEntry[] {
  if (typeof window === "undefined" || !userKey) return [];
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${userKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    // Enforce strict multi-user isolation & purge expired entries
    return parsed.filter(
      (entry: UserScopedSearchCacheEntry) =>
        entry &&
        entry.userId === userKey &&
        Number(entry.expiresAt) > now &&
        entry.payload?.success
    );
  } catch {
    return [];
  }
}

function writeUserCacheBucket(userKey: string, entries: UserScopedSearchCacheEntry[]): void {
  if (typeof window === "undefined" || !userKey) return;
  const trimmed = entries.slice(0, MAX_CACHED_QUERIES_PER_USER);
  try {
    localStorage.setItem(`${CACHE_PREFIX}${userKey}`, JSON.stringify(trimmed));
  } catch {
    // QuotaExceededError safe fallback: keep only latest 3 queries
    try {
      localStorage.setItem(`${CACHE_PREFIX}${userKey}`, JSON.stringify(trimmed.slice(0, 3)));
    } catch {
      // ignore if browser storage blocked
    }
  }
}

export function getCachedBraveSearchForUser(
  userId: string | undefined | null,
  query: string,
  freshness: BraveFreshnessFilter = "",
  focusPattern = ""
): BraveMlSearchResponse | null {
  const userKey = sanitizeUserKey(userId);
  if (!userKey) return null;

  const targetKey = buildBraveSearchCacheKey(query, freshness, focusPattern);
  const bucket = readUserCacheBucket(userKey);
  const hit = bucket.find((e) => e.cacheKey === targetKey);
  if (!hit) return null;

  return {
    ...hit.payload,
    fromBrowserCache: true,
    cachedAt: new Date(hit.cachedAt).toISOString(),
  };
}

export function saveBraveSearchToUserCache(
  userId: string | undefined | null,
  query: string,
  freshness: BraveFreshnessFilter,
  focusPattern: string,
  payload: BraveMlSearchResponse
): void {
  const userKey = sanitizeUserKey(userId);
  if (!userKey || !payload?.success) return;

  const cacheKey = buildBraveSearchCacheKey(query, freshness, focusPattern);
  const now = Date.now();
  const entry: UserScopedSearchCacheEntry = {
    cacheKey,
    userId: userKey,
    query: payload.query || query,
    cachedAt: now,
    expiresAt: now + CACHE_TTL_MS,
    payload: {
      ...payload,
      fromBrowserCache: false,
      cachedAt: new Date(now).toISOString(),
    },
  };

  const existing = readUserCacheBucket(userKey).filter((e) => e.cacheKey !== cacheKey);
  writeUserCacheBucket(userKey, [entry, ...existing]);
}

export function listRecentUserCachedQueries(userId: string | undefined | null): Array<{
  query: string;
  cachedAt: number;
  totalResults: number;
}> {
  const userKey = sanitizeUserKey(userId);
  if (!userKey) return [];
  return readUserCacheBucket(userKey).map((e) => ({
    query: e.query,
    cachedAt: e.cachedAt,
    totalResults: e.payload?.totalResults || 0,
  }));
}

export function clearUserBraveCache(userId: string | undefined | null): void {
  const userKey = sanitizeUserKey(userId);
  if (typeof window === "undefined" || !userKey) return;
  try {
    localStorage.removeItem(`${CACHE_PREFIX}${userKey}`);
  } catch {
    // ignore storage errors
  }
}
