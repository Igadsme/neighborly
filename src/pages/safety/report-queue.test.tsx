import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import Navigation from "../../components/Navigation"
import ReportQueue from "./ReportQueue"

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  )
}

function route(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init)),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

const report = {
  id: "report-1",
  targetType: "LISTING",
  targetId: "listing-1",
  reason: "SPAM",
  details: "Repeated unwanted posts.",
  status: "OPEN",
  createdAt: "2026-10-01T12:00:00.000Z",
  reporter: { id: "user-2", profile: { displayName: "Ada L", firstName: "Ada" } },
}

describe("report queue", () => {
  it("hides actions when the member is not staff", async () => {
    route((url) => {
      if (url.includes("/moderation/reports")) return json({ message: "Moderator access is required" }, 403)
      return json([])
    })
    render(<ReportQueue />)
    expect(await screen.findByText("Moderator access is required")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull()
    expect(screen.queryByText("Repeated unwanted posts.")).toBeNull()
  })

  it("hides, and shows the API error when an action is rejected", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = []
    route((url, init) => {
      calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined })
      if (init?.method === "POST" && url.includes("/actions")) {
        const body = JSON.parse(String(init.body))
        if (body.kind === "SUSPEND_USER") {
          return json({ message: "This action does not apply to that report" }, 409)
        }
        return json({ ...report, status: "RESOLVED" })
      }
      return json([report])
    })
    render(<ReportQueue />)
    expect(await screen.findByText("Repeated unwanted posts.")).toBeTruthy()
    expect(screen.getByText(/Ada L/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Hide" }))
    await waitFor(() =>
      expect(calls.some((call) => call.method === "POST" && call.body?.includes('"kind":"HIDE"'))).toBe(true),
    )
    expect(await screen.findByText("Content hidden.")).toBeTruthy()
    expect(screen.queryByText("Report hidden.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Suspend" }))
    expect(await screen.findByText("This action does not apply to that report")).toBeTruthy()
  })

  it("shows what was reported, opens it, and dismisses without changing it", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = []
    const housing = {
      ...report,
      id: "report-3",
      targetType: "HOUSING",
      targetId: "home-1",
      reason: "SCAM",
      details: "Wants a wire transfer.",
      preview: {
        kind: "housing",
        title: "Sunny one bedroom",
        excerpt: "Cash only, wire the deposit first.",
        ownerId: "owner-1",
        ownerName: "Bo K",
        hidden: false,
      },
    }
    route((url, init) => {
      calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined })
      if (init?.method === "POST") return json({ ...housing, status: "DISMISSED" })
      return json([housing])
    })
    const onNavigate = vi.fn()
    render(<ReportQueue onNavigate={onNavigate} />)
    expect(await screen.findByText("Home reported as a scam")).toBeTruthy()
    expect(screen.getByText("Sunny one bedroom")).toBeTruthy()
    expect(screen.getByText("Cash only, wire the deposit first.")).toBeTruthy()
    expect(screen.getByText(/Posted by Bo K/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Open it" }))
    expect(onNavigate).toHaveBeenCalledWith("housing", "open=home-1")
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() =>
      expect(calls.some((call) => call.method === "POST" && call.body?.includes('"kind":"DISMISS"'))).toBe(true),
    )
    expect(await screen.findByText("Report dismissed. Nothing was changed.")).toBeTruthy()
  })

  it("says when the reported content is already gone", async () => {
    route(() => json([{ ...report, preview: null }]))
    render(<ReportQueue />)
    expect(await screen.findByText("The reported content no longer exists.")).toBeTruthy()
  })

  it("lists dismissed reports on the Resolved tab", async () => {
    const calls: string[] = []
    const dismissed = {
      ...report,
      id: "report-2",
      status: "DISMISSED",
      details: "Dismissed spam.",
      createdAt: "2026-10-02T12:00:00.000Z",
    }
    route((url) => {
      calls.push(url)
      if (url.includes("status=DISMISSED")) return json([dismissed])
      if (url.includes("status=RESOLVED")) return json([])
      return json([report])
    })
    render(<ReportQueue />)
    expect(await screen.findByText("Repeated unwanted posts.")).toBeTruthy()
    expect(screen.queryByText("Dismissed spam.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Resolved" }))
    expect(await screen.findByText("Dismissed spam.")).toBeTruthy()
    expect(calls.some((url) => url.includes("status=DISMISSED"))).toBe(true)
    expect(calls.some((url) => url.includes("status=RESOLVED"))).toBe(true)
  })

  it("shows the report queue link only after the staff probe returns a list", async () => {
    route((url) => {
      if (url.includes("/moderation/reports")) return json([report])
      if (url.includes("/passport/me")) {
        return json({ displayName: "Ada", avatarUrl: null, neighborhood: null, city: null })
      }
      return json({ items: [], total: 0 })
    })
    const view = render(
      <Navigation currentPage="home" onNavigate={() => undefined} onSignOut={() => undefined} />,
    )
    fireEvent.click(screen.getAllByRole("button", { name: /Account menu/ })[0])
    expect(await screen.findByRole("button", { name: "Report queue" })).toBeTruthy()
    view.unmount()

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("/moderation/reports")) return json({ message: "Moderator access is required" }, 403)
      if (url.includes("/passport/me")) {
        return json({ displayName: "Ada", avatarUrl: null, neighborhood: null, city: null })
      }
      return json({ items: [], total: 0 })
    })
    vi.stubGlobal("fetch", fetchMock)
    render(<Navigation currentPage="home" onNavigate={() => undefined} onSignOut={() => undefined} />)
    fireEvent.click(screen.getAllByRole("button", { name: /Account menu/ })[0])
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/moderation/reports"))).toBe(true),
    )
    expect(screen.queryByRole("button", { name: "Report queue" })).toBeNull()
  })
})
