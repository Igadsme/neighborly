import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import App from "./App"
import { resetRememberedAccountToken } from "./lib/paths"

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
    if (url.includes("/auth/verify-email")) {
      return json({ verified: true, email: "ada@example.com" })
    }
    if (url.includes("/users/me")) return json({ id: "user-1", email: "ada@example.com" })
    if (url.includes("/categories")) return json([])
    if (url.includes("/conversations")) return json([])
    if (url.includes("/notifications")) {
      return json({ items: [], total: 0, unread: 0, limit: 8, offset: 0 })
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
  installFetch()
})

afterEach(() => {
  cleanup()
  resetRememberedAccountToken()
  window.history.replaceState({}, "", "/")
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe("URL routing", () => {
  it("opens the listing for the path already in the address bar", async () => {
    window.localStorage.setItem("neighborly.access_token", "test-token")
    window.history.replaceState({}, "", "/listings/l1")
    render(<App />)
    expect(await screen.findByText("Listing not found")).toBeTruthy()
    expect(screen.queryByText("West Elm Mid-Century Modern Sofa — Excellent Condition")).toBeNull()
    expect(window.location.pathname).toBe("/listings/l1")
  })

  it("shows a 404 with a way home for an unknown path", async () => {
    window.history.replaceState({}, "", "/not-a-neighborly-page")
    render(<App />)
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Go home" }))
    expect(await screen.findByRole("button", { name: "Post a Listing" })).toBeTruthy()
    expect(window.location.pathname).toBe("/")
  })

  it("opens a verify link, then removes the token from the address bar", async () => {
    window.history.replaceState({}, "", "/?verify=secret-token")
    render(<App />)
    expect(await screen.findByText("Verify your email")).toBeTruthy()
    expect(window.location.pathname).toBe("/verify-email")
    expect(window.location.search).toBe("")
    expect(window.location.href).not.toContain("secret-token")
    expect(await screen.findByText(/email address is verified/i)).toBeTruthy()
  })

  it("opens a reset link, then removes the token from the address bar", async () => {
    window.history.replaceState({}, "", "/?reset=reset-token")
    render(<App />)
    expect(await screen.findByText("Choose a new password")).toBeTruthy()
    expect(window.location.pathname).toBe("/reset-password")
    expect(window.location.search).toBe("")
    expect(window.location.href).not.toContain("reset-token")
  })

  it("restores the previous screen when the browser moves back", async () => {
    window.localStorage.setItem("neighborly.access_token", "test-token")
    window.history.replaceState({}, "", "/listings/l1")
    render(<App />)
    expect(await screen.findByText("Listing not found")).toBeTruthy()

    window.history.pushState({ neighborly: "/not-a-neighborly-page" }, "", "/not-a-neighborly-page")
    window.dispatchEvent(new PopStateEvent("popstate"))
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy()
    expect(screen.queryByText("Listing not found")).toBeNull()

    window.history.back()
    await waitFor(() => {
      expect(window.location.pathname).toBe("/listings/l1")
    })
    expect(await screen.findByText("Listing not found")).toBeTruthy()
    expect(screen.queryByText("West Elm Mid-Century Modern Sofa — Excellent Condition")).toBeNull()
  })

  it("shows moderator access is required for a non-staff member on /reports", async () => {
    window.localStorage.setItem("neighborly.access_token", "test-token")
    window.history.replaceState({}, "", "/reports")
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/moderation/reports")) {
        return json({ message: "Moderator access is required" }, 403)
      }
      if (url.includes("/users/me")) return json({ id: "user-1", email: "ada@example.com" })
      if (url.includes("/categories")) return json([])
      if (url.includes("/conversations")) return json([])
      if (url.includes("/notifications")) {
        return json({ items: [], total: 0, unread: 0, limit: 8, offset: 0 })
      }
      if (url.includes("/passport")) {
        return json({ displayName: "Ada", avatarUrl: null, neighborhood: null, city: null })
      }
      if (url.includes("/listings")) return json({ items: [], total: 0, limit: 24, offset: 0 })
      return json([])
    })
    render(<App />)
    expect(await screen.findByText("Moderator access is required")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull()
    expect(screen.queryByText("No open reports.")).toBeNull()
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull()
  })

  it("opens the request feed from the main navigation", async () => {
    window.localStorage.setItem("neighborly.access_token", "test-token")
    window.history.replaceState({}, "", "/home")
    render(<App />)
    const nav = await screen.findByRole("navigation", { name: "Main" })
    fireEvent.click(within(nav).getByRole("button", { name: "Requests" }))
    await waitFor(() => expect(window.location.pathname).toBe("/requests"))
    expect(await screen.findByLabelText("Search requests")).toBeTruthy()
  })

  it("asks a signed-out visitor to sign in instead of showing a blank request page", async () => {
    window.history.replaceState({}, "", "/requests")
    render(<App />)
    expect(await screen.findByRole("button", { name: /sign in/i })).toBeTruthy()
  })

  it("does not offer the edit form to someone who did not post the request", async () => {
    const id = "11111111-1111-4111-8111-111111111111"
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/users/me")) return json({ id: "user-2", email: "ben@example.com" })
      if (url.includes(`/requests/${id}`)) {
        return json({ id, title: "Oak desk", status: "PUBLISHED", offers: [], requester: { id: "user-1" } })
      }
      if (url.includes("/notifications")) return json({ items: [], total: 0, unread: 0, limit: 8, offset: 0 })
      return json([])
    })
    window.localStorage.setItem("neighborly.access_token", "test-token")
    window.history.replaceState({}, "", `/requests/${id}/edit`)
    render(<App />)
    expect(await screen.findByText("Only the person who posted this request can edit it.")).toBeTruthy()
    expect(screen.queryByLabelText("Title")).toBeNull()
  })
})
