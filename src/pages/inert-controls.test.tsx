import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import ListingDetail from "./ListingDetail"
import MapDiscovery from "./MapDiscovery"
import SavedItems from "./SavedItems"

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

const favorite = {
  listing: {
    id: "fav-1",
    title: "Oak chair",
    description: "Solid oak dining chair from a neighbor.",
    priceCents: 4500,
    condition: "Good",
    neighborhood: "Inman Park",
    city: "Atlanta",
    createdAt: "2026-09-01T00:00:00.000Z",
    category: { name: "Furniture" },
    seller: { id: "seller-1", profile: { displayName: "Ada L", firstName: "Ada" } },
    images: [],
  },
}

/**
 * Controls that did nothing, or only said "coming soon", are gone. These keep
 * them from coming back without something behind them.
 */
describe("controls without a feature behind them", () => {
  it("does not offer map location or safe spots, and focuses filters", async () => {
    route(() => json({ items: [], total: 0, limit: 100, offset: 0 }))
    render(<MapDiscovery onNavigate={() => undefined} />)
    expect(await screen.findByText("No listings match.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /locate me/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /safe spots/i })).toBeNull()
    expect(screen.queryByRole("option", { name: "Sort: Closest first" })).toBeNull()
    expect(screen.queryByText("Within 5 miles of Inman Park")).toBeNull()
    expect(screen.queryByRole("option", { name: "Sort: Most popular" })).toBeNull()
    expect(screen.getByRole("combobox", { name: "Sort listings" })).toBeTruthy()

    const filters = document.getElementById("map-filter-chips")
    expect(filters).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Focus map filters" }))
    expect(document.activeElement).toBe(filters)
  })

  it("offers no collections or price alerts and compares only saved API fields", async () => {
    route((url) => {
      if (url.includes("/favorites")) return json([favorite])
      if (url.includes("/saved-searches")) return json([])
      return json([])
    })
    render(<SavedItems onNavigate={() => undefined} />)
    fireEvent.click(await screen.findByRole("button", { name: "Compare" }))
    expect(screen.queryByRole("button", { name: /new collection/i })).toBeNull()
    expect(screen.queryByRole("button", { name: "Price Alerts" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Compare →" }))
    const region = screen.getByRole("region", { name: "Saved listing comparison" })
    expect(region.textContent).toContain("Oak chair")
    expect(region.textContent).toContain("$45")
    expect(region.textContent).toContain("Good")
    expect(region.textContent).toContain("Inman Park")
    expect(region.textContent).not.toContain("$100 off")
  })

  it("reopens a saved search with the filters it was saved with", async () => {
    route((url) => {
      if (url.includes("/favorites")) return json([])
      if (url.includes("/saved-searches")) {
        return json([
          {
            id: "s1",
            query: "oak desk",
            filters: { neighborhood: "Midtown", condition: "like_new", maxPriceCents: 15000 },
            createdAt: "2026-09-01T00:00:00.000Z",
            updatedAt: "2026-09-01T00:00:00.000Z",
          },
        ])
      }
      return json([])
    })
    const onNavigate = vi.fn()
    render(<SavedItems onNavigate={onNavigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Saved Searches" }))
    fireEvent.click(await screen.findByRole("button", { name: "View results →" }))
    expect(onNavigate).toHaveBeenCalledWith("explore", "q=oak+desk&neighborhood=Midtown&condition=like_new&max=150")
  })

  it("shows no summary, video, protection or statistics the product does not have", async () => {
    const id = "44444444-4444-4444-8444-444444444444"
    route((url) => {
      if (url.includes(`/listings/${id}`)) {
        return json({
          id,
          title: "Oak chair",
          description: "Solid oak dining chair from a neighbor.",
          priceCents: 4500,
          condition: "Good",
          neighborhood: "Inman Park",
          city: "Atlanta",
          createdAt: "2026-09-01T00:00:00.000Z",
          seller: { id: "22222222-2222-4222-8222-222222222222", profile: { displayName: "Ada L" } },
          images: [],
        })
      }
      if (url.includes("/listings")) return json({ items: [], total: 0, limit: 8, offset: 0 })
      return json([])
    })
    render(<ListingDetail listingId={id} onNavigate={() => undefined} />)
    expect(await screen.findByRole("heading", { name: "Oak chair" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /video/i })).toBeNull()
    expect(document.body.textContent).not.toMatch(/AI Summary|buyer protection|\d views|\d saves|Publix|or best offer/i)
    const offer = screen.getAllByRole("button", { name: /make an offer/i })[0]
    expect((offer as HTMLButtonElement).disabled).toBe(true)
    expect(offer.textContent).toMatch(/coming soon/i)
  })
})
