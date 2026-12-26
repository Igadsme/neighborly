import { useCallback, useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import type { ApiListingOffer } from "../../api/types"
import { Alert, Field, inputClass } from "../../components/account-ui"
import { dollars, firstName, personName, relativeTime } from "../../lib/view"

const solid =
  "min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1B4332] disabled:opacity-50"
const outline =
  "min-h-9 rounded-xl border border-[#D8DED8] bg-white px-4 py-2 text-sm font-semibold text-[#1B2A4A] transition-colors hover:bg-[#F4F6F2] disabled:opacity-50"

const isOpen = (offer: ApiListingOffer) => offer.status === "PENDING" || offer.status === "COUNTERED"

function price(cents: number | null | undefined) {
  if (cents == null) return "no price"
  return cents === 0 ? "free" : `$${dollars(cents)}`
}

/** Whole cents from what someone typed, or null when it is not an amount. */
export function centsFrom(text: string) {
  const value = text.trim().replace(/^\$/, "").replace(/,/g, "")
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null
  return Math.round(Number(value) * 100)
}

function statusLabel(offer: ApiListingOffer) {
  switch (offer.status) {
    case "ACCEPTED":
      return "Accepted"
    case "REJECTED":
      return "Declined"
    case "WITHDRAWN":
      return "Withdrawn"
    case "EXPIRED":
      return "Closed"
    default:
      return "Open"
  }
}

/**
 * Makes an offer on a listing. "Reserve" is the same request at the asking
 * price: either way the seller has to accept before the item is held.
 */
export function OfferDialog({
  mode,
  listing,
  onClose,
  onSent,
}: {
  mode: "offer" | "reserve"
  listing: { id: string; title: string; priceCents: number | null }
  onClose: () => void
  onSent: () => void
}) {
  const priced = Boolean(listing.priceCents)
  const [amount, setAmount] = useState(
    mode === "reserve" && listing.priceCents ? String(listing.priceCents / 100) : "",
  )
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const cents = centsFrom(amount)
    if (cents === null && (priced || amount.trim())) {
      setError("Enter an amount in dollars, such as 45 or 45.50.")
      return
    }
    setBusy(true)
    setError("")
    try {
      await api.listingOffers.create(listing.id, {
        ...(cents === null ? {} : { amountCents: cents }),
        ...(message.trim() ? { message: message.trim() } : {}),
      })
      onSent()
    } catch (cause) {
      setError(readStatus(cause, "Your offer could not be sent."))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 backdrop-blur-sm md:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="offer-dialog-title"
        className="w-full max-w-md animate-fade-in-up rounded-3xl bg-white p-6"
      >
        <h2 id="offer-dialog-title" className="font-display text-lg font-semibold text-[#1B2A4A]">
          {mode === "reserve" ? "Reserve this item" : "Make an offer"}
        </h2>
        <p className="mb-4 mt-1 text-sm text-[#5C6E8A]">
          {listing.title} · asking {price(listing.priceCents)}. The seller has to accept before it is held for you.
        </p>
        <form className="space-y-4" onSubmit={submit} noValidate>
          <Field id="offer-amount" label={priced ? "Your price in dollars" : "Your price in dollars (optional)"}>
            <input
              id="offer-amount"
              inputMode="decimal"
              autoFocus
              value={amount}
              onChange={event => setAmount(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          <Field id="offer-message" label="Message to the seller (optional)">
            <textarea
              id="offer-message"
              rows={3}
              maxLength={1000}
              value={message}
              onChange={event => setMessage(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={solid} disabled={busy}>
              {busy ? "Sending…" : mode === "reserve" ? "Ask to reserve" : "Send offer"}
            </button>
            <button type="button" className={outline} disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function OfferCard({
  offer,
  viewerId,
  onChanged,
  onNavigate,
}: {
  offer: ApiListingOffer
  viewerId: string
  onChanged: () => Promise<void>
  onNavigate: (page: "messages", id?: string) => void
}) {
  const [countering, setCountering] = useState(false)
  const [amount, setAmount] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const selling = offer.listing.sellerId === viewerId
  const other = selling ? offer.buyer : offer.listing.seller
  const mine = offer.proposedById === viewerId
  const conversationId = offer.transaction?.conversationId

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError("")
    try {
      await action()
      setCountering(false)
    } catch (cause) {
      setError(readStatus(cause, "That change could not be saved."))
    } finally {
      // Refetched after a failure too: the usual cause is that the other
      // person acted first.
      await onChanged()
      setBusy(false)
    }
  }

  function submitCounter(event: React.FormEvent) {
    event.preventDefault()
    const cents = centsFrom(amount)
    if (cents === null) {
      setError("Enter an amount in dollars, such as 45 or 45.50.")
      return
    }
    void run(() => api.listingOffers.counter(offer.id, { amountCents: cents }))
  }

  return (
    <li className="rounded-2xl border border-[#E8E6DF] bg-white p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-[#1B2A4A]">
          {selling ? `Offer from ${personName(other)}` : "Your offer"}
        </p>
        <span className="text-xs text-[#5C6E8A]">{statusLabel(offer)}</span>
      </div>
      <ol className="mt-2 space-y-1 text-sm text-[#5C6E8A]">
        {offer.revisions.map(revision => (
          <li key={revision.id}>
            <span className="font-medium text-[#1B2A4A]">
              {revision.fromUserId === viewerId ? "You" : firstName(other)}
            </span>{" "}
            proposed {price(revision.amountCents)} · {relativeTime(revision.createdAt)}
            {revision.message && <span className="block text-[#1B2A4A]">“{revision.message}”</span>}
          </li>
        ))}
      </ol>
      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {isOpen(offer) && offer.listing.status !== "PUBLISHED" && (
        <p className="mt-2 text-sm text-[#5C6E8A]">This listing is not taking offers right now.</p>
      )}
      {isOpen(offer) && offer.listing.status === "PUBLISHED" && mine && !countering && (
        <p className="mt-2 text-sm text-[#5C6E8A]">Waiting for {firstName(other)} to answer.</p>
      )}
      {isOpen(offer) && !countering && (
        <div className="mt-3 flex flex-wrap gap-2">
          {offer.listing.status === "PUBLISHED" && !mine && (
            <button
              type="button"
              className={solid}
              disabled={busy}
              onClick={() => void run(() => api.listingOffers.accept(offer.id, offer.amountCents))}
            >
              {offer.amountCents == null ? "Accept" : `Accept ${price(offer.amountCents)}`}
            </button>
          )}
          {offer.listing.status === "PUBLISHED" && (
            <button type="button" className={outline} disabled={busy} onClick={() => setCountering(true)}>
              {mine ? "Change price" : "Counter"}
            </button>
          )}
          <button
            type="button"
            className={outline}
            disabled={busy}
            onClick={() => void run(() => api.listingOffers.close(offer.id))}
          >
            {selling ? "Decline" : "Withdraw"}
          </button>
        </div>
      )}
      {isOpen(offer) && countering && (
        <form className="mt-3 space-y-3" onSubmit={submitCounter} noValidate>
          <Field id={`counter-${offer.id}`} label="New price in dollars">
            <input
              id={`counter-${offer.id}`}
              inputMode="decimal"
              autoFocus
              value={amount}
              onChange={event => setAmount(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={solid} disabled={busy}>
              Send price
            </button>
            <button type="button" className={outline} disabled={busy} onClick={() => setCountering(false)}>
              Back
            </button>
          </div>
        </form>
      )}
      {offer.status === "ACCEPTED" && conversationId && (
        <button
          type="button"
          className={`${solid} mt-3`}
          onClick={() => onNavigate("messages", conversationId)}
        >
          Open exchange
        </button>
      )}
    </li>
  )
}

/** Offers on one listing: every one for the seller, their own for a buyer. */
export default function ListingOffers({
  listingId,
  viewerId,
  refreshKey,
  onChanged,
  onNavigate,
}: {
  listingId: string
  viewerId: string
  /** Changes when an offer was just sent, so the list picks it up. */
  refreshKey: number
  /** The listing may now be reserved or available again. */
  onChanged: () => void
  onNavigate: (page: "messages", id?: string) => void
}) {
  const [offers, setOffers] = useState<ApiListingOffer[]>([])
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    try {
      setOffers(await api.listingOffers.forListing(listingId))
      setError("")
    } catch (cause) {
      setError(readStatus(cause, "Offers could not be loaded."))
    }
  }, [listingId])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  if (!error && offers.length === 0) return null
  return (
    <section aria-label="Offers" className="mb-6">
      <h2 className="mb-3 font-display text-lg font-semibold text-[#1B2A4A]">Offers</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <ul className="space-y-3">
        {offers.map(offer => (
          <OfferCard
            key={offer.id}
            offer={offer}
            viewerId={viewerId}
            onNavigate={onNavigate}
            onChanged={async () => {
              await load()
              onChanged()
            }}
          />
        ))}
      </ul>
    </section>
  )
}

/** Every listing offer the member made or received, for the dashboard. */
export function MyListingOffers({ onNavigate }: { onNavigate: (page: "listing", id?: string) => void }) {
  const [offers, setOffers] = useState<ApiListingOffer[] | null>(null)
  const [viewerId, setViewerId] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    Promise.all([api.listingOffers.mine(), api.auth.me()])
      .then(([rows, me]) => {
        if (!active) return
        setOffers(rows)
        setViewerId(me.id)
      })
      .catch((cause: unknown) => {
        if (active) setError(readStatus(cause, "Offers on listings could not be loaded."))
      })
    return () => {
      active = false
    }
  }, [])

  return (
    <section aria-label="Offers on listings" className="mt-8">
      <h2 className="mb-3 font-display text-lg font-semibold text-[#1B2A4A]">Offers on listings</h2>
      {error && <Alert tone="error">{error}</Alert>}
      {!error && offers === null && <p className="text-sm text-[#5C6E8A]">Loading offers on listings…</p>}
      {offers?.length === 0 && (
        <p className="text-sm text-[#5C6E8A]">Offers you make or receive on listings show up here.</p>
      )}
      <ul className="space-y-3">
        {offers?.map(offer => {
          const selling = offer.listing.sellerId === viewerId
          return (
            <li
              key={offer.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E8E6DF] bg-white p-4"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#1B2A4A]">{offer.listing.title}</p>
                <p className="text-xs text-[#5C6E8A]">
                  {selling ? `From ${personName(offer.buyer)}` : `To ${personName(offer.listing.seller)}`} ·{" "}
                  {price(offer.amountCents)} ·{" "}
                  {!isOpen(offer)
                    ? statusLabel(offer)
                    : offer.proposedById === viewerId
                      ? "Waiting for them"
                      : "Waiting for you"}
                </p>
              </div>
              <button type="button" className={outline} onClick={() => onNavigate("listing", offer.listing.id)}>
                View offer
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
