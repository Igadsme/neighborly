import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RealtimeHandlers } from "../lib/realtime"
import Messages from "./Messages"
import { storeSession } from "../api/session"

/**
 * The inbox: how conversations open, and what a realtime event does to it.
 */

const realtime = vi.hoisted(() => ({
  handlers: [] as unknown[],
  subscribed: 0,
  disconnected: 0,
}))

vi.mock("../lib/realtime", () => ({
  subscribeRealtime: (handlers: unknown) => {
    realtime.subscribed += 1
    realtime.handlers = [handlers]
    return { disconnect: () => (realtime.disconnected += 1) }
  },
}))

const live = () => realtime.handlers[0] as Required<RealtimeHandlers>

function person(userId: string, firstName: string) {
  return { userId, lastReadAt: null, user: { id: userId, profile: { firstName } } }
}

function conversation(id: string, otherId: string, name: string, body: string) {
  return {
    id,
    updatedAt: "2026-12-01T10:00:00.000Z",
    unreadCount: 1,
    participants: [person("me", "Alice"), person(otherId, name)],
    messages: [
      { id: `${id}-m1`, conversationId: id, senderId: otherId, body, createdAt: "2026-12-01T10:00:00.000Z" },
    ],
  }
}

let calls: string[] = []
let thread: Array<{ id: string; senderId: string; body: string; createdAt: string }> = []

const loads = () => calls.filter(call => call === "GET /conversations").length
const row = (name: RegExp) =>
  screen
    .queryAllByRole("button", { name })
    .find(button => button.hasAttribute("data-conversation")) as HTMLButtonElement

beforeEach(() => {
  calls = []
  thread = []
  realtime.subscribed = 0
  realtime.disconnected = 0
  storeSession("test-token", "user-1")
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^.*\/api\/v1/, "")
    const method = init?.method ?? "GET"
    calls.push(`${method} ${path}`)
    const body = (() => {
      if (path === "/users/me") return { id: "me", email: "a@example.com" }
      if (path === "/transactions") return []
      if (path === "/conversations") {
        return [
          conversation("c1", "ben", "Ben", "Hello from Ben"),
          conversation("c2", "cara", "Cara", "Hello from Cara"),
        ]
      }
      if (path.includes("/messages/more")) return { hasMore: !path.includes("before=") }
      if (method === "POST" && path.endsWith("/messages")) {
        const sent = { id: "sent-1", senderId: "me", body: "On my way", createdAt: new Date().toISOString() }
        thread = [sent]
        return sent
      }
      if (path.includes("/messages")) return thread
      return {}
    })()
    return new Response(JSON.stringify(body), {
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

describe("opening a conversation", () => {
  it("uses real buttons, and moves focus into the conversation and back", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })

    // A <button> is what makes Tab, Enter and Space work. These rows used to
    // be <div>s that only a mouse could open.
    const cara = row(/Cara/)
    expect(cara.tagName).toBe("BUTTON")
    fireEvent.click(cara)

    const pane = await screen.findByRole("region", { name: "Conversation with Cara" })
    await waitFor(() => expect(document.activeElement).toBe(pane))
    expect(row(/Cara/).getAttribute("aria-current")).toBe("true")

    fireEvent.click(screen.getByRole("button", { name: "Back to conversations" }))
    await waitFor(() => expect(document.activeElement).toBe(row(/Cara/)))
    expect(screen.queryByRole("region", { name: /^Conversation/ })).toBeNull()
  })

  it("does not jump back to the linked conversation when the inbox refreshes", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })
    fireEvent.click(row(/Cara/))
    await screen.findByRole("region", { name: "Conversation with Cara" })

    const before = loads()
    act(() => live().onReconnect())
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(screen.getByRole("region", { name: "Conversation with Cara" })).toBeTruthy()
  })
})

describe("realtime events", () => {
  it("fetches again when a message arrives", async () => {
    render(<Messages conversationId="c1" />)
    const pane = await screen.findByRole("region", { name: "Conversation with Ben" })
    thread = [{ id: "m9", senderId: "ben", body: "Are you free?", createdAt: new Date().toISOString() }]
    act(() => live().onUnread({ conversationId: "c1", unreadCount: 1 }))
    expect(await within(pane).findByText("Are you free?")).toBeTruthy()
  })

  it("does not fetch again when the server confirms its own read", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })
    await waitFor(() => expect(calls).toContain("PATCH /conversations/c1/read"))
    const before = calls.length
    // Loading marks the conversation read, and the server answers with this.
    // Reloading here sent hundreds of requests a second.
    act(() => live().onUnread({ conversationId: "c1", unreadCount: 0 }))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(calls.length).toBe(before)
  })

  it("keeps one subscription across refreshes and conversations", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })
    fireEvent.click(row(/Cara/))
    act(() => live().onReconnect())
    await waitFor(() => expect(loads()).toBe(2))
    // Dropping the last subscription closes the socket, and reconnecting
    // asks for another refresh.
    expect(realtime.subscribed).toBe(1)
    expect(realtime.disconnected).toBe(0)
  })

  it("refreshes when the other person moves the exchange", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })
    const before = loads()
    act(() => live().onNotification({ type: "transaction_updated" }))
    await waitFor(() => expect(loads()).toBe(before + 1))
  })

  it("offers earlier messages only when there are some", async () => {
    thread = [{ id: "m1", senderId: "ben", body: "First ever message", createdAt: new Date().toISOString() }]
    render(<Messages conversationId="c1" />)
    await screen.findByText("First ever message")
    await waitFor(() => expect(calls.some(call => call.includes("/messages/more?before=m1"))).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).toBeNull()
  })

  it("shows a sent message once", async () => {
    render(<Messages conversationId="c1" />)
    const pane = await screen.findByRole("region", { name: "Conversation with Ben" })
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "On my way" } })
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))
    act(() => live().onReconnect())
    await within(pane).findByText("On my way")
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(within(pane).getAllByText("On my way")).toHaveLength(1)
  })
})

describe("finding a conversation", () => {
  it("searches names and message text, and filters to unread", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })
    const search = screen.getByPlaceholderText("Search by name or message...")
    fireEvent.change(search, { target: { value: "from cara" } })
    expect(row(/Cara/)).toBeTruthy()
    expect(row(/Ben/)).toBeUndefined()
    fireEvent.change(search, { target: { value: "nobody" } })
    expect(row(/Cara/)).toBeUndefined()
    fireEvent.change(search, { target: { value: "" } })
    // Ben's conversation is open, so only Cara's is still unread.
    fireEvent.click(screen.getByRole("button", { name: /^unread/i }))
    await waitFor(() => expect(row(/Ben/)).toBeUndefined())
    expect(row(/Cara/)).toBeTruthy()
  })
})

describe("talking about payment", () => {
  it("warns before sending but never blocks the message", async () => {
    render(<Messages conversationId="c1" />)
    await screen.findByRole("region", { name: "Conversation with Ben" })
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Can I pay by Zelle?" } })
    expect(screen.getByText("Before you pay")).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/scam detect|AI |protected payment/i)
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))
    await waitFor(() => expect(calls).toContain("POST /conversations/c1/messages"))
  })
})
