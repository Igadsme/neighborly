import { useCallback, useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import type { ApiMyServiceQuote, ApiProviderService } from "../../api/types"
import { Alert, Field, inputClass, ScreenTitle, secondaryButton } from "../../components/account-ui"
import { dollars, personName, relativeTime } from "../../lib/view"
import { centsFrom } from "../marketplace/ListingOffers"

type Tab = "received" | "sent"
type ReceivedQuote = ApiProviderService["quotes"][number]

const solid =
  "min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1B4332] disabled:opacity-50"
const outline =
  "min-h-9 rounded-xl border border-[#D8DED8] bg-white px-4 py-2 text-sm font-semibold text-[#1B2A4A] hover:bg-[#F4F6F2] disabled:opacity-50"

const STATUS: Record<string, string> = { PENDING: "Waiting", ACCEPTED: "Accepted", DECLINED: "Declined" }

function when(quote: { preferredDate?: string | null; preferredTime?: string | null }) {
  return [quote.preferredDate, quote.preferredTime].filter(Boolean).join(" at ")
}

function QuoteFacts({ quote }: { quote: ReceivedQuote | ApiMyServiceQuote }) {
  return (
    <>
      <p className="mt-2 whitespace-pre-wrap text-sm text-[#1B2A4A]">{quote.notes}</p>
      <dl className="mt-2 space-y-1 text-sm text-[#5A6B85]">
        {when(quote) && (
          <div>
            <dt className="inline font-semibold text-[#1B2A4A]">Preferred time: </dt>
            <dd className="inline">{when(quote)}</dd>
          </div>
        )}
        {quote.address && (
          <div>
            <dt className="inline font-semibold text-[#1B2A4A]">Address: </dt>
            <dd className="inline">{quote.address}</dd>
          </div>
        )}
        {quote.priceCents != null && (
          <div>
            <dt className="inline font-semibold text-[#1B2A4A]">Price: </dt>
            <dd className="inline">${dollars(quote.priceCents)}</dd>
          </div>
        )}
      </dl>
    </>
  )
}

/** Quote requests from both sides: what neighbors asked for, and what I asked for. */
export default function Quotes({ onNavigate }: { onNavigate: (page: string, id?: string) => void }) {
  const [tab, setTab] = useState<Tab>("received")
  const [services, setServices] = useState<ApiProviderService[] | null>(null)
  const [sent, setSent] = useState<ApiMyServiceQuote[] | null>(null)
  const [error, setError] = useState("")
  const [accepting, setAccepting] = useState("")
  const [amount, setAmount] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [mine, requested] = await Promise.all([api.services.mine(), api.services.myQuotes()])
    setServices(mine)
    setSent(requested)
    return { mine, requested }
  }, [])

  useEffect(() => {
    load()
      // Someone who offers no service only has requests they sent.
      .then(({ mine }) => setTab(mine.length === 0 ? "sent" : "received"))
      .catch((cause: unknown) => setError(readStatus(cause, "Quote requests could not be loaded.")))
  }, [load])

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError("")
    try {
      await action()
      setAccepting("")
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That change could not be saved."))
    } finally {
      setBusy(false)
    }
  }

  function submitAccept(event: React.FormEvent, quoteId: string) {
    event.preventDefault()
    const cents = centsFrom(amount)
    if (cents === null && amount.trim()) {
      setError("Enter an amount in dollars, such as 120 or 120.50.")
      return
    }
    void run(() => api.services.acceptQuote(quoteId, cents ?? undefined))
  }

  function message(participantId: string, title: string) {
    void run(async () => {
      const result = await api.conversations.create({
        participantId,
        body: `Hi, I'm writing about the quote request for "${title}".`,
      })
      onNavigate("messages", result.conversation.id)
    })
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-6 px-6 py-12 pb-28">
      <ScreenTitle title="Quote requests" subtitle="Requests for your services, and the ones you sent." />
      <nav aria-label="Quote requests" className="flex flex-wrap gap-2">
        {(["received", "sent"] as const).map(entry => (
          <button
            key={entry}
            type="button"
            aria-current={tab === entry ? "page" : undefined}
            onClick={() => setTab(entry)}
            className={
              tab === entry
                ? "rounded-full bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white"
                : "rounded-full border border-[#D8DED8] bg-white px-4 py-2 text-sm text-[#1B2A4A] hover:bg-[#F4F6F2]"
            }
          >
            {entry === "received" ? "Received" : "Sent"}
          </button>
        ))}
      </nav>
      {error && <Alert tone="error">{error}</Alert>}
      {!error && services === null && <Alert tone="info">Loading quote requests…</Alert>}

      {tab === "received" && services && (
        <>
          {services.length === 0 && <Alert tone="info">You do not offer a service yet.</Alert>}
          {services.map(service => (
            <section key={service.id} aria-label={service.title} className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">{service.title}</h2>
              {service.quotes.length === 0 && <p className="text-sm text-[#5A6B85]">No requests yet.</p>}
              <ul className="space-y-3">
                {service.quotes.map(quote => (
                  <li key={quote.id} className="rounded-2xl border border-[#E8E6DF] bg-white p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-sm font-semibold text-[#1B2A4A]">{personName(quote.requester)}</p>
                      <span className="text-xs text-[#5C6E8A]">
                        {STATUS[quote.status] ?? quote.status} · {relativeTime(quote.createdAt)}
                      </span>
                    </div>
                    <QuoteFacts quote={quote} />
                    {quote.status === "PENDING" && !quote.address && (
                      <p className="mt-2 text-xs text-[#5C6E8A]">
                        If they gave an address, you see it once you accept.
                      </p>
                    )}
                    {accepting === quote.id ? (
                      <form className="mt-3 space-y-3" onSubmit={event => submitAccept(event, quote.id)} noValidate>
                        <Field
                          id={`price-${quote.id}`}
                          label="Your price in dollars (optional)"
                          hint="Leave it empty if you need to see the job first."
                        >
                          <input
                            id={`price-${quote.id}`}
                            inputMode="decimal"
                            autoFocus
                            value={amount}
                            onChange={event => setAmount(event.target.value)}
                            className={inputClass(null)}
                          />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                          <button type="submit" className={solid} disabled={busy}>
                            Confirm
                          </button>
                          <button type="button" className={outline} disabled={busy} onClick={() => setAccepting("")}>
                            Back
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {quote.status === "PENDING" && (
                          <>
                            <button
                              type="button"
                              className={solid}
                              disabled={busy}
                              onClick={() => {
                                setAmount("")
                                setAccepting(quote.id)
                              }}
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              className={outline}
                              disabled={busy}
                              onClick={() => void run(() => api.services.declineQuote(quote.id))}
                            >
                              Decline
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className={outline}
                          disabled={busy}
                          onClick={() => message(quote.requester.id, service.title)}
                        >
                          Message
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {tab === "sent" && sent && (
        <>
          {sent.length === 0 && <Alert tone="info">You have not asked for a quote yet.</Alert>}
          <ul className="space-y-3">
            {sent.map(quote => (
              <li key={quote.id} className="rounded-2xl border border-[#E8E6DF] bg-white p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-semibold text-[#1B2A4A]">{quote.service.title}</p>
                  <span className="text-xs text-[#5C6E8A]">{STATUS[quote.status] ?? quote.status}</span>
                </div>
                <p className="text-xs text-[#5C6E8A]">
                  {quote.service.businessName} · sent {relativeTime(quote.createdAt)}
                </p>
                <QuoteFacts quote={quote} />
                <button
                  type="button"
                  className={`${outline} mt-3`}
                  disabled={busy}
                  onClick={() => message(quote.service.owner.id, quote.service.title)}
                >
                  Message provider
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" className={secondaryButton()} onClick={() => onNavigate("services")}>
        Back to services
      </button>
    </section>
  )
}
