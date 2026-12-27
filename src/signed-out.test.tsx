import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import App from "./App"
import { resetRememberedAccountToken } from "./lib/paths"
import { storeSession } from "./api/session"

/*
 * Milestone 21 regressions for signed-out visitors and phones:
 * - pages that need an account asked nobody to sign in and showed nothing,
 * - pages that did ask lost the page the visitor wanted,
 * - phones had no sign-in or sign-up button at the top of the landing page,
 * - phones had no way to reach notifications.
 */

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  )
}

function installFetch() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes("/auth/login")) {
      return json({ accessToken: "fresh-token", user: { id: "user-1", email: "ada@example.com" } })
    }
    if (url.includes("/users/me")) return json({ id: "user-1", email: "ada@example.com", emailVerifiedAt: "2026-01-01T00:00:00Z" })
    if (url.includes("/categories")) return json([])
    if (url.includes("/conversations")) return json([])
    if (url.includes("/notifications")) {
      return json({ items: [], total: 0, unread: 3, limit: 8, offset: 0 })
    }
    if (url.includes("/passport")) {
      return json({ displayName: "Ada", avatarUrl: null, neighborhood: null, city: null })
    }
    if (url.includes("/listings")) return json({ items: [], total: 0, limit: 24, offset: 0 })
    return json([])
  })
}

beforeEach(() => {
  resetRememberedAccountToken()
  window.history.replaceState({}, "", "/")
  window.sessionStorage.clear()
  installFetch()
})

afterEach(() => {
  cleanup()
  resetRememberedAccountToken()
  window.history.replaceState({}, "", "/")
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

const ACCOUNT_PAGES = [
  "/borrow",
  "/borrow/mine",
  "/borrow/new",
  "/my-listings",
  "/listings/new",
  "/notifications",
  "/notifications/preferences",
  "/saved-searches",
  "/passport/me",
  "/passport/settings",
  "/passport/edit",
  "/missions/new",
  "/missions/contributions",
  "/moderation",
  "/staff",
  "/explore",
  "/messages",
]

describe("Signed-out visitors", () => {
  it.each(ACCOUNT_PAGES)("are asked to sign in on %s instead of seeing an empty page", async path => {
    window.history.replaceState({}, "", path)
    render(<App />)
    expect(await screen.findByRole("heading", { name: "Sign in to continue" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Create an account" })).toBeTruthy()
  })

  it("still see the public pages without being asked", async () => {
    window.history.replaceState({}, "", "/missions")
    render(<App />)
    await waitFor(() => expect(screen.queryByText("Loading Neighborly...")).toBeNull())
    expect(screen.queryByRole("heading", { name: "Sign in to continue" })).toBeNull()
  })

  it("come back to the page they wanted after signing in", async () => {
    window.history.replaceState({}, "", "/borrow/mine")
    render(<App />)
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))

    const dialog = await screen.findByRole("dialog", { name: "Sign in to Neighborly" })
    fireEvent.change(within(dialog).getByLabelText(/email address/i), { target: { value: "ada@example.com" } })
    fireEvent.change(within(dialog).getByLabelText(/^password/i), { target: { value: "correct horse" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }))

    await waitFor(() => expect(window.location.pathname).toBe("/borrow/mine"))
    expect(screen.queryByRole("heading", { name: "Sign in to continue" })).toBeNull()
  })

  it("keep the search they asked for", async () => {
    window.history.replaceState({}, "", "/explore?q=lamp")
    render(<App />)
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))
    const dialog = await screen.findByRole("dialog", { name: "Sign in to Neighborly" })
    fireEvent.change(within(dialog).getByLabelText(/email address/i), { target: { value: "ada@example.com" } })
    fireEvent.change(within(dialog).getByLabelText(/^password/i), { target: { value: "correct horse" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/explore?q=lamp"))
  })

  it("never follow a stored address that leaves the app", async () => {
    window.sessionStorage.setItem("neighborly.returnTo", "//evil.example/steal")
    render(<App />)
    const header = await screen.findByRole("banner")
    fireEvent.click(within(header).getAllByRole("button", { name: "Sign in" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Sign in to Neighborly" })
    fireEvent.change(within(dialog).getByLabelText(/email address/i), { target: { value: "ada@example.com" } })
    fireEvent.change(within(dialog).getByLabelText(/^password/i), { target: { value: "correct horse" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(window.location.pathname).toBe("/home"))
  })
})

describe("Phones", () => {
  it("show sign-in and sign-up buttons at the top of the landing page", async () => {
    render(<App />)
    const header = await screen.findByRole("banner")
    // The desktop links sit in a nav that phones hide; this row is the
    // phone one.
    const phoneRow = header.querySelector(".md\\:hidden") as HTMLElement
    expect(phoneRow).toBeTruthy()
    expect(within(phoneRow).getByRole("button", { name: "Sign in" })).toBeTruthy()
    fireEvent.click(within(phoneRow).getByRole("button", { name: "Sign up" }))
    await waitFor(() => expect(window.location.pathname).toBe("/onboarding"))
  })

  it("reach notifications from the phone header and the account menu", async () => {
    storeSession("test-token", "user-1")
    window.history.replaceState({}, "", "/home")
    const { container } = render(<App />)
    // The header can be replaced while the session and the page load, so look
    // it up again each time rather than holding on to the first one found.
    const phoneHeader = () => {
      const found = container.querySelector("header.md\\:hidden") as HTMLElement | null
      if (!found) throw new Error("phone header not rendered")
      return found
    }
    const bell = await waitFor(
      () => within(phoneHeader()).getByRole("button", { name: "Notifications, 3 unread" }),
      // A shared CI runner can take several seconds to load the lazy screens.
      { timeout: 10_000 },
    )
    fireEvent.click(bell)
    await waitFor(() => expect(window.location.pathname).toBe("/notifications"))

    fireEvent.click(within(phoneHeader()).getByRole("button", { name: /Account menu/ }))
    expect(within(phoneHeader()).getByRole("button", { name: "Notifications" })).toBeTruthy()
  }, 20_000)
})
