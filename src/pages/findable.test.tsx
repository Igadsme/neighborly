import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Explore from "./Explore"
import Housing from "./Housing"
import { storeSession } from "../api/session"

/**
 * Milestone 23: the main search covers every kind of post, and long lists can
 * be read to the end instead of stopping silently.
 */
const owner = {
  id: "owner-1",
  profile: { displayName: "Ada L", firstName: "Ada", neighborhood: "Inman Park", city: "Atlanta" },
}

function home(n: number) {
  return {
    id: `h${n}`,
    title: `Home number ${n}`,
    description: "Bright apartment.",
    type: "Apartment",
    listingType: "rent",
    priceCents: 150000,
    beds: 1,
    baths: 1,
    sqft: 700,
    neighborhood: "Decatur",
    available: "Now",
    lease: "12 months",
    pets: false,
    furnished: false,
    utilities: "",
    verified: false,
    createdAt: "2026-09-22T12:00:00.000Z",
    owner,
    images: [],
  }
}

let urls: string[] = []
function route(handler: (url: string) => unknown) {
  urls = []
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      return Promise.resolve(
        new Response(JSON.stringify(handler(url) ?? []), { status: 200, headers: { "Content-Type": "application/json" } }),
      )
    }),
  )
}

beforeEach(() => storeSession("test-token", "user-1"))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("lists that load to the end", () => {
  it("shows more homes on request instead of stopping at the first page", async () => {
    route(url => {
      if (!/\/housing\?/.test(url)) return []
      const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0)
      return offset === 0 ? Array.from({ length: 24 }, (_, i) => home(i + 1)) : [home(25), home(26)]
    })
    render(<Housing onNavigate={() => undefined} />)
    expect(await screen.findByText("Home number 24")).toBeTruthy()
    expect(screen.queryByText("Home number 25")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Show more homes" }))
    expect(await screen.findByText("Home number 26")).toBeTruthy()
    expect(urls.some(url => /offset=24/.test(url))).toBe(true)
    // A short page means the list has ended, so the button goes away.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show more homes" })).toBeNull())
  })
})

describe("the main search", () => {
  it("lists homes, services and other posts beside items for sale, and opens the one chosen", async () => {
    route(url => {
      if (url.includes("/categories")) return [{ id: "c1", name: "Furniture", slug: "furniture" }]
      if (url.includes("/listings/search")) return { items: [], total: 0, limit: 24, offset: 0 }
      if (/\/search\?/.test(url))
        return {
          items: [
            { kind: "housing", id: "h9", title: "Bookcase loft", snippet: "Built-in oak bookcases.", neighborhood: "Midtown", city: "Atlanta", priceCents: 150000, createdAt: "2026-09-22T12:00:00.000Z" },
            { kind: "service", id: "s9", title: "Oak bookcase repair", snippet: null, neighborhood: null, city: "Atlanta", priceCents: 6000, createdAt: "2026-09-22T12:00:00.000Z" },
          ],
          total: 2,
          counts: { housing: 1, service: 1 },
          limit: 12,
          offset: 0,
        }
      return []
    })
    const onNavigate = vi.fn()
    render(<Explore onNavigate={onNavigate} />)
    fireEvent.change(screen.getByLabelText("Search listings"), { target: { value: "bookcses oak" } })
    fireEvent.keyDown(screen.getByLabelText("Search listings"), { key: "Enter" })

    const also = await screen.findByRole("region", { name: "Also on Neighborly" })
    expect(await within(also).findByText("Bookcase loft")).toBeTruthy()
    expect(within(also).getByText("Oak bookcase repair")).toBeTruthy()
    expect(within(also).getByText("1 home · 1 service")).toBeTruthy()
    const searched = urls.find(url => /\/search\?/.test(url))!
    expect(new URL(searched).searchParams.get("q")).toBe("bookcses oak")

    fireEvent.click(within(also).getByRole("button", { name: /Bookcase loft/ }))
    expect(onNavigate).toHaveBeenCalledWith("housing", "open=h9")
  })
})
