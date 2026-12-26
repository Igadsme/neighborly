import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parsePath, pathFor } from "../lib/paths"
import { notificationPath } from "../lib/routes"
import EventComposer from "./community/EventComposer"
import Applicants from "./jobs/Applicants"
import ListingOffers, { centsFrom, OfferDialog } from "./marketplace/ListingOffers"
import AppealForm from "./passport/AppealForm"
import ExchangeDisputes from "./safety/ExchangeDisputes"
import Quotes from "./services/Quotes"

/** Answers by "METHOD /path"; anything unlisted is an empty object. */
let answers: Record<string, unknown> = {}
let sent: Array<{ call: string; body: unknown }> = []
const navigate = vi.fn()

const person = (id: string, firstName: string) => ({ id, profile: { firstName, neighborhood: "Inman Park" } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(() => {
  answers = {}
  sent = []
  navigate.mockClear()
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const call = `${method} ${String(input).replace(/^.*\/api\/v1/, "")}`
    if (method !== "GET") sent.push({ call, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return new Response(JSON.stringify(answers[call] ?? {}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("addresses", () => {
  it.each(["exchange-disputes", "job-applicants", "service-quotes"])("opens %s from its own link", page => {
    expect(parsePath(pathFor(page)!).page).toBe(page)
  })

  it("opens the right screen from a notification", () => {
    expect(notificationPath("/jobs/applicants")).toBe("/jobs/applicants")
    expect(notificationPath("/services/quotes")).toBe("/services/quotes")
  })
})

describe("offers on a listing", () => {
  const offer = (extra: object = {}) => ({
    id: "o1",
    listingId: "l1",
    buyerId: "ben",
    amountCents: 4000,
    proposedById: "ben",
    status: "PENDING",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    buyer: person("ben", "Ben"),
    listing: { id: "l1", title: "Oak chair", priceCents: 5000, status: "PUBLISHED", sellerId: "sue", seller: person("sue", "Sue") },
    revisions: [{ id: "r1", fromUserId: "ben", amountCents: 4000, message: "Can pick up today", createdAt: "2026-12-01T10:00:00.000Z" }],
    transaction: null,
    ...extra,
  })
  const show = (viewerId: string) =>
    render(<ListingOffers listingId="l1" viewerId={viewerId} refreshKey={0} onChanged={() => undefined} onNavigate={navigate} />)

  it.each([
    ["45", 4500],
    ["$1,200.50", 120050],
    ["0", 0],
    ["", null],
    ["-5", null],
    ["4.555", null],
    ["abc", null],
  ])("reads %p as cents", (text, cents) => {
    expect(centsFrom(text)).toBe(cents)
  })

  it("lets the seller accept the price on screen", async () => {
    answers["GET /listings/l1/offers"] = [offer()]
    show("sue")
    expect(await screen.findByText("Offer from Ben")).toBeTruthy()
    press("Accept $40")
    await waitFor(() => expect(sent).toEqual([{ call: "POST /listing-offers/o1/accept", body: { amountCents: 4000 } }]))
  })

  it("does not let anyone accept a price they proposed", async () => {
    answers["GET /listings/l1/offers"] = [offer()]
    show("ben")
    expect(await screen.findByText("Waiting for Sue to answer.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Accept/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy()
  })

  it("sends a counter price in cents, and refuses text", async () => {
    answers["GET /listings/l1/offers"] = [offer()]
    show("sue")
    await screen.findByText("Offer from Ben")
    press("Counter")
    fireEvent.change(screen.getByLabelText("New price in dollars"), { target: { value: "lots" } })
    press("Send price")
    expect(screen.getByRole("alert").textContent).toContain("in dollars")
    expect(sent).toEqual([])
    fireEvent.change(screen.getByLabelText("New price in dollars"), { target: { value: "45.50" } })
    press("Send price")
    await waitFor(() => expect(sent).toEqual([{ call: "POST /listing-offers/o1/counter", body: { amountCents: 4550 } }]))
  })

  it("opens the exchange once accepted", async () => {
    answers["GET /listings/l1/offers"] = [
      offer({ status: "ACCEPTED", transaction: { id: "t1", conversationId: "c1", status: "ACCEPTED" } }),
    ]
    show("ben")
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }))
    expect(navigate).toHaveBeenCalledWith("messages", "c1")
  })

  it("asks to reserve at the asking price", async () => {
    const onSent = vi.fn()
    render(
      <OfferDialog mode="reserve" listing={{ id: "l1", title: "Oak chair", priceCents: 5000 }} onClose={() => undefined} onSent={onSent} />,
    )
    expect(screen.getByText(/seller has to accept/)).toBeTruthy()
    press("Ask to reserve")
    await waitFor(() => expect(onSent).toHaveBeenCalled())
    expect(sent).toEqual([{ call: "POST /listings/l1/offers", body: { amountCents: 5000 } }])
  })
})

describe("employer and provider screens", () => {
  it("lists applicants with what they wrote", async () => {
    answers["GET /jobs/mine"] = [
      {
        id: "j1",
        title: "Barista",
        company: "Corner Cafe",
        status: "PUBLISHED",
        createdAt: "2026-12-01T10:00:00.000Z",
        applications: [{ id: "a1", message: "I live nearby.", createdAt: "2026-12-01T10:00:00.000Z", applicant: person("ben", "Ben") }],
      },
    ]
    answers["POST /conversations"] = { conversation: { id: "c1" } }
    render(<Applicants onNavigate={navigate} />)
    const job = within(await screen.findByRole("region", { name: "Barista" }))
    expect(job.getByText("I live nearby.")).toBeTruthy()
    press("View passport")
    expect(navigate).toHaveBeenCalledWith("passport", "ben")
    press("Message")
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("messages", "c1"))
  })

  it("accepts a quote request with a price", async () => {
    answers["GET /services/mine"] = [
      {
        id: "s1",
        title: "Deep clean",
        status: "PUBLISHED",
        quotes: [
          { id: "q1", serviceId: "s1", notes: "Two bedrooms", status: "PENDING", createdAt: "2026-12-01T10:00:00.000Z", requester: person("ben", "Ben") },
        ],
      },
    ]
    answers["GET /services/quotes/mine"] = []
    render(<Quotes onNavigate={navigate} />)
    expect(await screen.findByText("Two bedrooms")).toBeTruthy()
    press("Accept")
    fireEvent.change(screen.getByLabelText("Your price in dollars (optional)"), { target: { value: "125" } })
    press("Confirm")
    await waitFor(() => expect(sent).toEqual([{ call: "POST /services/quotes/q1/accept", body: { priceCents: 12500 } }]))
  })

  it("opens on sent requests for someone who offers no service", async () => {
    answers["GET /services/mine"] = []
    answers["GET /services/quotes/mine"] = []
    render(<Quotes onNavigate={navigate} />)
    expect(await screen.findByText("You have not asked for a quote yet.")).toBeTruthy()
  })
})

describe("creating an event", () => {
  it("sends the start time and the labels people read", async () => {
    answers["GET /neighborhoods"] = [{ name: "Inman Park", latitude: 33.76, longitude: -84.35 }]
    answers["GET /users/me"] = { id: "me", profile: { neighborhood: "Inman Park" } }
    const onCreated = vi.fn()
    render(<EventComposer onClose={() => undefined} onCreated={onCreated} />)
    await waitFor(() => expect((screen.getByLabelText("Neighborhood") as HTMLSelectElement).value).toBe("Inman Park"))
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Porch concert" } })
    press("Publish event")
    expect(screen.getByRole("alert").textContent).toContain("in the future")
    expect(sent).toEqual([])
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2099-01-03T16:00" } })
    press("Publish event")
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    expect(sent).toEqual([
      {
        call: "POST /community/events",
        body: {
          title: "Porch concert",
          neighborhood: "Inman Park",
          city: "Atlanta",
          startsAt: new Date("2099-01-03T16:00").toISOString(),
          dateLabel: "Sat, Jan 3",
          timeLabel: "4:00 PM",
        },
      },
    ])
  })
})

describe("asking staff, and staff answering", () => {
  it("files an appeal with a reason", async () => {
    const onFiled = vi.fn()
    render(<AppealForm subjectType="REVIEW" subjectId="r1" onFiled={onFiled} />)
    press("Appeal this decision")
    press("Send appeal")
    expect(screen.getByRole("alert")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Why should a moderator look again?"), { target: { value: "It is accurate and polite." } })
    press("Send appeal")
    await waitFor(() => expect(onFiled).toHaveBeenCalled())
    expect(sent[0]).toEqual({
      call: "POST /passport/appeals",
      body: { subjectType: "REVIEW", subjectId: "r1", reason: "It is accurate and polite." },
    })
  })

  it("needs an outcome and a reason before closing a dispute", async () => {
    answers["GET /transactions/disputes"] = [
      {
        id: "t1",
        title: "Oak chair",
        amountCents: 4000,
        source: "listing",
        participants: [
          { userId: "ben", role: "buyer", user: person("ben", "Ben"), completionConfirmedAt: null },
          { userId: "sue", role: "seller", user: person("sue", "Sue"), completionConfirmedAt: null },
        ],
        appointment: null,
        reportedById: "ben",
        reportedAt: "2026-12-01T10:00:00.000Z",
        statusBefore: "IN_PROGRESS",
        reason: "The chair is broken.",
      },
    ]
    answers["GET /borrow/disputes/staff"] = []
    render(<ExchangeDisputes onNavigate={navigate} />)
    expect(await screen.findByText(/The chair is broken\./)).toBeTruthy()
    press("Decide")
    press("Close exchange")
    expect(screen.getByRole("alert").textContent).toContain("Choose how")
    fireEvent.click(screen.getByLabelText(/Cancel it/))
    press("Close exchange")
    expect(screen.getByRole("alert").textContent).toContain("Explain the decision")
    expect(sent).toEqual([])
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "The chair goes back." } })
    press("Close exchange")
    await waitFor(() =>
      expect(sent).toEqual([
        { call: "PATCH /transactions/t1/status", body: { status: "CANCELLED", note: "The chair goes back." } },
      ]),
    )
  })
})
