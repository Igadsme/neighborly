import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ApiTransaction } from "../../api/types"
import ExchangePanel from "./ExchangePanel"

let sent: Array<{ path: string; body: Record<string, unknown> }> = []
let answer: { status: number; body: unknown } = { status: 200, body: {} }
const onChanged = vi.fn()

function exchange(status: string, extra: Record<string, unknown> = {}): ApiTransaction {
  return {
    id: "t1",
    status,
    conversationId: "c1",
    updatedAt: "2026-12-01T10:00:00.000Z",
    participants: [
      { userId: "me", completionConfirmedAt: null },
      { userId: "ben", completionConfirmedAt: null, user: { id: "ben", profile: { firstName: "Ben" } } },
    ],
    appointments: [],
    reviewedByMe: false,
    ...extra,
  } as unknown as ApiTransaction
}

const show = (transaction: ApiTransaction) =>
  render(<ExchangePanel transaction={transaction} userId="me" onChanged={onChanged} />)
const buttons = () => screen.queryAllByRole("button").map(button => button.textContent)
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(() => {
  sent = []
  answer = { status: 200, body: {} }
  onChanged.mockClear()
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      path: String(input).replace(/^.*\/api\/v1/, ""),
      body: JSON.parse(String(init?.body ?? "{}")),
    })
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { "Content-Type": "application/json" },
    })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ExchangePanel", () => {
  it("offers only the steps the server accepts from each status", () => {
    const expected: Record<string, string[]> = {
      ACCEPTED: ["Schedule meetup", "Cancel exchange", "Report a problem"],
      SCHEDULED: ["Start exchange", "Change time", "Cancel exchange", "Report a problem"],
      IN_PROGRESS: ["Mark complete", "Report a problem"],
      COMPLETED: ["Write review"],
      CANCELLED: [],
      DISPUTED: [],
      REFUNDED: [],
    }
    for (const [status, names] of Object.entries(expected)) {
      show(exchange(status))
      expect(buttons(), status).toEqual(names)
      cleanup()
    }
  })

  it("schedules a meetup, and refuses a time that has passed", async () => {
    show(exchange("ACCEPTED"))
    press("Schedule meetup")
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2020-01-01T10:00" } })
    press("Save meetup")
    expect(screen.getByRole("alert").textContent).toContain("in the future")
    expect(sent).toEqual([])

    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2099-01-01T10:00" } })
    fireEvent.change(screen.getByLabelText("Meeting place (optional)"), { target: { value: " Library " } })
    press("Save meetup")
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(sent).toEqual([
      {
        path: "/transactions/t1/status",
        body: {
          status: "SCHEDULED",
          startsAt: new Date("2099-01-01T10:00").toISOString(),
          locationNote: "Library",
        },
      },
    ])
  })

  it("moves a scheduled meetup, starting from the current one", async () => {
    show(exchange("SCHEDULED", { appointments: [{ id: "a1", startsAt: "2099-01-01T10:00:00.000Z", locationNote: "Library" }] }))
    press("Change time")
    expect((screen.getByLabelText("Meeting place (optional)") as HTMLInputElement).value).toBe("Library")
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: "2099-02-01T10:00" } })
    press("Save new time")
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: "/transactions/t1/appointment",
          body: { startsAt: new Date("2099-02-01T10:00").toISOString(), locationNote: "Library" },
        },
      ]),
    )
  })

  it("shows the item and says a cancelled listing opens again", () => {
    show(exchange("ACCEPTED", { listingOffer: { id: "o1", amountCents: 4000, listing: { id: "l1", title: "Oak chair" } } }))
    expect(screen.getByText(/Oak chair · \$40/)).toBeTruthy()
    press("Cancel exchange")
    expect(screen.getByText(/listing becomes available again/)).toBeTruthy()
  })

  it("shows what staff decided", () => {
    show(exchange("CANCELLED", { milestones: [{ fromStatus: "DISPUTED", toStatus: "CANCELLED", note: "The chair goes back." }] }))
    expect(screen.getByText(/The chair goes back\./)).toBeTruthy()
  })

  it("waits for the other person after one confirms", () => {
    const at = "2026-12-01T10:00:00.000Z"
    show(exchange("IN_PROGRESS", {
      participants: [
        { userId: "me", completionConfirmedAt: at },
        { userId: "ben", completionConfirmedAt: null, user: { id: "ben", profile: { firstName: "Ben" } } },
      ],
    }))
    expect(screen.getByRole("status").textContent).toContain("Waiting for Ben to confirm")
    expect(buttons()).toEqual(["Report a problem"])
  })

  it("asks before cancelling", async () => {
    show(exchange("SCHEDULED"))
    press("Cancel exchange")
    press("Keep exchange")
    expect(sent).toEqual([])
    press("Cancel exchange")
    press("Yes, cancel it")
    await waitFor(() => expect(sent).toEqual([{ path: "/transactions/t1/status", body: { status: "CANCELLED" } }]))
  })

  it("needs a description before it reports a problem", async () => {
    show(exchange("IN_PROGRESS"))
    press("Report a problem")
    press("Send to staff")
    expect(screen.getByRole("alert").textContent).toContain("Describe the problem")
    expect(sent).toEqual([])
    fireEvent.change(screen.getByLabelText("What went wrong?"), { target: { value: "The item was broken." } })
    press("Send to staff")
    await waitFor(() =>
      expect(sent[0]?.body).toEqual({ status: "DISPUTED", note: "The item was broken." }),
    )
  })

  it("shows the server's refusal and refetches, instead of pretending it worked", async () => {
    answer = { status: 409, body: { message: "This exchange was already cancelled" } }
    show(exchange("SCHEDULED"))
    press("Start exchange")
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(onChanged).toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Start exchange" })).toBeTruthy()
  })

  it("sends a review of the other person, then stops asking", async () => {
    answer = { status: 201, body: { id: "r1", publicationNote: "Thanks. It appears once Ben reviews too." } }
    show(exchange("COMPLETED"))
    fireEvent.change(screen.getByLabelText("Rating"), { target: { value: "4" } })
    fireEvent.change(screen.getByLabelText("What was it like?"), { target: { value: "Quick and friendly." } })
    press("Write review")
    expect(await screen.findByText(/appears once Ben reviews too/)).toBeTruthy()
    expect(sent[0]).toEqual({
      path: "/reviews",
      body: { transactionId: "t1", subjectId: "ben", rating: 4, body: "Quick and friendly." },
    })
    expect(buttons()).toEqual([])
    cleanup()
    show(exchange("COMPLETED", { reviewedByMe: true }))
    expect(buttons()).toEqual([])
  })
})
