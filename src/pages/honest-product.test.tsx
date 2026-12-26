import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Dashboard from "./Dashboard"
import Explore from "./Explore"
import Onboarding from "./Onboarding"
import RequestDetail from "./requests/RequestDetail"
import { storeSession } from "../api/session"

/**
 * What a member is told has to be true, and what they can press has to work.
 */

const requestId = "11111111-1111-4111-8111-111111111111"
const offerId = "22222222-2222-4222-8222-222222222222"

let calls: Array<{ method: string; url: string; body: Record<string, unknown> | undefined }> = []
let respond: (path: string, method: string) => unknown = () => ({})

beforeEach(() => {
  calls = []
  storeSession("test-token", "user-1")
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace(/^.*\/api\/v1/, "")
    const method = init?.method ?? "GET"
    calls.push({ method, url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined })
    const signUp = { user: { id: "user-1", email: "ada@example.com" }, accessToken: "test-token" }
    return new Response(JSON.stringify(url === "/auth/register" ? signUp : respond(url, method)), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("claims in the source", () => {
  const files = (directory: string): string[] =>
    readdirSync(directory).flatMap((name) => {
      const path = join(directory, name)
      if (statSync(path).isDirectory()) return files(path)
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
    })

  /** Comments may explain why a claim was removed. Only shown text counts. */
  const shown = (path: string) =>
    readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")

  it("promises nothing the product does not do", () => {
    const claims =
      /\bAI\b|24\/7|scam detection|ID[- ]verified|background[- ]checked|buyer protection|secure payments?|money[- ]back|trusted sellers/i
    const found = files("src").flatMap((path) => {
      const match = shown(path).match(claims)
      return match ? [`${path}: ${match[0]}`] : []
    })
    expect(found).toEqual([])
  })

  it("labels nothing as coming soon", () => {
    expect(files("src").filter((path) => /coming soon/i.test(shown(path)))).toEqual([])
  })
})

describe("sign-up", () => {
  it("asks for a neighborhood instead of pretending to find one, and saves every answer", async () => {
    const onComplete = vi.fn()
    render(<Onboarding onComplete={onComplete} />)
    fireEvent.click(screen.getByRole("button", { name: "Continue with email" }))
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "ada@example.com" } })
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Long-enough-2026" } })
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada Lovelace" } })
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))

    expect(await screen.findByRole("heading", { name: "Where do you live?" })).toBeTruthy()
    const places = within(screen.getByRole("group", { name: "Neighborhood" })).getAllByRole("button")
    expect(places.every((button) => button.getAttribute("aria-pressed") === "false")).toBe(true)
    expect(document.body.textContent).not.toMatch(/detected|use my location|\d+ members/i)
    fireEvent.click(screen.getByRole("button", { name: "Grant Park" }))
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    fireEvent.click(screen.getByRole("button", { name: /Jobs/ }))
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    fireEvent.click(screen.getByLabelText("Matches"))
    fireEvent.click(screen.getByRole("button", { name: /^Finish setup/ }))

    expect(await screen.findByText(/You're all set, Ada!/)).toBeTruthy()
    const onboarding = calls.find((call) => call.body?.interests)!
    expect(onboarding.body).toMatchObject({ neighborhood: "Grant Park", city: "Atlanta", interests: ["jobs"] })
    const preferences = calls.find((call) => call.url.includes("/notifications/preferences"))!
    expect(Object.values(preferences.body!).filter((value) => value === false)).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: /Ask for something/ }))
    expect(onComplete).toHaveBeenCalledWith("request-create")
  })

  it("sends no neighborhood when the member skips it", async () => {
    render(<Onboarding onComplete={() => undefined} />)
    fireEvent.click(screen.getByRole("button", { name: "Continue with email" }))
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "ada@example.com" } })
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Long-enough-2026" } })
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada Lovelace" } })
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    await screen.findByRole("heading", { name: "Where do you live?" })
    fireEvent.click(screen.getByRole("button", { name: "Decatur" }))
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }))
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }))
    fireEvent.click(screen.getByRole("button", { name: /^Finish setup/ }))
    await screen.findByText(/You're all set/)
    expect(calls.find((call) => call.body?.interests)!.body).not.toHaveProperty("neighborhood")
  })
})

describe("Explore", () => {
  const lastSearch = () => new URL(calls.filter((call) => call.url.startsWith("/listings?")).at(-1)!.url, "http://x").searchParams

  it("searches with the filters in the link, and saves the ones alerts understand", async () => {
    respond = (path) => {
      if (path.startsWith("/categories")) return [{ id: "cat-1", name: "Furniture", slug: "furniture" }]
      if (path.startsWith("/listings")) return { items: [], total: 0, limit: 24, offset: 0 }
      return {}
    }
    render(
      <Explore
        search="q=desk&category=Furniture&neighborhood=Midtown&condition=like_new&max=150&delivery=1"
        onNavigate={() => undefined}
      />,
    )
    await waitFor(() => expect(calls.some((call) => call.url.startsWith("/listings?"))).toBe(true))
    // Never searched before the category was known, which would show them all.
    expect(calls.filter((call) => call.url.startsWith("/listings?"))).toHaveLength(1)
    expect(Object.fromEntries(lastSearch())).toMatchObject({
      query: "desk",
      categoryId: "cat-1",
      neighborhood: "Midtown",
      condition: "like_new",
      maxPriceCents: "15000",
      deliveryAvailable: "true",
    })
    expect(screen.queryByText(/stars/i)).toBeNull()
    expect(screen.queryByText(/verified/i)).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Save search" }))
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true))
    expect(calls.find((call) => call.method === "POST")!.body).toEqual({
      query: "desk",
      filters: {
        categoryId: "cat-1",
        neighborhood: "Midtown",
        condition: "like_new",
        maxPriceCents: 15000,
        deliveryAvailable: true,
      },
    })
  })
})

function person(id: string, firstName: string) {
  return { id, profile: { firstName, lastName: "" } }
}

const counteredOffer = {
  id: offerId,
  requestId,
  status: "COUNTERED",
  amountCents: 6000,
  message: "I have one.",
  createdAt: "2026-12-01T10:00:00.000Z",
  offerer: person("ben", "Ben"),
  offererId: "ben",
  counterOffers: [
    { id: "c1", offerId, fromUserId: "ada", amountCents: 4500, message: "Would you take less?", createdAt: "2026-12-01T11:00:00.000Z" },
  ],
}

const request = {
  id: requestId,
  title: "Oak desk",
  description: "Solid wood",
  status: "OFFERED",
  mode: "BUY",
  budgetCents: 8000,
  createdAt: "2026-12-01T09:00:00.000Z",
  category: { id: "cat-1", name: "Furniture", slug: "furniture" },
  requester: person("ada", "Ada"),
}

describe("counteroffers", () => {
  it("sends an amount and a message from the dashboard", async () => {
    respond = (path) => {
      if (path === "/users/me") return { id: "ada", email: "ada@example.com" }
      if (path.startsWith("/requests/offers")) {
        return [{ ...counteredOffer, status: "PENDING", counterOffers: [], request }]
      }
      return []
    }
    render(<Dashboard onNavigate={() => undefined} />)
    fireEvent.click(await screen.findByRole("button", { name: "Counter" }))
    const form = screen.getByRole("form", { name: "Counteroffer" })
    fireEvent.click(within(form).getByRole("button", { name: "Send counteroffer" }))
    expect(within(form).getByText("Enter the amount you want to propose.")).toBeTruthy()
    fireEvent.change(within(form).getByLabelText("Your amount ($)"), { target: { value: "45" } })
    fireEvent.change(within(form).getByLabelText("Message"), { target: { value: "Would you take less?" } })
    fireEvent.click(within(form).getByRole("button", { name: "Send counteroffer" }))
    await waitFor(() => expect(screen.queryByRole("form", { name: "Counteroffer" })).toBeNull())
    const sent = calls.find((call) => call.method === "POST")!
    expect(sent.url).toContain(offerId)
    expect(sent.body).toEqual({ amountCents: 4500, message: "Would you take less?" })
  })

  it("shows the offerer the counter and accepts exactly that amount", async () => {
    respond = (path) => {
      if (path === "/users/me") return { id: "ben", email: "ben@example.com" }
      if (path === `/requests/${requestId}/offers`) return [counteredOffer]
      if (path === `/requests/${requestId}`) return { ...request, offers: [counteredOffer] }
      return []
    }
    render(<RequestDetail requestId={requestId} viewerId="ben" onNavigate={() => undefined} />)
    const history = await screen.findByRole("list", { name: "Counteroffers" })
    expect(history.textContent).toMatch(/Ada countered \$45/)
    fireEvent.click(screen.getByRole("button", { name: "Accept $45" }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/accept"))).toBe(true))
    expect(calls.find((call) => call.url.endsWith("/accept"))!.body).toEqual({ expectedAmountCents: 4500 })
  })
})
