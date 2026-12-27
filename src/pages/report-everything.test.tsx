import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Community from "./Community"
import Jobs from "./Jobs"
import { storeSession } from "../api/session"

/**
 * Milestone 24: jobs, events, lost and found posts and giveaways each have
 * their own Report button, and the report names the right kind of post.
 */
const owner = {
  id: "owner-1",
  profile: { displayName: "Ada L", firstName: "Ada", neighborhood: "Inman Park", city: "Atlanta" },
}

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }))
}

type Call = { url: string; method?: string; body?: string }
function route(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined })
      return handler(url, init)
    }),
  )
  return calls
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

beforeEach(() => {
  storeSession("test-token", "user-1")
})

async function sendReport(calls: Call[]) {
  fireEvent.change(await screen.findByLabelText("What is wrong?"), { target: { value: "SCAM" } })
  fireEvent.click(screen.getByRole("button", { name: /Send report|Submit/ }))
  await waitFor(() => expect(calls.some(call => call.url.endsWith("/safety/reports") && call.method === "POST")).toBe(true))
  return JSON.parse(calls.find(call => call.url.endsWith("/safety/reports"))!.body!)
}

describe("reporting every kind of post", () => {
  it("reports a job from its details", async () => {
    const calls = route((url) => {
      if (url.endsWith("/safety/reports")) return json({ id: "r1", status: "OPEN" })
      if (url.includes("/jobs/saved") || url.includes("/jobs/applications")) return json([])
      return json([
        {
          id: "job-1",
          title: "Barista",
          company: "Corner Cafe",
          description: "Mornings.",
          responsibilities: [],
          type: "Part-time",
          level: "Entry",
          salary: "$15/hr",
          location: "Downtown",
          remote: "On-site",
          deadline: "Rolling",
          tags: [],
          verified: false,
          createdAt: "2026-09-22T12:00:00.000Z",
          owner,
          ownerId: owner.id,
        },
      ])
    })
    render(<Jobs />)
    fireEvent.click(await screen.findByRole("button", { name: "Report this job: Barista" }))
    expect(await screen.findByRole("dialog", { name: "Report this job" })).toBeTruthy()
    expect(await sendReport(calls)).toEqual(expect.objectContaining({ targetType: "JOB", targetId: "job-1", reason: "SCAM" }))
    expect(await screen.findByText("Report sent. Neighborly staff will review it.")).toBeTruthy()
  })

  it("reports a giveaway someone else posted, and offers no Report on your own", async () => {
    const theirs = {
      id: "g1",
      item: "Moving boxes",
      neighborhood: "Inman Park",
      claimed: false,
      createdAt: "2026-09-22T12:00:00.000Z",
      author: owner,
    }
    const mine = { ...theirs, id: "g2", item: "Old lamp", author: { ...owner, id: "user-1" } }
    const calls = route((url) => {
      if (url.endsWith("/safety/reports")) return json({ id: "r2", status: "OPEN" })
      if (url.includes("/community/giveaways/mine") || url.includes("/community/giveaways/claimed")) return json([])
      if (url.includes("/community/giveaways")) return json([theirs, mine])
      if (url.includes("/users/me")) return json({ id: "user-1", email: "bo@example.com", profile: { firstName: "Bo" } })
      return json([])
    })
    render(<Community query="tab=giveaways" viewerId="user-1" onNavigate={() => undefined} />)
    fireEvent.click(await screen.findByRole("button", { name: "Report: Moving boxes" }))
    expect(screen.queryByRole("button", { name: "Report: Old lamp" })).toBeNull()
    expect(await screen.findByRole("dialog", { name: "Report this giveaway" })).toBeTruthy()
    expect(await sendReport(calls)).toEqual(expect.objectContaining({ targetType: "GIVEAWAY", targetId: "g1" }))
  })
})
