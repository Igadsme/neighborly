// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { API_URL } from "../api/base-url"
import type { ApiListing } from "../api/types"
import { ListingCard } from "../components/ui"
import { distanceLabel, listingFromApi } from "../lib/view"
import VerifyEmail from "./account/VerifyEmail"
import Community from "./Community"
import Explore from "./Explore"
import Housing from "./Housing"
import Jobs from "./Jobs"
import SavedItems from "./SavedItems"
import Services from "./Services"
import { storeSession } from "../api/session"

const me = "11111111-1111-4111-8111-111111111111"
const neighbor = "22222222-2222-4222-8222-222222222222"
const person = (id: string, firstName: string) => ({
  id,
  profile: { firstName, lastName: "Lee", neighborhood: "Inman Park", city: "Atlanta" },
})

const listing = {
  id: "33333333-3333-4333-8333-333333333333",
  title: "Oak chair",
  description: "Solid oak dining chair.",
  priceCents: 4000,
  condition: "good",
  status: "PUBLISHED",
  neighborhood: "Inman Park",
  city: "Atlanta",
  category: { id: "c1", name: "Furniture", slug: "furniture" },
  images: [{ id: "i1", objectKey: "listings/a.jpg", url: "/api/v1/media/listings/a.jpg" }],
  distanceMiles: 1.24,
  savedCount: 3,
  seller: { ...person(neighbor, "Grace"), rating: 4.5, reviewCount: 2, emailVerified: true },
  createdAt: "2026-12-01T00:00:00.000Z",
} as unknown as ApiListing

const home = {
  id: "44444444-4444-4444-8444-444444444444",
  title: "Sunny one bedroom",
  description: "Top floor with morning light.",
  type: "Apartment",
  listingType: "rent",
  priceCents: 150000,
  priceUnit: "/mo",
  beds: 1,
  baths: 1,
  sqft: 700,
  neighborhood: "Inman Park",
  pets: false,
  furnished: false,
  verified: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  owner: person(neighbor, "Grace"),
  images: [],
}

const service = {
  id: "55555555-5555-4555-8555-555555555555",
  title: "Deep cleaning",
  businessName: "Grace Cleans",
  description: "Every corner of a two bedroom home.",
  category: "Cleaning",
  startingPriceCents: 9000,
  location: "Inman Park",
  availability: "Weekdays",
  backgroundCheck: false,
  reviewCount: 0,
  createdAt: "2026-12-01T00:00:00.000Z",
  owner: person(neighbor, "Grace"),
}

const job = {
  id: "66666666-6666-4666-8666-666666666666",
  title: "Barista",
  company: "Corner Coffee",
  description: "Three mornings a week.",
  type: "Part-time",
  level: "Entry",
  salary: "$18/hr",
  location: "Atlanta",
  remote: "On-site",
  verified: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  owner: person(me, "Ada"),
}

const post = {
  id: "77777777-7777-4777-8777-777777777777",
  type: "discussion",
  title: "Street trees",
  body: "The city is planting this spring.",
  neighborhood: "Inman Park",
  createdAt: "2026-12-01T00:00:00.000Z",
  author: person(me, "Ada"),
  reactions: { like: 1, love: 0, wow: 0 },
  replies: 0,
}

interface Call {
  method: string
  path: string
  body: Record<string, unknown> | null
}

/** Answers by "METHOD /path". Anything unlisted is an empty list. */
function serve(answers: Record<string, unknown>) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? "GET"
      const path = url.replace(API_URL, "")
      calls.push({ method, path, body: typeof init?.body === "string" ? JSON.parse(init.body) : null })
      const key = `${method} ${path.split("?")[0]}`
      const answer = key in answers ? answers[key] : key === "GET /users/me" ? { id: me, profile: person(me, "Ada").profile } : []
      const status = answer instanceof Error ? 500 : 200
      return new Response(JSON.stringify(answer instanceof Error ? { message: answer.message } : answer), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    }),
  )
  return calls
}

beforeEach(() => storeSession("test-token", "user-1"))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("what a card says about a listing", () => {
  it("shows uploaded photos, which the API returns as paths on its own origin", () => {
    expect(listingFromApi(listing).images).toEqual([`${new URL(API_URL).origin}/api/v1/media/listings/a.jpg`])
  })

  it("carries the seller's real rating, their email status and the distance", () => {
    const card = listingFromApi(listing)
    expect(card.seller).toMatchObject({ rating: 4.5, reviews: 2, verified: true })
    expect(card).toMatchObject({ distanceMiles: 1.24, savedCount: 3 })
    expect(distanceLabel(card.distanceMiles)).toBe("1.2 mi")
    expect(distanceLabel(null)).toBe("")
  })
})

describe("hearts", () => {
  it("shows an item the member already saved as saved, so a tap removes it on purpose", async () => {
    const calls = serve({
      "GET /listings/favorites": [{ createdAt: "", listing }],
      [`POST /listings/${listing.id}/favorite`]: { saved: false },
    })
    render(<ListingCard listing={listingFromApi(listing)} />)
    const heart = await screen.findByRole("button", { name: "Remove from saved items: Oak chair" })
    expect(calls.some(call => call.method === "POST")).toBe(false)
    fireEvent.click(heart)
    expect(await screen.findByRole("button", { name: "Save listing: Oak chair" })).toBeTruthy()
  })

  it("puts the heart back when the server refuses", async () => {
    serve({ [`POST /listings/${listing.id}/favorite`]: new Error("down") })
    render(<ListingCard listing={listingFromApi(listing)} />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 0))
    fireEvent.click(screen.getByRole("button", { name: "Save listing: Oak chair" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Save listing: Oak chair" })).toBeTruthy()
  })
})

describe("saved items", () => {
  it("lists a price drop only when the price is lower than on the day it was saved", async () => {
    const dearer = { ...listing, id: "88888888-8888-4888-8888-888888888888", title: "Pine table", priceCents: 9000 }
    serve({
      "GET /listings/favorites": [
        { createdAt: "", listing, priceWhenSavedCents: 6500 },
        { createdAt: "", listing: dearer, priceWhenSavedCents: 8000 },
      ],
    })
    render(<SavedItems onNavigate={() => undefined} />)
    await screen.findByText("Pine table")
    fireEvent.click(screen.getByRole("button", { name: "Price Alerts" }))
    expect(screen.getByText("Oak chair")).toBeTruthy()
    expect(screen.getByText("↓ $25 off")).toBeTruthy()
    expect(screen.queryByText("Pine table")).toBeNull()
  })

  it("keeps saved homes and opens the one that was chosen", async () => {
    const onNavigate = vi.fn()
    serve({ "GET /housing/saved": [{ createdAt: "", housing: home }] })
    render(<SavedItems onNavigate={onNavigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Homes" }))
    fireEvent.click(await screen.findByRole("button", { name: "Sunny one bedroom" }))
    expect(onNavigate).toHaveBeenCalledWith("housing", `open=${home.id}`)
  })
})

describe("homes", () => {
  it("opens the full description, and sends a tour request as a message", async () => {
    const onNavigate = vi.fn()
    const calls = serve({
      "GET /housing": [home],
      "POST /conversations": { conversation: { id: "conv-1" }, message: {}, reused: false },
    })
    render(<Housing viewerId={me} onNavigate={onNavigate} />)
    fireEvent.click(await screen.findByRole("button", { name: "Sunny one bedroom" }))
    const dialog = screen.getByRole("dialog", { name: "Sunny one bedroom" })
    expect(within(dialog).getByText("Top floor with morning light.")).toBeTruthy()

    fireEvent.click(within(dialog).getByRole("button", { name: "Ask for a tour" }))
    fireEvent.click(screen.getByRole("button", { name: "Send tour request" }))
    expect(screen.getByText("Choose a day from today on.")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-05-04" } })
    fireEvent.click(screen.getByRole("button", { name: "Send tour request" }))
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith("messages", "conv-1"))
    const sent = calls.find(call => call.path === "/conversations" && call.method === "POST")?.body
    expect(sent).toMatchObject({ participantId: neighbor })
    expect(sent?.body).toContain("Monday, May 4")
  })

  it("lets an owner change and remove their own home, and nobody else's", async () => {
    const mine = { ...home, owner: person(me, "Ada") }
    const calls = serve({
      "GET /housing": [mine, { ...home, id: "99999999-9999-4999-8999-999999999999", title: "Not mine" }],
      [`PATCH /housing/${home.id}`]: mine,
      [`DELETE /housing/${home.id}`]: { id: home.id, status: "ARCHIVED" },
    })
    render(<Housing viewerId={me} onNavigate={() => undefined} />)
    expect(await screen.findAllByRole("button", { name: "Edit" })).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "1400" } })
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    expect(await screen.findByText("Your changes are saved.")).toBeTruthy()
    expect(calls.find(call => call.method === "PATCH")?.body).toMatchObject({ priceCents: 140000, priceUnit: "/mo" })

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }))
    fireEvent.click(screen.getByRole("button", { name: "Remove this home" }))
    expect(calls.some(call => call.method === "DELETE")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }))
    expect(await screen.findByText("Your home was removed.")).toBeTruthy()
    expect(calls.some(call => call.method === "DELETE")).toBe(true)
  })
})

describe("services and jobs", () => {
  it("opens a linked service with its description", async () => {
    serve({ "GET /services": [], [`GET /services/${service.id}`]: service })
    render(<Services query={`open=${service.id}`} viewerId={me} onNavigate={() => undefined} />)
    expect(await screen.findByText("Every corner of a two bedroom home.")).toBeTruthy()
  })

  it("offers the person who posted a job an edit, not an application", async () => {
    serve({ "GET /jobs": [job] })
    render(<Jobs viewerId={me} onNavigate={() => undefined} />)
    expect(await screen.findByRole("button", { name: "Edit your job" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /apply now/i })).toBeNull()
  })
})

describe("community", () => {
  it("remembers the member's own reaction and lets them edit their post", async () => {
    const calls = serve({
      "GET /community/posts": [post],
      "GET /community/reactions/mine": [{ postId: post.id, emoji: "👍" }],
      [`PATCH /community/posts/${post.id}`]: post,
    })
    render(<Community viewerId={me} />)
    const like = await screen.findByRole("button", { name: "Like: Street trees" })
    expect(like.getAttribute("aria-pressed")).toBe("true")
    expect(screen.queryByRole("button", { name: "Report: Street trees" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Edit: Street trees" }))
    const dialog = screen.getByRole("dialog", { name: "Edit your post" })
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Spring trees" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }))
    await waitFor(() =>
      expect(calls.find(call => call.method === "PATCH")?.body).toMatchObject({ title: "Spring trees" }),
    )
  })
})

describe("filters", () => {
  it("can be opened on a phone, and send the seller filters", async () => {
    const calls = serve({ "GET /listings/search": { items: [], total: 0, limit: 24, offset: 0 } })
    render(<Explore onNavigate={() => undefined} />)
    const toggle = screen.getByRole("button", { name: "Filters" })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(toggle)
    expect(screen.getByRole("button", { name: "Hide filters" }).getAttribute("aria-expanded")).toBe("true")
    fireEvent.change(screen.getByLabelText("Seller rating"), { target: { value: "4" } })
    fireEvent.click(screen.getByLabelText("Email-confirmed sellers"))
    await waitFor(() =>
      expect(calls.some(call => /minSellerRating=4/.test(call.path) && /emailVerifiedSeller=true/.test(call.path))).toBe(true),
    )
  })
})

describe("confirming an email", () => {
  it("sends a new link instead of leaving the page", async () => {
    const calls = serve({ "POST /auth/resend-verification": { sent: true } })
    render(<VerifyEmail token={null} onDone={() => undefined} />)
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }))
    expect(await screen.findByText("We sent a new link to your email address.")).toBeTruthy()
    expect(calls.some(call => call.path === "/auth/resend-verification")).toBe(true)
  })
})
