/**
 * Shared Multi-User Interfaces for Brave Search API + Python ML Pattern Discovery,
 * strictly isolated per user and cached cleanly in user browser storage.
 */

export type BraveFreshnessFilter = "" | "pd" | "pw" | "pm" | "py";

export interface BraveSearchResultItem {
  title: string;
  url: string;
  description: string;
  age?: string;
  domain: string;
  relevanceScore: number;
  clusterId: number;
  matchedPatterns: string[];
}

export interface MlPatternCluster {
  clusterId: number;
  label: string;
  topTerms: string[];
  docCount: number;
  patternStrength: number;
  summary: string;
}

export interface MlKeywordSignal {
  term: string;
  tfidfScore: number;
  frequency: number;
  documentShare: number;
}

export interface BraveMlSearchRequest {
  query: string;
  userId: string;
  count?: number;
  freshness?: BraveFreshnessFilter;
  focusPattern?: string;
  forceRefresh?: boolean;
}

export interface BraveMlSearchResponse {
  success: boolean;
  query: string;
  normalizedQuery: string;
  source: "brave-api" | "fallback-public-index" | string;
  fromBrowserCache?: boolean;
  cachedAt?: string;
  totalResults: number;
  results: BraveSearchResultItem[];
  clusters: MlPatternCluster[];
  topKeywords: MlKeywordSignal[];
  insightsSummary: string;
  mlEngine: string;
  error?: string;
}

export interface UserScopedSearchCacheEntry {
  cacheKey: string;
  userId: string;
  query: string;
  cachedAt: number;
  expiresAt: number;
  payload: BraveMlSearchResponse;
}

export interface BraveMlServiceHealth {
  available: boolean;
  braveApiKeyConfigured: boolean;
  mode: "container-microservice" | "local-python-ml" | "cloud-fallback";
  mlEngine: string;
}
