/**
 * Where the browser keeps a sign-in.
 *
 * The access token lives in this module's memory and nowhere else, so a
 * script that reads storage finds nothing to steal, and closing the tab drops
 * it. What survives a reload is the refresh cookie, which scripts cannot read
 * at all. `localStorage` only remembers that somebody is signed in, and who,
 * so the app knows to ask for a new token when it starts.
 */
const SIGNED_IN_KEY = "neighborly.signed_in"

/** Tokens were kept here before milestone 17. */
const OLD_TOKEN_KEY = "neighborly.access_token"

/** Renew a little early, so a request does not leave with a token that expires on the way. */
const RENEW_BEFORE_MS = 20_000

let token: string | null = null
let renewAt = Number.POSITIVE_INFINITY

export type SessionChange = "ended" | "switched"
const listeners = new Set<(change: SessionChange) => void>()

export function accessToken(): string | null {
  return token
}

export function needsRenewal(): boolean {
  return token === null || Date.now() >= renewAt
}

/** Whether this browser is signed in, even when the token has to be renewed first. */
export function hasSession(): boolean {
  return token !== null || readMark() !== null
}

export function storeSession(accessToken: string, userId: string): void {
  token = accessToken
  // Counted from now with this device's clock, which may differ from the server's.
  const seconds = lifetimeSeconds(accessToken)
  renewAt = seconds === null ? Number.POSITIVE_INFINITY : Date.now() + seconds * 1000 - RENEW_BEFORE_MS
  try {
    window.localStorage.setItem(SIGNED_IN_KEY, userId)
  } catch {
    // Storage is blocked. This tab stays signed in until it is closed.
  }
}

export function clearSession(): void {
  token = null
  renewAt = Number.POSITIVE_INFINITY
  try {
    window.localStorage.removeItem(SIGNED_IN_KEY)
  } catch {
    // Nothing was stored.
  }
}

/**
 * Tells this tab when another one signs out or signs in as somebody else. The
 * cookie is shared by every tab, so this one cannot carry on as it was.
 */
export function onSessionChangedElsewhere(listener: (change: SessionChange) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function readMark(): string | null {
  try {
    return window.localStorage.getItem(SIGNED_IN_KEY)
  } catch {
    return null
  }
}

function lifetimeSeconds(jwt: string): number | null {
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { iat?: number; exp?: number }
    return payload.iat && payload.exp ? payload.exp - payload.iat : null
  } catch {
    return null
  }
}

/** People who were signed in before the change stay signed in through their cookie. */
function retireOldToken(): void {
  try {
    if (window.localStorage.getItem(OLD_TOKEN_KEY) === null) return
    window.localStorage.removeItem(OLD_TOKEN_KEY)
    window.localStorage.setItem(SIGNED_IN_KEY, "1")
  } catch {
    // Storage is blocked, so there is no old token either.
  }
}

retireOldToken()

window.addEventListener("storage", event => {
  if (event.key !== SIGNED_IN_KEY && event.key !== null) return
  if (token === null) return
  const now = readMark()
  if (now !== null && now === event.oldValue) return
  token = null
  listeners.forEach(listener => listener(now === null ? "ended" : "switched"))
})
