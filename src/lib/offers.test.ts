import { describe, expect, it } from "vitest"
import { acceptLabel, isViewersTurn, theirTerms, type Negotiation } from "./offers"

const counter = (fromUserId: string, amountCents: number) => ({
  id: `${fromUserId}-${amountCents}`,
  offerId: "offer-1",
  fromUserId,
  amountCents,
  message: "How about this?",
  createdAt: "2026-12-01T10:00:00.000Z",
})

const offer = (counterOffers: Negotiation["counterOffers"] = [], status = "COUNTERED"): Negotiation => ({
  status,
  amountCents: 6000,
  message: "I have one.",
  counterOffers,
})

describe("offer negotiation", () => {
  it("lets only the requester accept the opening offer", () => {
    const opening = offer([], "PENDING")
    expect(theirTerms(opening, "requester", "requester")?.amountCents).toBe(6000)
    expect(theirTerms(opening, "offerer", "requester")).toBeNull()
    expect(isViewersTurn(opening, "requester", "requester")).toBe(true)
    expect(isViewersTurn(opening, "offerer", "requester")).toBe(false)
  })

  it("agrees to the other person's latest amount, never the viewer's own", () => {
    const row = offer([counter("requester", 4500), counter("offerer", 5500), counter("requester", 5000)])
    expect(theirTerms(row, "offerer", "requester")?.amountCents).toBe(5000)
    expect(theirTerms(row, "requester", "requester")?.amountCents).toBe(5500)
    expect(isViewersTurn(row, "offerer", "requester")).toBe(true)
    expect(isViewersTurn(row, "requester", "requester")).toBe(false)
  })

  it("has nothing to accept once the offer is settled", () => {
    expect(theirTerms(offer([counter("requester", 4500)], "DECLINED"), "offerer", "requester")).toBeNull()
  })

  it("puts the amount on the button", () => {
    expect(acceptLabel({ amountCents: 4500, message: "", countered: true })).toBe("Accept $45")
    expect(acceptLabel({ amountCents: null, message: "", countered: false })).toBe("Accept")
  })
})
