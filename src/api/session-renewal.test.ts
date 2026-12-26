import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CSRF_HEADER, api, onSessionExpired } from "../api/client"
import { accessToken, clearSession, hasSession, onSessionChangedElsewhere, storeSession } from "./session"

/**
 * The refresh credential is an HttpOnly cookie, so the client can only
 * prove a session is alive by calling the API. These tests pin the
 * renewal contract the whole app depends on.
 */
const REFRESH_URL = "/auth/refresh"

let requests: Array<{ url: string; method: string; headers: Headers; credentials?: RequestCredentials }> = []
let responses: Array<(url: string) => Response> = []

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

beforeEach(() => {
  requests = []
  responses = []
  storeSession("stale-token", "user-1")
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    requests.push({
      url,
      method: init?.method ?? "GET",
      headers: init?.headers as Headers,
      credentials: init?.credentials,
    })
    const next = responses.shift()
    return next ? next(url) : json({ message: "unmocked" }, 501)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("access token renewal", () => {
  it("sends credentials so the HttpOnly refresh cookie is attached", async () => {
    responses.push(
      () => json({ message: "Unauthorized" }, 401),
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ id: "u1", email: "a@b.c" })
    )
    await api.auth.me()

    const refresh = requests.find(entry => entry.url.endsWith(REFRESH_URL))
    expect(refresh?.credentials).toBe("include")
  })

  it("retries the original request once with the renewed token", async () => {
    responses.push(
      () => json({ message: "Unauthorized" }, 401),
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ id: "u1", email: "a@b.c" })
    )

    await api.auth.me()

    expect(requests.filter(entry => entry.url.endsWith(REFRESH_URL))).toHaveLength(1)
    const retry = requests.at(-1)!
    expect(retry.headers.get("Authorization")).toBe("Bearer fresh-token")
    expect(accessToken()).toBe("fresh-token")
  })

  it("does not retry more than once", async () => {
    responses.push(
      () => json({ message: "Unauthorized" }, 401),
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ message: "Unauthorized" }, 401)
    )

    await expect(api.auth.me()).rejects.toThrow("Unauthorized")
    expect(requests.filter(entry => entry.url.endsWith(REFRESH_URL))).toHaveLength(1)
  })

  it("shares one refresh across concurrent 401s", async () => {
    // Both calls 401 first, then a single shared refresh, then two retries.
    responses.push(
      () => json({ message: "Unauthorized" }, 401),
      () => json({ message: "Unauthorized" }, 401),
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ ok: true }),
      () => json({ ok: true })
    )

    await Promise.all([api.auth.me(), api.auth.me()])
    // One rotation, not two: rotating twice would trip reuse detection.
    expect(requests.filter(entry => entry.url.endsWith(REFRESH_URL))).toHaveLength(1)
  })

  it("clears the session and notifies listeners when refresh is rejected", async () => {
    const listener = vi.fn()
    const unsubscribe = onSessionExpired(listener)
    responses.push(
      () => json({ message: "Unauthorized" }, 401),
      () => json({ message: "Unauthorized" }, 401)
    )

    await expect(api.auth.me()).rejects.toThrow("Unauthorized")
    expect(accessToken()).toBeNull()
    expect(hasSession()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it("keeps the session when renewal fails transiently", async () => {
    const listener = vi.fn()
    const unsubscribe = onSessionExpired(listener)
    responses.push(() => json({ message: "Unauthorized" }, 401), () => json({ message: "bad gateway" }, 502))

    await expect(api.auth.me()).rejects.toThrow("Unauthorized")
    // A server blip is not an expired session.
    expect(accessToken()).toBe("stale-token")
    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
  })

  it("never retries an auth route through the renewal path", async () => {
    responses.push(() => json({ message: "Invalid email or password" }, 401))
    await expect(api.auth.login({ email: "a@b.c", password: "x" })).rejects.toThrow("Invalid email or password")
    expect(requests.filter(entry => entry.url.endsWith(REFRESH_URL))).toHaveLength(0)
  })

  it("sends the CSRF cookie as a header on mutations only", async () => {
    document.cookie = "neighborly.csrf=csrf-value-from-cookie"
    responses.push(() => json({ id: "l1" }))
    await api.listings.create({ title: "Desk", categoryId: "c1" } as never)

    const create = requests.at(-1)!
    expect(create.headers.get(CSRF_HEADER)).toBe("csrf-value-from-cookie")

    responses.push(() => json([]))
    await api.listings.list()
    expect(requests.at(-1)!.headers.get(CSRF_HEADER)).toBeNull()
  })

  it("signs out locally even when the logout call cannot reach the server", async () => {
    responses.push(() => json({ message: "network" }, 500))
    await api.auth.signOut()
    expect(accessToken()).toBeNull()
    expect(hasSession()).toBe(false)
  })

  it("keeps the token out of browser storage", async () => {
    responses.push(() => json({ accessToken: "secret-token", user: { id: "u1", email: "a@b.c" } }))
    await api.auth.login({ email: "a@b.c", password: "x" })
    expect(accessToken()).toBe("secret-token")
    expect(JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage })).not.toContain("secret-token")
    expect(window.localStorage.getItem("neighborly.signed_in")).toBe("u1")
  })

  it("asks for a token first after a reload, once for a burst of requests", async () => {
    clearSession()
    window.localStorage.setItem("neighborly.signed_in", "u1")
    responses.push(
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ id: "u1" }),
      () => json({ id: "u1" })
    )
    await Promise.all([api.auth.me(), api.auth.me()])
    expect(requests.map(entry => entry.url.replace(/^.*\/api\/v1/, ""))).toEqual([REFRESH_URL, "/users/me", "/users/me"])
    expect(requests.at(-1)!.headers.get("Authorization")).toBe("Bearer fresh-token")
  })

  it("does not ask for a token when nobody is signed in", async () => {
    clearSession()
    responses.push(() => json([]))
    await api.listings.list()
    expect(requests.filter(entry => entry.url.endsWith(REFRESH_URL))).toHaveLength(0)
  })

  it("stays signed in when the server cannot be reached after a reload", async () => {
    clearSession()
    window.localStorage.setItem("neighborly.signed_in", "u1")
    responses.push(() => json({ message: "bad gateway" }, 502))
    await expect(api.auth.me()).rejects.toMatchObject({ status: 0 })
    expect(hasSession()).toBe(true)
  })

  it("renews a token that is about to expire before using it", async () => {
    const claims = btoa(JSON.stringify({ iat: 1000, exp: 1010 }))
    storeSession(`h.${claims}.s`, "u1")
    responses.push(
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ id: "u1" })
    )
    await api.auth.me()
    expect(requests[0].url.endsWith(REFRESH_URL)).toBe(true)
  })

  it("renews for the auth routes that need the token", async () => {
    responses.push(
      () => json({ message: "Unauthorized" }, 401),
      () => json({ accessToken: "fresh-token", user: { id: "u1", email: "a@b.c" } }),
      () => json({ sent: true })
    )
    await expect(api.auth.resendVerification()).resolves.toEqual({ sent: true })
  })

  it("sends the token when signing out everywhere", async () => {
    responses.push(() => new Response(null, { status: 204 }))
    await api.auth.signOutEverywhere()
    expect(requests[0].headers.get("Authorization")).toBe("Bearer stale-token")
    expect(hasSession()).toBe(false)
  })

  it("hears about a sign-out in another tab", () => {
    const heard = vi.fn()
    const stop = onSessionChangedElsewhere(heard)
    const change = (value: string | null) => {
      const oldValue = window.localStorage.getItem("neighborly.signed_in")
      if (value === null) window.localStorage.removeItem("neighborly.signed_in")
      else window.localStorage.setItem("neighborly.signed_in", value)
      window.dispatchEvent(new StorageEvent("storage", { key: "neighborly.signed_in", oldValue, newValue: value }))
    }
    change(null)
    expect(heard).toHaveBeenLastCalledWith("ended")
    expect(accessToken()).toBeNull()

    storeSession("stale-token", "user-1")
    change("somebody-else")
    expect(heard).toHaveBeenLastCalledWith("switched")
    stop()
  })
})

it("throws away a token an older version left in storage, and keeps the sign-in", async () => {
  window.localStorage.setItem("neighborly.access_token", "old-token")
  vi.resetModules()
  const session = await import("./session")
  expect(window.localStorage.getItem("neighborly.access_token")).toBeNull()
  expect(session.accessToken()).toBeNull()
  expect(session.hasSession()).toBe(true)
})
