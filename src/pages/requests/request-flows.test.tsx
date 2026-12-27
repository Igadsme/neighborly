import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import RequestDetail from "./RequestDetail"
import RequestFeed from "./RequestFeed"
import RequestForm from "./RequestForm"
import MyRequests from "./MyRequests"
import { storeSession } from "../../api/session"

const requestId = "11111111-1111-4111-8111-111111111111"

function requestRow(id: string, title: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title,
    description: "Looking for something useful nearby",
    status: "PUBLISHED",
    mode: "BUY",
    budgetCents: 20000,
    createdAt: "2026-10-01T00:00:00.000Z",
    offers: [],
    category: { id: "cat-1", name: "Furniture", slug: "furniture" },
    requester: { id: "user-1", profile: { firstName: "Ada", lastName: "L" } },
    ...overrides,
  }
}

let calls: Array<{ method: string; url: string; body: unknown }> = []
let routes: Array<{ test: RegExp; handler: (url: string, init?: RequestInit) => unknown }> = []

function route(pattern: RegExp, handler: (url: string, init?: RequestInit) => unknown) {
  routes.push({ test: pattern, handler })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

beforeEach(() => {
  calls = []
  routes = []
  storeSession("test-token", "user-1")
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      method: init?.method ?? "GET",
      url,
      body: init?.body && typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    })
    const match = routes.find(entry => entry.test.test(url))
    if (!match) return json({ message: `unmocked ${url}` }, 501)
    // Awaited so a handler can hold the request open, which is how the
    // duplicate-submission test observes an in-flight submit.
    const body = await match.handler(url, init)
    if (body instanceof Response) return body
    if (typeof (body as { status?: unknown })?.status === "number") {
      const envelope = body as { status: number; body?: unknown }
      return json(envelope.body ?? {}, envelope.status)
    }
    return json(body ?? {})
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("RequestFeed", () => {
  it("queries the server rather than filtering a page in the browser", async () => {
    route(/\/requests\?/, url => {
      const params = new URL(url, "http://x").searchParams
      const limit = Number(params.get("limit") ?? 24)
      const offset = Number(params.get("offset") ?? 0)
      const all = [
        requestRow("r1", "Oak desk"),
        requestRow("r2", "Bicycle"),
        requestRow("r3", "Childcare"),
      ]
      return { items: all.slice(offset, offset + limit), total: all.length, limit, offset }
    })
    render(<RequestFeed onNavigate={() => undefined} />)

    expect(await screen.findByText("Oak desk")).toBeTruthy()
    // The count comes from the server, not from the rendered page length.
    expect(screen.getByText("3")).toBeTruthy()
    const call = calls.at(-1)!
    expect(call.url).toContain("limit=12")
    expect(call.url).toContain("openOnly=true")
  })

  it("sends the search term as a query parameter only when submitted", async () => {
    route(/\/requests\?/, () => ({ items: [], total: 0, limit: 12, offset: 0 }))
    render(<RequestFeed onNavigate={() => undefined} />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))

    const input = screen.getByLabelText("Search requests")
    fireEvent.change(input, { target: { value: "desk" } })
    expect(calls.every(call => !call.url.includes("query="))).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Search" }))
    await waitFor(() => expect(calls.at(-1)!.url).toContain("query=desk"))
  })

  it("pages through results with the server, not by slicing", async () => {
    const all = Array.from({ length: 13 }, (_, index) =>
      requestRow(`r${index}`, `Request ${index}`),
    )
    route(/\/requests\?/, url => {
      const params = new URL(url, "http://x").searchParams
      const limit = Number(params.get("limit") ?? 12)
      const offset = Number(params.get("offset") ?? 0)
      return { items: all.slice(offset, offset + limit), total: all.length, limit, offset }
    })
    render(<RequestFeed onNavigate={() => undefined} />)
    await screen.findByText("Request 0")

    expect(screen.getByText("Page 1 of 2")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(await screen.findByText("Request 12")).toBeTruthy()
    // Paging changes the query, so the second page is a different request.
    expect(calls.at(-1)!.url).toContain("offset=12")
  })

  it("shows an empty state rather than a blank page", async () => {
    route(/\/requests\?/, () => ({ items: [], total: 0, limit: 12, offset: 0 }))
    render(<RequestFeed onNavigate={() => undefined} />)
    expect(await screen.findByText(/no requests match those filters/i)).toBeTruthy()
  })

  it("surfaces a load error", async () => {
    route(/\/requests\?/, () => ({ status: 500, body: { message: "Server exploded" } }))
    render(<RequestFeed onNavigate={() => undefined} />)
    expect(await screen.findByRole("alert")).toBeTruthy()
  })
})

describe("RequestForm", () => {
  const categories = [{ id: "cat-1", name: "Furniture" }]

  it("blocks a submit before any API call when the title is too short", async () => {
    route(/\/requests$/, () => requestRow(requestId, "x"))
    render(<RequestForm categories={categories} onDone={() => undefined} onNavigate={() => undefined} />)

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "ab" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "long enough here" } })
    fireEvent.click(screen.getByRole("button", { name: "Post request" }))

    expect(await screen.findByText(/at least 3 characters/i)).toBeTruthy()
    expect(calls.some(call => call.method === "POST")).toBe(false)
  })

  it("posts a valid request with the budget and structured requirements", async () => {
    route(/\/requests$/, () => requestRow(requestId, "Oak desk"))
    const onDone = vi.fn()
    render(<RequestForm categories={categories} onDone={onDone} onNavigate={() => undefined} />)

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Oak desk" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Solid wood desk" } })
    fireEvent.change(screen.getByLabelText("Up to ($)"), { target: { value: "250" } })
    fireEvent.change(screen.getByLabelText("At least ($)"), { target: { value: "50" } })
    fireEvent.change(screen.getByLabelText("Neighborhood"), { target: { value: "Inman Park" } })
    fireEvent.change(screen.getByLabelText("How many?"), { target: { value: "2" } })
    fireEvent.click(screen.getByRole("button", { name: "Post request" }))

    await waitFor(() => expect(onDone).toHaveBeenCalled())
    const post = calls.find(call => call.method === "POST")!
    expect(post.url).toContain("/requests")
    expect(post.body).toMatchObject({
      title: "Oak desk",
      budgetCents: 25000,
      minBudgetCents: 5000,
      neighborhood: "Inman Park",
      categoryId: "cat-1",
      publish: true,
    })
    expect((post.body as { requirements: { quantity: number } }).requirements.quantity).toBe(2)
  })

  it("rejects a minimum budget above the maximum before calling the API", async () => {
    route(/\/requests$/, () => requestRow(requestId, "x"))
    render(<RequestForm categories={categories} onDone={() => undefined} onNavigate={() => undefined} />)

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Oak desk" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Solid wood desk" } })
    fireEvent.change(screen.getByLabelText("Up to ($)"), { target: { value: "50" } })
    fireEvent.change(screen.getByLabelText("At least ($)"), { target: { value: "500" } })
    fireEvent.click(screen.getByRole("button", { name: "Post request" }))

    expect(await screen.findByText(/cannot be higher/i)).toBeTruthy()
    expect(calls.some(call => call.method === "POST")).toBe(false)
  })

  it("saves a draft without publishing it", async () => {
    route(/\/requests\/drafts/, () => requestRow(requestId, "Draft", { status: "DRAFT" }))
    render(<RequestForm categories={categories} onDone={() => undefined} onNavigate={() => undefined} />)

    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }))
    await waitFor(() => expect(calls.some(call => call.url.includes("/requests/drafts"))).toBe(true))
    const post = calls.find(call => call.url.includes("/drafts"))!
    // The draft endpoint refuses fields it does not know, `publish` included.
    expect(post.body).not.toHaveProperty("publish")
  })

  it("prevents a duplicate submission while the first is in flight", async () => {
    let resolvePost: (value: Response) => void = () => undefined
    route(
      /\/requests$/,
      () =>
        new Promise<Response>(resolve => {
          resolvePost = resolve
        }),
    )
    render(<RequestForm categories={categories} onDone={() => undefined} onNavigate={() => undefined} />)

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Oak desk" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Solid wood desk" } })
    const submit = screen.getByRole("button", { name: "Post request" })
    fireEvent.click(submit)

    // Both the submit and the draft button read "Saving…", so pick the
    // first disabled one and try to fire it again.
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Saving…" }).length).toBeGreaterThan(0)
    )
    for (const button of screen.getAllByRole("button", { name: "Saving…" })) {
      expect((button as HTMLButtonElement).disabled).toBe(true)
      fireEvent.click(button)
    }
    expect(calls.filter(call => call.method === "POST")).toHaveLength(1)

    resolvePost(json(requestRow(requestId, "Oak desk"), 201))
    await waitFor(() => expect(calls.filter(call => call.method === "POST")).toHaveLength(1))
  })
})

describe("MyRequests", () => {
  it("filters by status through the API", async () => {
    route(/\/requests\/mine/, url =>
      url.includes("status=DRAFT")
        ? [requestRow("d1", "Draft item", { status: "DRAFT" })]
        : [requestRow("p1", "Live item")],
    )
    render(<MyRequests onNavigate={() => undefined} />)
    expect(await screen.findByText("Live item")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^Drafts$/ }))
    expect(await screen.findByText("Draft item")).toBeTruthy()
    expect(calls.at(-1)!.url).toContain("status=DRAFT")
  })

  it("shows an empty state", async () => {
    route(/\/requests\/mine/, () => [])
    render(<MyRequests onNavigate={() => undefined} />)
    expect(await screen.findByText(/nothing here yet/i)).toBeTruthy()
  })
})

describe("RequestDetail after its date", () => {
  const pending = {
    id: "o9",
    requestId,
    offererId: "user-2",
    amountCents: 5000,
    message: "Mine is free Saturday",
    status: "PENDING",
    createdAt: "2026-10-02T00:00:00.000Z",
  }
  const yesterday = new Date(Date.now() - 86_400_000).toISOString()

  it("tells a neighbor it no longer takes offers and hides the offer form and changes", async () => {
    route(/\/offers/, () => [pending])
    route(/status-history|\/transactions/, () => [])
    route(/\/requests\//, () => requestRow(requestId, "Oak desk", { deadline: yesterday }))
    render(<RequestDetail requestId={requestId} viewerId="user-2" onNavigate={() => undefined} />)
    expect(await screen.findByText("This request's date has passed, so it is no longer taking offers.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Send offer" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Change offer" })).toBeNull()
    expect(screen.getByRole("button", { name: "Withdraw offer" })).toBeTruthy()
  })

  it("tells the requester they can still accept an offer they have", async () => {
    route(/\/offers/, () => [{ ...pending, offererId: "user-2" }])
    route(/status-history|\/transactions/, () => [])
    route(/\/requests\//, () => requestRow(requestId, "Oak desk", { deadline: yesterday }))
    render(<RequestDetail requestId={requestId} viewerId="user-1" onNavigate={() => undefined} />)
    expect(await screen.findByText(/You can still accept an offer you already have/)).toBeTruthy()
  })
})

describe("RequestDetail for a neighbor", () => {
  const offer = {
    id: "o1",
    requestId,
    offererId: "user-2",
    amountCents: 6000,
    message: "You can have mine",
    status: "ACCEPTED",
    createdAt: "2026-10-02T00:00:00.000Z",
  }

  it("shows an offer form and no owner controls", async () => {
    route(/\/offers/, () => [])
    route(/status-history|\/transactions/, () => [])
    route(/\/requests\//, () => requestRow(requestId, "Oak desk"))
    render(<RequestDetail requestId={requestId} viewerId="user-2" onNavigate={() => undefined} />)
    expect(await screen.findByRole("button", { name: "Send offer" })).toBeTruthy()
    expect(screen.queryByRole("heading", { name: "Manage" })).toBeNull()
  })

  it("links an accepted offer to its conversation", async () => {
    const onNavigate = vi.fn()
    route(/\/offers/, () => [offer])
    route(/status-history/, () => [])
    route(/\/transactions/, () => [{ id: "t1", offerId: "o1", conversationId: "c1", participants: [] }])
    route(/\/requests\//, () => requestRow(requestId, "Oak desk", { status: "FULFILLED" }))
    render(<RequestDetail requestId={requestId} viewerId="user-2" onNavigate={onNavigate} />)
    fireEvent.click(await screen.findByRole("button", { name: "Open conversation" }))
    expect(onNavigate).toHaveBeenCalledWith("messages", "c1")
  })

  it("lets the neighbor change an offer nobody has answered yet", async () => {
    route(/\/requests\/offers\/o1$/, () => offer)
    route(/\/offers/, () => [{ ...offer, status: "PENDING" }])
    route(/status-history|\/transactions/, () => [])
    route(/\/requests\//, () => requestRow(requestId, "Oak desk"))
    render(<RequestDetail requestId={requestId} viewerId="user-2" onNavigate={() => undefined} />)
    fireEvent.click(await screen.findByRole("button", { name: "Change offer" }))
    const form = within(screen.getByRole("form", { name: "Change your offer" }))
    expect((form.getByLabelText("Your amount ($)") as HTMLInputElement).value).toBe("60")
    fireEvent.change(form.getByLabelText("Your amount ($)"), { target: { value: "55" } })
    fireEvent.click(form.getByRole("button", { name: "Save offer" }))
    expect(await screen.findByText("Offer updated.")).toBeTruthy()
    const patch = calls.find(call => call.method === "PATCH")!
    expect(patch.body).toEqual({ amountCents: 5500, message: "You can have mine" })
  })
})

describe("request photos and place names", () => {
  function stubUploads() {
    const sent: string[] = []
    class FakeXhr {
      upload = { onprogress: null }
      status = 200
      responseText = JSON.stringify({ imageKey: "requests/u/x.png", image: "/api/v1/media/requests/u/x.png" })
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      url = ""
      open(_method: string, url: string) {
        this.url = url
      }
      setRequestHeader() {}
      send() {
        sent.push(this.url)
        setTimeout(() => this.onload?.(), 0)
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr)
    return sent
  }

  it("uploads the chosen photo once the request is posted", async () => {
    const sent = stubUploads()
    route(/\/requests$/, () => requestRow(requestId, "Oak desk"))
    const onDone = vi.fn()
    render(<RequestForm categories={[{ id: "cat-1", name: "Furniture" }]} onDone={onDone} onNavigate={() => undefined} />)
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Oak desk" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Solid wood desk" } })
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "desk.png", { type: "image/png" })
    fireEvent.change(screen.getByLabelText("A photo of what you need (optional)"), { target: { files: [file] } })
    fireEvent.click(screen.getByRole("button", { name: "Post request" }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(sent).toEqual([expect.stringContaining(`/requests/${requestId}/photo`)])
  })

  it("shows the area by name and never as map coordinates", async () => {
    route(/\/offers/, () => [])
    route(/status-history|\/transactions/, () => [])
    route(/\/requests\//, () =>
      requestRow(requestId, "Oak desk", {
        neighborhood: null,
        city: "Decatur",
        approximateLocation: { lat: 33.7748, lng: -84.2963 },
        imageKey: "requests/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png",
      }),
    )
    render(<RequestDetail requestId={requestId} viewerId="user-2" onNavigate={() => undefined} />)
    expect(await screen.findByText("Decatur")).toBeTruthy()
    expect(screen.queryByText(/33\.77|84\.29/)).toBeNull()
    const img = screen.getByAltText("Photo for Oak desk") as HTMLImageElement
    expect(img.src).toContain("/api/v1/media/requests/")
  })
})
