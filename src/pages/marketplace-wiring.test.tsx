import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Categories from "./Categories"
import CreateListing from "./CreateListing"
import Dashboard from "./Dashboard"
import Landing from "./Landing"
import { storeSession } from "../api/session"

const categoryId = "11111111-1111-4111-8111-111111111111"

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

beforeEach(() => {
  storeSession("test-token", "user-1")
})

async function fillDetails(title = "Standing desk", description = "Works well, one scratch on top.") {
  fireEvent.click(screen.getByRole("button", { name: /Item for Sale/ }))
  fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: title } })
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: description } })
  fireEvent.change(screen.getByLabelText("Price"), { target: { value: "480" } })
  await screen.findByRole("option", { name: "Furniture" })
}

/** From the details step, through photos and preview, to publishing. */
async function publishFromDetails() {
  fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
  fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
  fireEvent.click(screen.getByRole("button", { name: "Continue to publish →" }))
  const publishButton = await screen.findByRole("button", { name: /Publish now/ })
  await waitFor(() => expect((publishButton as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(publishButton)
}

describe("Create listing", () => {
  it("starts empty and publishes what the seller typed", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = []
    route((url, init) => {
      calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined })
      if (url.includes("/categories")) {
        return json([{ id: categoryId, name: "Furniture", slug: "furniture", listingCount: 2 }])
      }
      return json({ id: "listing-1", title: "My Herman Miller Standing Desk" })
    })
    render(<CreateListing onNavigate={() => undefined} />)
    fireEvent.click(screen.getByRole("button", { name: /Item for Sale/ }))
    fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("")
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("")
    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe("")
    // No review, price analysis or boost that nothing performs.
    expect(document.body.textContent).not.toMatch(/\bAI\b|similar items|3x|boost/i)
    fireEvent.click(screen.getByRole("button", { name: "← Back" }))
    await fillDetails()
    fireEvent.change(screen.getByLabelText("Neighborhood"), { target: { value: "Grant Park" } })
    await publishFromDetails()
    expect(await screen.findByText("Listing published!")).toBeTruthy()
    const publish = calls.find((call) => call.method === "POST" && call.url.endsWith("/listings"))
    expect(publish?.body).toContain(categoryId)
    expect(publish?.body).toContain('"priceCents":48000')
    expect(publish?.body).toContain('"condition":"good"')
    expect(publish?.body).toContain('"neighborhood":"Grant Park"')
    expect(publish?.body).toContain('"shippingAvailable":false')
    expect(calls.some((call) => call.url.includes("/requests"))).toBe(false)
  })

  it("sends shipping when the Shipping option is selected", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = []
    route((url, init) => {
      calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined })
      if (url.includes("/categories")) {
        return json([{ id: categoryId, name: "Furniture", slug: "furniture", listingCount: 2 }])
      }
      return json({ id: "listing-1", title: "My Herman Miller Standing Desk" })
    })
    render(<CreateListing onNavigate={() => undefined} />)
    await fillDetails()
    fireEvent.click(screen.getByRole("button", { name: /Shipping/ }))
    await publishFromDetails()
    expect(await screen.findByText("Listing published!")).toBeTruthy()
    const publish = calls.find((call) => call.method === "POST" && call.url.endsWith("/listings"))
    expect(publish?.body).toContain('"shippingAvailable":true')
  })

  it("posts a free item at zero", async () => {
    const bodies: string[] = []
    route((url, init) => {
      if (init?.method === "POST" && typeof init.body === "string") bodies.push(init.body)
      if (url.includes("/categories")) return json([{ id: categoryId, name: "Furniture", slug: "furniture", listingCount: 2 }])
      return json({ id: "listing-1" })
    })
    render(<CreateListing onNavigate={() => undefined} />)
    await fillDetails()
    fireEvent.click(screen.getByRole("checkbox", { name: "Free item" }))
    await publishFromDetails()
    expect(await screen.findByText("Listing published!")).toBeTruthy()
    expect(bodies[0]).toContain('"priceCents":0')
  })

  it("sends homes, jobs, events and lost and found posts to their own forms", async () => {
    route((url) => json(url.includes("/categories") ? [{ id: categoryId, name: "Furniture", slug: "furniture" }] : {}))
    const navigate = vi.fn()
    render(<CreateListing onNavigate={navigate} />)
    for (const [name, page, id] of [
      [/Housing/, "create-marketplace", "housing"],
      [/Job or Gig/, "create-marketplace", "jobs"],
      // Each opens its own form there, not just the feed.
      [/Event/, "community", "tab=events&new=event"],
      [/Lost & Found/, "community", "tab=lost_found&new=lost_found"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name }))
      fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
      expect(navigate).toHaveBeenLastCalledWith(page, id)
    }
  })

  it("saves a draft and blocks a short title", async () => {
    const calls: Array<{ url: string; method?: string }> = []
    const navigate = vi.fn()
    route((url, init) => {
      calls.push({ url, method: init?.method })
      if (url.includes("/categories")) {
        return json([{ id: categoryId, name: "Furniture", slug: "furniture", listingCount: 1 }])
      }
      return json({ id: "draft-1", status: "DRAFT" })
    })
    render(<CreateListing onNavigate={navigate} />)
    await fillDetails()
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("home"))
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/listings/drafts"))).toBe(true)

    cleanup()
    calls.length = 0
    render(<CreateListing onNavigate={navigate} />)
    await fillDetails("ab")
    fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
    expect(await screen.findByText("Add a title of 3 to 140 characters.")).toBeTruthy()
    expect(screen.getByLabelText("Title")).toBeTruthy()
    expect(calls.some((call) => call.method === "POST")).toBe(false)
  })

  it("creates a draft for the first photo, then publishes that same draft", async () => {
    const draftId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    const calls: Array<{ url: string; method?: string }> = []
    const sent: Array<{ url: string }> = []
    class FakeXhr {
      upload = { onprogress: null as (() => void) | null }
      status = 201
      responseText = "{}"
      withCredentials = false
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      url = ""
      open(_method: string, url: string) {
        this.url = url
      }
      setRequestHeader() {}
      send() {
        sent.push({ url: this.url })
        setTimeout(() => this.onload?.(), 0)
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr)
    route((url, init) => {
      calls.push({ url, method: init?.method })
      if (url.includes("/categories")) {
        return json([{ id: categoryId, name: "Furniture", slug: "furniture", listingCount: 2 }])
      }
      if (url.includes("/listings/storage-status")) return json({ configured: true })
      if (url.includes("/listings/drafts")) {
        return json({ id: draftId, title: "My Herman Miller Standing Desk", status: "DRAFT", images: [] })
      }
      if (url.includes(`/listings/${draftId}/manage`)) {
        return json({
          id: draftId,
          images: [{ id: "img-1", objectKey: "a.png", sortOrder: 0, url: "/api/v1/media/x" }],
        })
      }
      if (url.includes(`/listings/${draftId}`)) {
        return json({ id: draftId, title: "My Herman Miller Standing Desk", status: "PUBLISHED" })
      }
      return json({ id: "listing-1" })
    })

    render(<CreateListing onNavigate={() => undefined} />)
    await fillDetails()
    fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
    await waitFor(() => {
      expect(calls.some((call) => call.url.includes("/categories"))).toBe(true)
      expect(calls.some((call) => call.url.includes("/listings/storage-status"))).toBe(true)
    })
    const input = document.getElementById("listing-image-input") as HTMLInputElement
    await waitFor(() => expect(input.disabled).toBe(false))

    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "photo.png", { type: "image/png" })
    fireEvent.change(input, { target: { files: [file] } })
    expect(screen.getByText(/The first JPEG, PNG or WebP saves a draft/)).toBeTruthy()
    expect(await screen.findByAltText("Listing photo 1")).toBeTruthy()
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toContain(`/listings/${draftId}/images`)
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/listings/drafts"))).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Continue →" }))
    fireEvent.click(screen.getByRole("button", { name: "Continue to publish →" }))
    const publishButton = await screen.findByRole("button", { name: /Publish now/ })
    await waitFor(() => expect((publishButton as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(publishButton)
    expect(await screen.findByText("Listing published!")).toBeTruthy()
    expect(calls.some((call) => call.method === "PATCH" && call.url.endsWith(`/listings/${draftId}`))).toBe(true)
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/listings/${draftId}/publish`))).toBe(true)
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/listings"))).toBe(false)
  })
})

const featuredId = "33333333-3333-4333-8333-333333333333"

function publishedListing(id: string, title: string) {
  return {
    id,
    title,
    description: "A published listing from the neighborhood.",
    priceCents: 12000,
    condition: "Good",
    neighborhood: "Inman Park",
    city: "Atlanta",
    category: { name: "Furniture" },
    seller: {
      id: "44444444-4444-4444-8444-444444444444",
      profile: { firstName: "Ada", lastName: "Lovelace" },
    },
  }
}

describe("Categories", () => {
  it("shows published counts for categories the API knows", async () => {
    route((url) => {
      if (url.includes("/listings")) return json({ items: [], total: 0, limit: 24, offset: 0 })
      expect(url).toContain("/categories")
      return json([
        { id: categoryId, name: "Vehicles", slug: "vehicles", listingCount: 4 },
        { id: "22222222-2222-4222-8222-222222222222", name: "Jobs", slug: "jobs", listingCount: 0 },
      ])
    })
    render(<Categories onNavigate={() => undefined} />)
    expect(screen.getByText("Loading categories…")).toBeTruthy()
    expect(await screen.findByText("4 listings")).toBeTruthy()
    // Homes, jobs and services are counted nowhere, so they claim no number.
    expect(screen.getByRole("button", { name: /Housing/ }).textContent).not.toMatch(/\d/)
    expect(document.body.textContent).not.toMatch(/2,847|near you|trending|trusted sellers/i)
    expect(screen.getByText("Browse by category")).toBeTruthy()
  })

  it("shows empty and error states without dropping the grid", async () => {
    route(() => json([]))
    const { unmount } = render(<Categories onNavigate={() => undefined} />)
    expect(await screen.findByText("No categories yet.")).toBeTruthy()
    expect(screen.getByText("Housing")).toBeTruthy()
    unmount()

    route(() => json({ message: "Unauthorized" }, 401))
    render(<Categories onNavigate={() => undefined} />)
    const alerts = await screen.findAllByText("Sign in to continue.")
    expect(alerts.length).toBe(2)
    expect(screen.getAllByText("Services").length).toBeGreaterThan(0)
  })

  it("loads the featured strip from published listings", async () => {
    const calls: Array<{ url: string; auth: string | null }> = []
    const navigate = vi.fn()
    const rows = [
      publishedListing(featuredId, "Oak dining table"),
      publishedListing("55555555-5555-4555-8555-555555555555", "Second chair"),
      publishedListing("66666666-6666-4666-8666-666666666666", "Third lamp"),
      publishedListing("77777777-7777-4777-8777-777777777777", "Fourth rug"),
      publishedListing("88888888-8888-4888-8888-888888888888", "Fifth vase"),
      publishedListing("99999999-9999-4999-8999-999999999999", "Sixth stool"),
      publishedListing("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Seventh extra"),
    ]
    route((url, init) => {
      const headers = init?.headers
      calls.push({
        url,
        auth: headers instanceof Headers ? headers.get("Authorization") : null,
      })
      if (url.includes("/listings")) {
        // The server does the paging, so the mock honors the requested limit
        // rather than relying on the page to slice client-side.
        const limit = Number(new URL(url, "http://x").searchParams.get("limit") ?? rows.length)
        const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0)
        return json({ items: rows.slice(offset, offset + limit), total: rows.length, limit, offset })
      }
      return json([{ id: categoryId, name: "Housing", slug: "housing", listingCount: 4 }])
    })
    render(<Categories onNavigate={navigate} />)
    expect(screen.getByText("Loading listings…")).toBeTruthy()
    expect(await screen.findByText("Oak dining table")).toBeTruthy()
    expect(screen.getByText("Sixth stool")).toBeTruthy()
    expect(screen.queryByText("Seventh extra")).toBeNull()
    expect(screen.queryByText("West Elm Mid-Century Modern Sofa — Excellent Condition")).toBeNull()
    expect(screen.getByText("Latest listings")).toBeTruthy()
    fireEvent.click(screen.getByText("Oak dining table"))
    expect(navigate).toHaveBeenCalledWith("listing", featuredId)
    const listCall = calls.find((call) => call.url.includes("status=PUBLISHED"))
    expect(listCall?.url).toContain("status=PUBLISHED")
    expect(listCall?.url).toContain("limit=6")
    expect(listCall?.auth).toBe("Bearer test-token")
  })

  it("opens Explore on the category or neighborhood that was clicked", async () => {
    route((url) =>
      url.includes("/listings")
        ? json({ items: [], total: 0, limit: 24, offset: 0 })
        : json([{ id: categoryId, name: "Vehicles", slug: "vehicles", listingCount: 1 }]),
    )
    const navigate = vi.fn()
    render(<Categories onNavigate={navigate} />)
    await screen.findByText("1 listing")
    fireEvent.click(screen.getByRole("button", { name: /Cars, motorcycles/ }))
    expect(navigate).toHaveBeenLastCalledWith("explore", "category=Vehicles")
    fireEvent.click(screen.getByRole("button", { name: /Candler Park/ }))
    expect(navigate).toHaveBeenLastCalledWith("explore", "neighborhood=Candler+Park")
  })

  it("shows an empty featured strip when no published listings come back", async () => {
    route((url) => {
      if (url.includes("/listings")) return json({ items: [], total: 0, limit: 24, offset: 0 })
      return json([{ id: categoryId, name: "Vehicles", slug: "vehicles", listingCount: 1 }])
    })
    render(<Categories onNavigate={() => undefined} />)
    expect(await screen.findByText("No listings yet.")).toBeTruthy()
    expect(screen.getByText("1 listing")).toBeTruthy()
    expect(screen.getByText("Browse by neighborhood")).toBeTruthy()
    expect(screen.queryByText("West Elm Mid-Century Modern Sofa — Excellent Condition")).toBeNull()
  })

  it("keeps the grid when the featured list fails", async () => {
    route((url) => {
      if (url.includes("/listings")) return Promise.reject(new Error("offline"))
      return json([{ id: categoryId, name: "Vehicles", slug: "vehicles", listingCount: 2 }])
    })
    const { unmount } = render(<Categories onNavigate={() => undefined} />)
    expect(await screen.findByText("Listings could not be loaded.")).toBeTruthy()
    expect(screen.getByText("2 listings")).toBeTruthy()
    expect(screen.queryByText("West Elm Mid-Century Modern Sofa — Excellent Condition")).toBeNull()
    unmount()

    route((url) => {
      if (url.includes("/listings")) return json({ message: "Unauthorized" }, 401)
      return json([{ id: categoryId, name: "Services", slug: "services", listingCount: 3 }])
    })
    render(<Categories onNavigate={() => undefined} />)
    expect(await screen.findByText("Sign in to continue.")).toBeTruthy()
    expect(screen.getAllByText("Services").length).toBeGreaterThan(0)
  })
})

describe("Landing", () => {
  it("opens sign-in for prototype jumps and still logs in", async () => {
    const navigate = vi.fn()
    const onSignIn = vi.fn()
    const calls: string[] = []
    route((url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`)
      return json({ user: { id: "user-1", email: "ada@example.com" }, accessToken: "token" })
    })
    render(<Landing onNavigate={navigate} onSignIn={onSignIn} />)
    fireEvent.click(screen.getAllByRole("button", { name: "Browse" })[0])
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Close sign in" }))
    fireEvent.click(screen.getByRole("button", { name: "Post a Listing" }))
    const dialog = screen.getByRole("dialog")
    // Queried by label rather than placeholder: the fields now carry real
    // <label> elements, which is what a screen reader actually announces.
    fireEvent.change(within(dialog).getByLabelText("Email address"), { target: { value: "ada@example.com" } })
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "long-enough-password" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(onSignIn).toHaveBeenCalled())
    expect(calls.some((call) => call.includes("/auth/login"))).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Get started" }))
    expect(navigate).toHaveBeenCalledWith("onboarding")
  })
})

describe("Dashboard offers", () => {
  it("loads the caller-scoped offers endpoint", async () => {
    const calls: string[] = []
    route((url) => {
      calls.push(url)
      if (url.includes("/users/me")) {
        return json({ id: "user-1", email: "ada@example.com", profile: { firstName: "Ada", neighborhood: "Inman Park" } })
      }
      return json([])
    })
    render(<Dashboard onNavigate={() => undefined} />)
    expect(await screen.findByText("No offers yet")).toBeTruthy()
    expect(calls.some((url) => url.includes("/requests/offers?scope=all"))).toBe(true)
    expect(calls.some((url) => /\/requests\/[0-9a-f-]{36}$/i.test(url))).toBe(false)
  })
})
