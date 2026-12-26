import type { ApiCounterOffer } from "../api/types"
import { dollars } from "./view"

export interface Negotiation {
  status: string
  amountCents?: number | null
  message: string
  counterOffers?: ApiCounterOffer[]
}

export interface OfferTerms {
  amountCents: number | null
  message: string
  /** False when these are the terms the offer started with. */
  countered: boolean
}

export function isOpenOffer(status: string) {
  return status === "PENDING" || status === "COUNTERED"
}

/**
 * What the viewer would be agreeing to by accepting: the last thing the other
 * person proposed. An offerer has nothing to accept until the requester
 * counters. The API applies the same rule.
 */
export function theirTerms(offer: Negotiation, viewerId: string, requesterId: string): OfferTerms | null {
  if (!isOpenOffer(offer.status)) return null
  const theirs = (offer.counterOffers ?? []).filter((counter) => counter.fromUserId !== viewerId).at(-1)
  if (theirs) return { amountCents: theirs.amountCents ?? null, message: theirs.message, countered: true }
  if (viewerId !== requesterId) return null
  return { amountCents: offer.amountCents ?? null, message: offer.message, countered: false }
}

/** Whether the other person spoke last, so the next move is the viewer's. */
export function isViewersTurn(offer: Negotiation, viewerId: string, requesterId: string) {
  if (!isOpenOffer(offer.status)) return false
  const latest = offer.counterOffers?.at(-1)
  return latest ? latest.fromUserId !== viewerId : viewerId === requesterId
}

export function acceptLabel(terms: OfferTerms) {
  return terms.amountCents == null ? "Accept" : `Accept $${dollars(terms.amountCents)}`
}
