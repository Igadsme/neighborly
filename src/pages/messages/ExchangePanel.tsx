import { useState } from "react"
import { api, readStatus } from "../../api/client"
import type { ApiTransaction } from "../../api/types"
import { Alert, Field, formatDate, inputClass } from "../../components/account-ui"
import ReviewComposer from "../../components/ReviewComposer"
import { dollars, personName } from "../../lib/view"

type OpenForm = "schedule" | "reschedule" | "cancel" | "dispute" | null

const solid =
  "min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1B4332] disabled:opacity-50"
const outline =
  "min-h-9 rounded-xl border border-[#D8DED8] bg-white px-4 py-2 text-sm font-semibold text-[#1B2A4A] transition-colors hover:bg-[#F4F6F2] disabled:opacity-50"
const danger =
  "min-h-9 rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50"

/** A date as the value a `datetime-local` input takes, in the viewer's zone. */
function localInputValue(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/**
 * The controls that carry an accepted offer to a finished exchange.
 *
 * It offers only the steps the API allows from the current status, and it
 * renders the server's status rather than guessing the result: completing
 * needs both people, so one person's confirmation is shown as waiting.
 */
export default function ExchangePanel({
  transaction,
  userId,
  onChanged,
}: {
  transaction: ApiTransaction
  userId: string
  onChanged: () => void
}) {
  const [form, setForm] = useState<OpenForm>(null)
  const [startsAt, setStartsAt] = useState("")
  const [place, setPlace] = useState("")
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [reviewNote, setReviewNote] = useState("")

  const { id, status } = transaction
  const me = transaction.participants.find(person => person.userId === userId)
  const other = transaction.participants.find(person => person.userId !== userId)
  const name = personName(other?.user, "your neighbor")
  const meetup = transaction.appointments?.at(-1)
  const listing = transaction.listingOffer?.listing
  const price = transaction.listingOffer?.amountCents
  const decision = transaction.milestones?.find(step => step.fromStatus === "DISPUTED")?.note
  const iConfirmed = Boolean(me?.completionConfirmedAt)
  const theyConfirmed = Boolean(other?.completionConfirmedAt)

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true)
    setError("")
    try {
      await action()
      setForm(null)
      return true
    } catch (cause) {
      setError(readStatus(cause, fallback))
      return false
    } finally {
      setBusy(false)
      // Refetched after a failure too: the usual cause is that the other
      // person moved the exchange first, and the screen should show that.
      onChanged()
    }
  }

  function move(next: string, details?: { startsAt?: string; locationNote?: string; note?: string }) {
    return run(() => api.transactions.transition(id, next, details), "That change could not be saved.")
  }

  function submitSchedule(event: React.FormEvent) {
    event.preventDefault()
    const when = new Date(startsAt)
    if (!startsAt || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      setError("Choose a date and time in the future.")
      return
    }
    const meeting = {
      startsAt: when.toISOString(),
      ...(place.trim() ? { locationNote: place.trim() } : {}),
    }
    if (form === "reschedule") {
      void run(() => api.transactions.reschedule(id, meeting), "The new time could not be saved.")
      return
    }
    void move("SCHEDULED", meeting)
  }

  function submitDispute(event: React.FormEvent) {
    event.preventDefault()
    if (problem.trim().length < 10) {
      setError("Describe the problem in a sentence or two so staff can help.")
      return
    }
    void move("DISPUTED", { note: problem.trim() })
  }

  function submitReview(rating: number, body: string) {
    if (!other) return
    if (body.trim().length < 10) {
      setError("Write at least 10 characters.")
      return
    }
    void run(async () => {
      const review = await api.passport.reviews.create({
        transactionId: id,
        subjectId: other.userId,
        rating,
        body: body.trim(),
      })
      setReviewNote(review.publicationNote)
    }, "That review could not be saved.")
  }

  function show(next: OpenForm) {
    setError("")
    if (next === "reschedule" && meetup) {
      setStartsAt(localInputValue(new Date(meetup.startsAt)))
      setPlace(meetup.locationNote ?? "")
    }
    setForm(next)
  }

  const summary: Record<string, string> = {
    ACCEPTED: `Agree on a time to meet ${name}.`,
    SCHEDULED: "Start the exchange when you meet.",
    IN_PROGRESS: iConfirmed
      ? `You confirmed this exchange. Waiting for ${name} to confirm.`
      : theyConfirmed
        ? `${name} marked this exchange complete. Confirm it to finish.`
        : "Mark it complete once you both have what you agreed on.",
    COMPLETED:
      transaction.reviewedByMe || reviewNote
        ? "This exchange is complete and you have reviewed it."
        : `This exchange is complete. How was it with ${name}?`,
    CANCELLED: "This exchange was cancelled.",
    DISPUTED: "A problem was reported. Neighborly staff will review it, and only they can close it.",
    REFUNDED: "Staff closed this exchange as refunded.",
  }

  return (
    <section
      aria-label="Exchange"
      className="max-h-[40vh] flex-shrink-0 space-y-3 overflow-y-auto border-b border-[#E8E6DF] bg-white px-4 py-3"
    >
      <div role="status" className="text-sm text-[#1B2A4A]">
        {summary[status] ?? "This exchange is being set up."}
      </div>
      {listing && (
        <p className="text-sm text-[#5A6B85]">
          <span className="font-semibold text-[#1B2A4A]">Item: </span>
          {listing.title}
          {price ? ` · $${dollars(price)}` : ""}
        </p>
      )}
      {decision && (
        <p className="text-sm text-[#5A6B85]">
          <span className="font-semibold text-[#1B2A4A]">Staff decision: </span>
          {decision}
        </p>
      )}
      {meetup && ["SCHEDULED", "IN_PROGRESS"].includes(status) && (
        <p className="text-sm text-[#5A6B85]">
          <span className="font-semibold text-[#1B2A4A]">Meetup: </span>
          {formatDate(meetup.startsAt)}
          {meetup.locationNote ? ` · ${meetup.locationNote}` : ""}
        </p>
      )}
      {error && <Alert tone="error">{error}</Alert>}

      {form === null && ["ACCEPTED", "SCHEDULED", "IN_PROGRESS"].includes(status) && (
        <div className="flex flex-wrap gap-2">
          {status === "ACCEPTED" && (
            <button type="button" className={solid} disabled={busy} onClick={() => show("schedule")}>
              Schedule meetup
            </button>
          )}
          {status === "SCHEDULED" && (
            <button type="button" className={solid} disabled={busy} onClick={() => void move("IN_PROGRESS")}>
              Start exchange
            </button>
          )}
          {status === "SCHEDULED" && (
            <button type="button" className={outline} disabled={busy} onClick={() => show("reschedule")}>
              Change time
            </button>
          )}
          {status === "IN_PROGRESS" && !iConfirmed && (
            <button type="button" className={solid} disabled={busy} onClick={() => void move("COMPLETED")}>
              Mark complete
            </button>
          )}
          {status !== "IN_PROGRESS" && (
            <button type="button" className={outline} disabled={busy} onClick={() => show("cancel")}>
              Cancel exchange
            </button>
          )}
          <button type="button" className={outline} disabled={busy} onClick={() => show("dispute")}>
            Report a problem
          </button>
        </div>
      )}

      {((form === "schedule" && status === "ACCEPTED") || (form === "reschedule" && status === "SCHEDULED")) && (
        <form className="space-y-3" onSubmit={submitSchedule} noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="meetup-time" label="Date and time">
              <input
                id="meetup-time"
                type="datetime-local"
                autoFocus
                min={localInputValue(new Date())}
                value={startsAt}
                onChange={event => setStartsAt(event.target.value)}
                className={inputClass(null)}
              />
            </Field>
            <Field id="meetup-place" label="Meeting place (optional)">
              <input
                id="meetup-place"
                maxLength={300}
                placeholder="A public spot works best"
                value={place}
                onChange={event => setPlace(event.target.value)}
                className={inputClass(null)}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={solid} disabled={busy}>
              {form === "reschedule" ? "Save new time" : "Save meetup"}
            </button>
            <button type="button" className={outline} disabled={busy} onClick={() => show(null)}>
              Back
            </button>
          </div>
        </form>
      )}

      {form === "cancel" && ["ACCEPTED", "SCHEDULED"].includes(status) && (
        <div className="space-y-3">
          <p className="text-sm text-[#5A6B85]">
            {listing
              ? "Cancel this exchange? This can’t be undone. The listing becomes available again."
              : "Cancel this exchange? This can’t be undone, and the request stays closed."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" autoFocus className={danger} disabled={busy} onClick={() => void move("CANCELLED")}>
              Yes, cancel it
            </button>
            <button type="button" className={outline} disabled={busy} onClick={() => show(null)}>
              Keep exchange
            </button>
          </div>
        </div>
      )}

      {form === "dispute" && ["ACCEPTED", "SCHEDULED", "IN_PROGRESS"].includes(status) && (
        <form className="space-y-3" onSubmit={submitDispute} noValidate>
          <Field
            id="exchange-problem"
            label="What went wrong?"
            hint="Staff will see this. The exchange stops until they review it."
          >
            <textarea
              id="exchange-problem"
              rows={3}
              autoFocus
              maxLength={1500}
              value={problem}
              onChange={event => setProblem(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={danger} disabled={busy}>
              Send to staff
            </button>
            <button type="button" className={outline} disabled={busy} onClick={() => show(null)}>
              Back
            </button>
          </div>
        </form>
      )}

      {status === "COMPLETED" && reviewNote && <Alert tone="success">{reviewNote}</Alert>}
      {status === "COMPLETED" && !transaction.reviewedByMe && !reviewNote && other && (
        <ReviewComposer
          exchange={{
            transactionId: id,
            completedAt: transaction.updatedAt,
            counterparty: other.user ?? null,
          }}
          busy={busy}
          onSubmit={submitReview}
        />
      )}
    </section>
  )
}
