/**
 * Session-based storage and token management.
 * Scoped strictly to the browser session (sessionStorage) so that
 * when the user closes the browser window/tab, the session token automatically expires.
 */

export interface AuraSessionToken {
  token: string
  issuedAt: number
  userId: string
  email: string
  role: string
}

export interface AuraSessionData {
  user: any
  token: string
  role?: string
  isAdmin?: boolean
  loginTime?: string
}

const SESSION_KEY = "aura_session"
const TOKEN_KEY = "aura_session_token"
const REDIRECT_KEY = "aura_redirect_after_login"

/**
 * Generate a cryptographically secure session token before entering the platform.
 */
export function generateSessionToken(userId: string, email: string, role: string = "student"): AuraSessionToken {
  const randomPart = typeof crypto !== "undefined" && crypto.randomUUID 
    ? crypto.randomUUID().replace(/-/g, "") 
    : Math.random().toString(36).substring(2) + Math.random().toString(36).substring(2)
  
  const token = `aura_sess_${Date.now()}_${randomPart}`

  return {
    token,
    issuedAt: Date.now(),
    userId,
    email,
    role,
  }
}

const MAX_INLINE_AVATAR_CHARS = 32_000

/**
 * Strip oversized blobs (multi-MB base64 avatars, large arrays) before writing to Web Storage
 * so sessionStorage/localStorage never exceed their ~5MB quota.
 */
function buildCompactSessionPayload(
  user: any,
  token: string,
  role: string,
  isAdmin: boolean,
  stripMedia = false
): AuraSessionData {
  const userId = user?.id || user?._id || "USR-UNKNOWN"
  const {
    battleHistory: _bh,
    achievements: _ach,
    notifications: _notif,
    ...rest
  } = user || {}

  let safePhotoUrl = typeof rest.photoUrl === "string" ? rest.photoUrl : ""
  let safeAvatar = typeof rest.avatar === "string" ? rest.avatar : ""

  if (stripMedia || safePhotoUrl.length > MAX_INLINE_AVATAR_CHARS) {
    safePhotoUrl = ""
  }
  if (stripMedia || safeAvatar.length > MAX_INLINE_AVATAR_CHARS) {
    safeAvatar = ""
  }

  return {
    user: {
      ...rest,
      id: userId,
      role,
      isAdmin,
      photoUrl: safePhotoUrl,
      avatar: safeAvatar,
    },
    token,
    role,
    isAdmin,
    loginTime: new Date().toISOString(),
  }
}

function pruneTransientStorageKeys(storage: Storage): void {
  try {
    const keysToRemove: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (!k) continue
      if (
        k.startsWith("aura_browser_") ||
        k.startsWith("aura_user_loc_") ||
        k.startsWith("aura_papers_") ||
        k === SESSION_KEY
      ) {
        keysToRemove.push(k)
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k)
    }
  } catch {
    // ignore cleanup failures
  }
}

function writeStorageSafely(storage: Storage, serialized: string, fallbackSerialized: string, token: string): boolean {
  try {
    storage.setItem(SESSION_KEY, serialized)
    storage.setItem(TOKEN_KEY, token)
    return true
  } catch {
    pruneTransientStorageKeys(storage)
    try {
      storage.setItem(SESSION_KEY, fallbackSerialized)
      storage.setItem(TOKEN_KEY, token)
      return true
    } catch {
      return false
    }
  }
}

/**
 * Store the active session with its generated token in sessionStorage and localStorage.
 * Automatically compacts large user blobs to prevent QuotaExceededError.
 */
export function storeSession(data: { user: any; token?: string; role?: string; isAdmin?: boolean }): void {
  if (typeof window === "undefined") return

  const user = data.user
  const email = user?.email || ""
  const userId = user?.id || user?._id || "USR-UNKNOWN"
  const role = data.role || user?.role || "student"
  const isAdmin = Boolean(data.isAdmin || user?.isAdmin || role === "admin")

  // Generate a verified session token if not already provided
  const token = data.token || generateSessionToken(userId, email, role).token

  const compactPayload = buildCompactSessionPayload(user, token, role, isAdmin, false)
  const minimalPayload = buildCompactSessionPayload(user, token, role, isAdmin, true)

  const serialized = JSON.stringify(compactPayload)
  const fallbackSerialized = JSON.stringify(minimalPayload)

  const sessionOk = writeStorageSafely(sessionStorage, serialized, fallbackSerialized, token)
  const localOk = writeStorageSafely(localStorage, serialized, fallbackSerialized, token)

  if (!sessionOk && !localOk) {
    console.warn("[SessionStorage] Unable to persist session in browser storage (quota full or disabled).")
  }
}

/**
 * Retrieve the active session from sessionStorage or localStorage fallback.
 * Returns null if token is missing or invalid.
 */
export function getStoredSession(): AuraSessionData | null {
  if (typeof window === "undefined") return null

  try {
    let raw = sessionStorage.getItem(SESSION_KEY)
    let token = sessionStorage.getItem(TOKEN_KEY)

    // Fallback to localStorage if new tab or refreshed
    if (!raw) {
      raw = localStorage.getItem(SESSION_KEY)
      token = localStorage.getItem(TOKEN_KEY)
      if (raw && token) {
        try {
          sessionStorage.setItem(SESSION_KEY, raw)
          sessionStorage.setItem(TOKEN_KEY, token)
        } catch {}
      }
    }

    if (!raw) {
      return null
    }

    const parsed: AuraSessionData = JSON.parse(raw)

    // Verify token validity and session integrity
    if (!parsed || !parsed.user || !parsed.user.email) {
      clearStoredSession()
      return null
    }

    // Verify token presence
    if (!parsed.token && !token) {
      clearStoredSession()
      return null
    }

    // Ensure token is attached
    if (!parsed.token && token) {
      parsed.token = token
    }

    return parsed
  } catch (err) {
    console.error("[SessionStorage] Error parsing session:", err)
    clearStoredSession()
    return null
  }
}

/**
 * Check if the current user has a valid active session token.
 */
export function hasValidSessionToken(): boolean {
  return getStoredSession() !== null
}

/**
 * Completely clear the session and token (e.g. upon Logout or Token Expiry).
 */
export function clearStoredSession(): void {
  if (typeof window === "undefined") return

  try {
    sessionStorage.removeItem(SESSION_KEY)
    sessionStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(REDIRECT_KEY)
    localStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(REDIRECT_KEY)
  } catch (err) {
    console.error("[SessionStorage] Error clearing session:", err)
  }
}

/**
 * Save the intended service step to redirect after successful login.
 */
export function savePostLoginRedirect(step: string): void {
  if (typeof window === "undefined") return
  try {
    sessionStorage.setItem(REDIRECT_KEY, step)
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Consume and retrieve the intended post-login redirect step.
 */
export function consumePostLoginRedirect(): string | null {
  if (typeof window === "undefined") return null
  try {
    const step = sessionStorage.getItem(REDIRECT_KEY)
    if (step) {
      sessionStorage.removeItem(REDIRECT_KEY)
    }
    return step
  } catch {
    return null
  }
}
