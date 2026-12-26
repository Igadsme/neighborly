import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import HomeFeed from "./HomeFeed"
import Landing from "./Landing"

/**
 * Regression guards for claims the UI makes about the product.
 *
 * The audit brief is explicit that fabricated figures must not be presented
 * as real ones. Two such defects were found: a hardcoded "3,200+ active
 * listings in Atlanta" on the landing page, and a "Neighbors to follow"
 * group that announced itself to a screen reader as "Free listings".
 */

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  )
}

function route(handler: (url: string) => Promise<Response> | Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => handler(String(input))),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("Landing hero count", () => {
  it("shows the listing count the API reports rather than a fixed number", async () => {
    const categories = [
      { id: "1", name: "Furniture", listingCount: 7 },
      { id: "2", name: "Housing", listingCount: 5 },
    ]
    route((url) => {
      if (url.includes("/categories")) return json(categories)
      return json([])
    })

    render(<Landing onNavigate={() => undefined} onSignIn={() => undefined} />)

    await waitFor(() => expect(screen.getAllByText("12 published listings").length).toBeGreaterThan(0))
    expect(screen.queryByText(/3,200\+/)).toBeNull()
  })

  it("never invents a number while the real count is still loading", async () => {
    // Categories never resolve, so the count must stay unquantified rather
    // than falling back to a marketing figure.
    route(() => new Promise<Response>(() => {}))

    render(<Landing onNavigate={() => undefined} onSignIn={() => undefined} />)

    await waitFor(() => expect(screen.getByText("Listings from your neighbors")).toBeTruthy())
    expect(screen.queryByText(/\d[\d,]*\+? (nearby|published) listings/)).toBeNull()
  })
})

describe("Landing trust copy", () => {
  it("does not claim sellers or sample stories are verified", () => {
    route(() => new Promise<Response>(() => {}))
    render(<Landing onNavigate={() => undefined} onSignIn={() => undefined} />)
    expect(screen.queryByText("Verified sellers")).toBeNull()
    expect(screen.queryByText(/verified profiles/i)).toBeNull()
    expect(document.querySelector("[data-verified-badge]")).toBeNull()
    // No sample testimonials, invented protection or support hours.
    expect(document.body.textContent).not.toMatch(/\bAI\b|24\/7|scam detection|ID verif|buyer protection|money-back/i)
    expect(document.body.textContent).toMatch(/pay each other directly/i)
  })
})

describe("HomeFeed neighbour group", () => {
  it("loads opted-in neighbors without a verified badge or stars", async () => {
    route((url) => {
      if (url.includes("/passport/leaderboard")) {
        return json([
          {
            userId: "11111111-1111-4111-8111-111111111111",
            displayName: "Ada L",
            avatarUrl: null,
            completedBorrowings: 1,
            borrowingsAsLender: 0,
            completedExchanges: 3,
          },
        ])
      }
      return json([])
    })

    render(<HomeFeed onNavigate={() => undefined} />)

    expect(await screen.findByRole("group", { name: "Active neighbors" })).toBeTruthy()
    expect(screen.getByText("Ada L")).toBeTruthy()
    expect(screen.getByText("3 completed exchanges")).toBeTruthy()
    expect(screen.queryByText("Sofia Martinez")).toBeNull()
    expect(document.querySelector("[data-verified-badge]")).toBeNull()
    expect(screen.queryByRole("img", { name: /rated/i })).toBeNull()
    expect(document.querySelector('[aria-label="Free listings"]')).toBeNull()
    expect(screen.queryByRole("button", { name: /follow/i })).toBeNull()
  })

  it("puts the shortcuts a member asked for first", async () => {
    route((url) =>
      url.includes("/users/me")
        ? json({ id: "u1", email: "a@example.com", preference: { interests: ["jobs", "free"], capabilities: [] } })
        : json([]),
    )
    render(<HomeFeed onNavigate={() => undefined} />)
    const group = screen.getByRole("group", { name: "Quick categories" })
    await waitFor(() =>
      expect([...group.querySelectorAll("button")].slice(0, 3).map((button) => button.textContent)).toEqual([
        "🎁Free",
        "💼Jobs",
        "🛋️Furniture",
      ]),
    )
  })

  it("shows an empty state when nobody opted in", async () => {
    route((url) => (url.includes("/passport/leaderboard") ? json([]) : json([])))
    render(<HomeFeed onNavigate={() => undefined} />)
    expect(await screen.findByText("No neighbors to show yet.")).toBeTruthy()
  })

  it("shows an error when the leaderboard cannot be loaded", async () => {
    route((url) =>
      url.includes("/passport/leaderboard")
        ? json({ message: "Leaderboard unavailable" }, 500)
        : json([]),
    )
    render(<HomeFeed onNavigate={() => undefined} />)
    expect(await screen.findByText("Leaderboard unavailable")).toBeTruthy()
  })

  it("filters a category chip on the server and counts every free item", async () => {
    const furnitureId = "11111111-1111-4111-8111-111111111111"
    const calls: string[] = []
    const row = (id: string, title: string, priceCents: number) => ({
      id,
      title,
      description: "Posted by a neighbor.",
      priceCents,
      condition: "Good",
      neighborhood: "Inman Park",
      city: "Atlanta",
      createdAt: "2026-09-01T00:00:00.000Z",
      category: { id: furnitureId, name: "Furniture", slug: "furniture" },
      seller: { id: "22222222-2222-4222-8222-222222222222", profile: { displayName: "Ada L" } },
    })
    route((url) => {
      calls.push(url)
      if (url.includes("/categories")) {
        return json([
          { id: furnitureId, name: "Furniture", slug: "furniture", listingCount: 1 },
          { id: "33333333-3333-4333-8333-333333333333", name: "Electronics", slug: "electronics", listingCount: 0 },
        ])
      }
      if (url.includes("/listings")) {
        if (url.includes(`categoryId=${furnitureId}`)) {
          return json({
            items: [row("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Walnut desk", 12000)],
            total: 1,
            limit: 24,
            offset: 0,
          })
        }
        return json({
          items: [
            row("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Other chair", 4500),
            row("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "Free lamp", 0),
            row("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Free crate", 0),
            row("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", "Free shelf", 0),
            row("ffffffff-ffff-4fff-8fff-ffffffffffff", "Free mirror", 0),
          ],
          total: 5,
          limit: 24,
          offset: 0,
        })
      }
      return json([])
    })

    render(<HomeFeed onNavigate={() => undefined} />)
    expect(await screen.findByText("4 free items in the latest listings")).toBeTruthy()
    expect(screen.getAllByText("Free lamp").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Free crate").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Free shelf").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Free mirror").length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toMatch(/near you/i)
    expect(document.body.textContent).not.toMatch(/in your neighborhood/i)

    fireEvent.click(screen.getByRole("button", { name: /Furniture/ }))
    expect((await screen.findAllByText("Walnut desk")).length).toBeGreaterThan(0)
    expect(screen.queryByText("Other chair")).toBeNull()
    expect(calls.some((url) => url.includes("/listings") && url.includes(`categoryId=${furnitureId}`))).toBe(true)
  })
})