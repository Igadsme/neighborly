import { useCallback, useEffect, useState, type FormEvent } from "react"
import { api, readStatus } from "../../api/client"
import type { BorrowHandoff, BorrowRequest, BorrowRequestStatus } from "../../api/types"
import {
  Alert,
  Field,
  inputClass,
  ScreenTitle,
  primaryButton,
  secondaryButton
} from "../../components/account-ui"
import { dayToIso, laterDayToIso, localDay } from "../../lib/event-time"
import { date } from "./BorrowMarketplace"

const CONDITIONS = [
  { value: "like_new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
  { value: "worn", label: "Worn" },
  { value: "damaged", label: "Damaged" }
]

/** Once the item is booked, either person may put its condition on record. */
const REPORTABLE: BorrowRequestStatus[] = [
  "APPROVED",
  "PICKUP_SCHEDULED",
  "CHECKED_OUT",
  "RETURN_REQUESTED",
  "OVERDUE",
  "RETURNED",
  "DISPUTED"
]

function dateTime(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
}

interface BorrowDetailProps {
  requestId: string
  onNavigate: (page: string, id?: string) => void
}

/**
 * One borrowing, and only the actions that are legal right now.
 *
 * Two-sided actions are explicit about that. Confirming a pickup does not
 * move the item: the screen says who is still outstanding, because the API
 * refuses to complete a handoff until both parties have confirmed.
 */
export default function BorrowDetail({ requestId, onNavigate }: BorrowDetailProps) {
  const [record, setRecord] = useState<BorrowRequest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [scheduleAt, setScheduleAt] = useState("")
  const [locationNote, setLocationNote] = useState("")
  const [condition, setCondition] = useState("good")
  const [conditionNotes, setConditionNotes] = useState("")
  const [editing, setEditing] = useState(false)
  const [returnAt, setReturnAt] = useState("")
  const [extensionEnd, setExtensionEnd] = useState("")
  const [disputeSummary, setDisputeSummary] = useState("")
  const [disputeReason, setDisputeReason] = useState("DAMAGE")

  const load = useCallback(async () => {
    try {
      setRecord(await api.borrow.request(requestId))
      setError(null)
    } catch (cause) {
      setError(readStatus(cause, "That borrowing could not be loaded."))
      setRecord(null)
    }
  }, [requestId])

  useEffect(() => {
    void load()
  }, [load])

  async function act(action: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError(null)
    setNotice("")
    try {
      await action()
      setNotice(message)
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That change could not be applied."))
    } finally {
      setBusy(false)
    }
  }

  if (error && !record) {
    return (
      <section className="mx-auto w-full max-w-3xl px-6 py-16 space-y-4">
        <ScreenTitle title="Borrowing unavailable" />
        <Alert tone="error">{error}</Alert>
        <button type="button" className={secondaryButton()} onClick={() => onNavigate("borrow-lent")}>
          Back to my borrowings
        </button>
      </section>
    )
  }

  if (!record) {
    return (
      <section className="mx-auto w-full max-w-3xl px-6 py-16">
        <Alert tone="info">Loading borrowing…</Alert>
      </section>
    )
  }

  const status = record.status
  const isLender = record.role === "lender"
  const pickup = record.handoffs?.find(row => row.kind === "PICKUP")
  const returned = record.handoffs?.find(row => row.kind === "RETURN")
  const pendingExtension = record.extensions?.find(row => row.status === "REQUESTED")
  const openDispute = record.disputes?.find(row => row.status === "OPEN" || row.status === "UNDER_REVIEW")

  const decided = record.disputes?.filter(row => row.resolution) ?? []

  return (
    <section className="mx-auto w-full max-w-4xl px-6 py-12 space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-semibold text-[#1B2A4A]">{record.listing.title}</h1>
          <StatusPill status={status} />
        </div>
        <p className="text-sm text-[#5A6B85]">
          You are the {isLender ? "lender" : "borrower"} ·{" "}
          {isLender
            ? `${record.borrower?.profile?.firstName ?? "a neighbor"} is borrowing this`
            : `${record.listing.seller?.profile?.firstName ?? "a neighbor"} is lending this`}
        </p>
      </header>

      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      <section className="rounded-2xl border border-[#E8E6DF] bg-white p-5">
        <dl className="grid gap-2 text-sm text-[#1B2A4A] sm:grid-cols-2">
          <div>
            <dt className="text-xs text-[#5A6B85]">Borrowing dates</dt>
            <dd>
              {date(record.startAt)} → {date(record.endAt)}
            </dd>
          </div>
          {record.originalEndAt !== record.endAt && (
            <div>
              <dt className="text-xs text-[#5A6B85]">Originally agreed until</dt>
              {/* Kept so an extension never rewrites what was first agreed. */}
              <dd>{date(record.originalEndAt)}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs text-[#5A6B85]">Pickup notice</dt>
            <dd>{record.listing.minNoticeHours ?? 0} hours</dd>
          </div>
          {record.message && (
            <div>
              <dt className="text-xs text-[#5A6B85]">Message</dt>
              <dd>{record.message}</dd>
            </div>
          )}
        </dl>
      </section>

      {/* ---------------------------------------------------------- decisions */}
      {status === "REQUESTED" && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Awaiting a decision</h2>
          <div className="flex flex-wrap gap-2">
            {isLender ? (
              <>
                <Action
                  label="Approve"
                  disabled={busy}
                  onClick={() => act(() => api.borrow.approve(record.id), "Approved and booked.")}
                />
                <Action
                  label="Decline"
                  disabled={busy}
                  onClick={() => act(() => api.borrow.decline(record.id), "Declined.")}
                />
              </>
            ) : (
              <>
                {!editing && <Action label="Change my request" disabled={busy} onClick={() => setEditing(true)} />}
                <Action
                  label="Withdraw my request"
                  danger
                  disabled={busy}
                  onClick={() => act(() => api.borrow.cancel(record.id), "Request withdrawn.")}
                />
              </>
            )}
          </div>
          {!isLender && editing && (
            <EditRequest
              record={record}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false)
                setError(null)
                setNotice("Request updated.")
                void load()
              }}
            />
          )}
        </section>
      )}

      {/* ------------------------------------------------------------- pickup */}
      {(status === "APPROVED" || status === "PICKUP_SCHEDULED") && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Pickup</h2>
          {pickup?.scheduledAt && (
            <p className="text-sm text-[#5A6B85]">
              Scheduled for {dateTime(pickup.scheduledAt)}.
              {/* Only the two participants ever see the meeting point. */}
              {pickup.locationNote ? ` Meet at: ${pickup.locationNote}` : ""}
            </p>
          )}
          <form
            className="space-y-3 rounded-xl border border-[#D8DED8] p-3"
            onSubmit={event => {
              event.preventDefault()
              if (!scheduleAt) {
                setError("Choose a pickup time.")
                return
              }
              void act(
                () =>
                  api.borrow.schedulePickup(record.id, {
                    scheduledAt: new Date(scheduleAt).toISOString(),
                    locationNote: locationNote || undefined
                  }),
                "Pickup scheduled."
              )
            }}
            noValidate
          >
            <Field id="pickup-at" label="Pickup time">
              <input
                id="pickup-at"
                type="datetime-local"
                value={scheduleAt}
                onChange={event => setScheduleAt(event.target.value)}
                className={inputClass(null)}
              />
            </Field>
            <Field
              id="pickup-note"
              label="Meeting point (private to you two)"
              hint="Never shown publicly or in notifications."
            >
              <input
                id="pickup-note"
                value={locationNote}
                onChange={event => setLocationNote(event.target.value)}
                className={inputClass(null)}
              />
            </Field>
            <button type="submit" className={primaryButton()} disabled={busy}>
              {pickup?.scheduledAt ? "Reschedule" : "Schedule pickup"}
            </button>
          </form>

          <ConfirmPanel
            title="Confirm the handoff"
            body="The item only moves when both of you confirm. One click on its own changes nothing."
            record={record}
            kind="PICKUP"
            handoff={pickup}
            condition={condition}
            notes={conditionNotes}
            onCondition={setCondition}
            onNotes={setConditionNotes}
            busy={busy}
            onConfirm={notes =>
              act(
                () => api.borrow.confirmPickup(record.id, { condition, notes: notes || undefined }),
                "Confirmed."
              )
            }
          />

          {isLender && (
            <Action
              label="Cancel this pickup"
              danger
              disabled={busy}
              onClick={() => act(() => api.borrow.cancelPickup(record.id), "Pickup cancelled.")}
            />
          )}
        </section>
      )}

      {/* ------------------------------------------------------ while it is out */}
      {(status === "CHECKED_OUT" || status === "RETURN_REQUESTED" || status === "OVERDUE") && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">{isLender ? "While it is out" : "While you have it"}</h2>
          {status === "OVERDUE" && (
            <Alert tone="error">
              This borrowing is past its due date of {date(record.endAt)}.
              {isLender ? "" : " Bring it back as soon as you can."}
            </Alert>
          )}
          {!isLender && status !== "RETURN_REQUESTED" && (
            <Action
              label="I am returning it"
              disabled={busy}
              onClick={() => act(() => api.borrow.requestReturn(record.id), "Return started.")}
            />
          )}
          {!isLender && status === "RETURN_REQUESTED" && (
            <form
              className="space-y-2 rounded-xl border border-[#D8DED8] p-3"
              onSubmit={event => {
                event.preventDefault()
                if (!returnAt) {
                  setError("Choose a return time.")
                  return
                }
                void act(
                  () => api.borrow.requestReturn(record.id, new Date(returnAt).toISOString()),
                  "Return scheduled."
                )
              }}
              noValidate
            >
              <Field id="return-at" label="Return time">
                <input
                  id="return-at"
                  type="datetime-local"
                  value={returnAt}
                  onChange={event => setReturnAt(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
              <button type="submit" className={secondaryButton()} disabled={busy}>
                {returned?.scheduledAt ? "Reschedule the return" : "Schedule the return"}
              </button>
            </form>
          )}
          {returned?.scheduledAt && !returned.completedAt && (
            <p className="text-sm text-[#5A6B85]">Return planned for {dateTime(returned.scheduledAt)}.</p>
          )}

          <ConfirmPanel
            title="Confirm the return"
            body="Both of you confirm, then the borrowing can be completed."
            record={record}
            kind="RETURN"
            handoff={returned}
            condition={condition}
            notes={conditionNotes}
            onCondition={setCondition}
            onNotes={setConditionNotes}
            busy={busy}
            onConfirm={notes =>
              act(
                () => api.borrow.confirmReturn(record.id, { condition, notes: notes || undefined }),
                "Confirmed."
              )
            }
          />

          {!isLender && !pendingExtension && (
            <form
              className="space-y-2 rounded-xl border border-[#D8DED8] p-3"
              onSubmit={event => {
                event.preventDefault()
                if (!extensionEnd) {
                  setError("Choose the new return date.")
                  return
                }
                void act(
                  () =>
                    api.borrow.requestExtension(record.id, {
                      requestedEndAt: laterDayToIso(record.endAt, extensionEnd)
                    }),
                  "Extension requested."
                )
              }}
              noValidate
            >
              <p className="text-sm font-medium text-[#1B2A4A]">Need more time?</p>
              <Field id="extension-end" label="Return by instead">
                <input
                  id="extension-end"
                  type="date"
                  value={extensionEnd}
                  min={localDay(record.endAt)}
                  onChange={event => setExtensionEnd(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
              <button type="submit" className={secondaryButton()} disabled={busy}>
                Request an extension
              </button>
            </form>
          )}

          {pendingExtension && (
            <div className="rounded-xl border border-[#D8DED8] p-3">
              <p className="text-sm text-[#1B2A4A]">
                Extension requested until {date(pendingExtension.requestedEndAt)}.
              </p>
              {isLender && (
                <div className="mt-2 flex gap-2">
                  <Action
                    label="Approve"
                    disabled={busy}
                    onClick={() =>
                      act(() => api.borrow.approveExtension(pendingExtension.id), "Extension approved.")
                    }
                  />
                  <Action
                    label="Decline"
                    disabled={busy}
                    onClick={() =>
                      act(() => api.borrow.rejectExtension(pendingExtension.id), "Extension declined.")
                    }
                  />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {status === "RETURNED" && (
        <section className="space-y-2">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Returned</h2>
          <p className="text-sm text-[#5A6B85]">
            Both sides confirmed the return. Complete the borrowing to close it out.
          </p>
          <Action
            label="Mark complete"
            disabled={busy}
            onClick={() => act(() => api.borrow.complete(record.id), "Borrowing complete.")}
          />
        </section>
      )}

      {/* ------------------------------------------------------------- dispute */}
      {!openDispute && ["CHECKED_OUT", "RETURN_REQUESTED", "OVERDUE", "RETURNED"].includes(status) && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Something wrong?</h2>
          <p className="text-xs text-[#5A6B85]">
            Report damage, a missing item, or a late return. A dispute pauses the borrowing so
            nothing is settled while it is open. Neighborly does not charge anyone or adjudicate
            payment.
          </p>
          <form
            className="space-y-3"
            onSubmit={event => {
              event.preventDefault()
              if (disputeSummary.trim().length < 10) {
                setError("Describe what happened in at least 10 characters.")
                return
              }
              void act(
                () =>
                  api.borrow.openDispute(record.id, {
                    reason: disputeReason,
                    summary: disputeSummary.trim()
                  }),
                "Dispute opened."
              )
            }}
            noValidate
          >
            <Field id="dispute-reason" label="Reason">
              <select
                id="dispute-reason"
                value={disputeReason}
                onChange={event => setDisputeReason(event.target.value)}
                className={inputClass(null)}
              >
                <option value="DAMAGE">Damage to the item</option>
                <option value="MISSING_ITEM">Item not returned</option>
                <option value="LATE_RETURN">Returned late</option>
                <option value="OTHER">Something else</option>
              </select>
            </Field>
            <Field id="dispute-summary" label="What happened?">
              <textarea
                id="dispute-summary"
                rows={3}
                value={disputeSummary}
                onChange={event => setDisputeSummary(event.target.value)}
                className={inputClass(null)}
              />
            </Field>
            <button type="submit" className={secondaryButton()} disabled={busy}>
              Open a dispute
            </button>
          </form>
        </section>
      )}

      {openDispute && (
        <section className="space-y-2">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Open dispute</h2>
          <Alert tone="info">
            {openDispute.summary} · {openDispute.status.toLowerCase().replace("_", " ")}
          </Alert>
          <button
            type="button"
            className={secondaryButton()}
            onClick={() => onNavigate("borrow-dispute", openDispute.id)}
          >
            Open dispute center
          </button>
        </section>
      )}

      {decided.map(row => (
        <Alert key={row.id} tone="info">
          Staff decision: {row.resolution}
        </Alert>
      ))}

      {/* -------------------------------------------------------------- record */}
      {record.conditionReports && record.conditionReports.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Condition reports</h2>
          <ul className="space-y-2">
            {record.conditionReports.map(report => (
              <li key={report.id} className="rounded-xl border border-[#E8E6DF] bg-white p-3 text-sm">
                <span className="font-medium text-[#1B2A4A]">
                  {report.phase === "BEFORE" ? "At pickup" : "At return"}
                </span>
                <span className="text-[#5A6B85]">
                  {" "}
                  · {report.condition.replace(/_/g, " ")}
                  {report.notes ? ` · ${report.notes}` : ""}
                </span>
                <p className="mt-1 text-xs text-[#5C6E8A]">
                  Recorded by {report.reportedBy?.profile?.firstName ?? "a neighbor"} on{" "}
                  {date(report.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {REPORTABLE.includes(status) && (
        <ConditionForm
          requestId={record.id}
          returning={["RETURN_REQUESTED", "OVERDUE", "RETURNED", "DISPUTED"].includes(status)}
          onSaved={() => {
            setError(null)
            setNotice("Condition report added.")
            void load()
          }}
        />
      )}

      {record.events && record.events.length > 0 && (
        <details className="rounded-xl border border-[#D8DED8] bg-white p-4">
          <summary className="cursor-pointer text-sm font-medium text-[#1B2A4A]">
            History ({record.events.length})
          </summary>
          <ol className="mt-3 space-y-1 text-xs text-[#5A6B85]">
            {record.events.map((entry, index) => (
              <li key={index}>
                {date(entry.createdAt)} — {entry.toStatus.toLowerCase().replace(/_/g, " ")}
                {entry.note ? ` (${entry.note})` : ""}
              </li>
            ))}
          </ol>
        </details>
      )}

      <button type="button" className={secondaryButton()} onClick={() => onNavigate("borrow-lent")}>
        Back to my borrowings
      </button>
    </section>
  )
}

function ConfirmPanel({
  title,
  body,
  record,
  kind,
  handoff,
  condition,
  notes,
  onCondition,
  onNotes,
  busy,
  onConfirm
}: {
  title: string
  body: string
  record: BorrowRequest
  kind: "PICKUP" | "RETURN"
  handoff?: BorrowHandoff
  condition: string
  notes: string
  onCondition: (value: string) => void
  onNotes: (value: string) => void
  busy: boolean
  onConfirm: (notes: string) => Promise<void>
}) {
  const isLender = record.role === "lender"
  const mine = isLender ? handoff?.lenderConfirmedAt : handoff?.borrowerConfirmedAt
  const theirs = isLender ? handoff?.borrowerConfirmedAt : handoff?.lenderConfirmedAt

  if (handoff?.completedAt) {
    return (
      <Alert tone="success">
        {title}: both of you confirmed on {date(handoff.completedAt)}.
      </Alert>
    )
  }

  return (
    <div className="space-y-2 rounded-xl border border-[#D8DED8] p-3">
      <p className="text-sm font-medium text-[#1B2A4A]">{title}</p>
      <p className="text-xs text-[#5A6B85]">{body}</p>
      <p className="text-xs text-[#5A6B85]">
        {mine ? "You have confirmed." : "You have not confirmed yet."}{" "}
        {theirs
          ? `${isLender ? "The borrower" : "The lender"} has confirmed.`
          : `Waiting on the ${isLender ? "borrower" : "lender"}.`}
      </p>
      {!mine && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field id={`${kind}-condition`} label={kind === "PICKUP" ? "Condition at pickup" : "Condition at return"}>
            <select
              id={`${kind}-condition`}
              value={condition}
              onChange={event => onCondition(event.target.value)}
              className={inputClass(null)}
            >
              {CONDITIONS.map(row => (
                <option key={row.value} value={row.value}>
                  {row.label}
                </option>
              ))}
            </select>
          </Field>
          <Field id={`${kind}-notes`} label="Notes (optional)">
            <input
              id={`${kind}-notes`}
              value={notes}
              onChange={event => onNotes(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
        </div>
      )}
      {!mine && (
        <button
          type="button"
          className={primaryButton()}
          disabled={busy}
          onClick={() => void onConfirm(notes)}
        >
          {busy ? "Saving…" : "I confirm"}
        </button>
      )}
    </div>
  )
}

/** The borrower may change the dates or the message until the lender decides. */
function EditRequest({
  record,
  onSaved,
  onCancel
}: {
  record: BorrowRequest
  onSaved: () => void
  onCancel: () => void
}) {
  const [start, setStart] = useState(localDay(record.startAt))
  const [end, setEnd] = useState(localDay(record.endAt))
  const [message, setMessage] = useState(record.message ?? "")
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!start || !end || end <= start) {
      setProblem("The return date must be after the pickup date.")
      return
    }
    setSaving(true)
    setProblem(null)
    try {
      const startAt = start === localDay(record.startAt) ? record.startAt : dayToIso(start)
      await api.borrow.updateRequest(record.id, {
        startAt,
        endAt: laterDayToIso(startAt, end),
        message: message.trim()
      })
      onSaved()
    } catch (cause) {
      setProblem(readStatus(cause, "Your request could not be changed."))
      setSaving(false)
    }
  }

  return (
    <form
      aria-label="Change my request"
      onSubmit={save}
      className="space-y-3 rounded-xl border border-[#D8DED8] bg-white p-4"
      noValidate
    >
      {problem && <Alert tone="error">{problem}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="edit-start" label="Pick up on">
          <input
            id="edit-start"
            type="date"
            value={start}
            min={localDay(Date.now())}
            onChange={event => setStart(event.target.value)}
            className={inputClass(null)}
          />
        </Field>
        <Field id="edit-end" label="Return by">
          <input
            id="edit-end"
            type="date"
            value={end}
            min={start}
            onChange={event => setEnd(event.target.value)}
            className={inputClass(null)}
          />
        </Field>
      </div>
      <Field id="edit-message" label="Message to the lender">
        <textarea
          id="edit-message"
          rows={2}
          maxLength={1000}
          value={message}
          onChange={event => setMessage(event.target.value)}
          className={inputClass(null)}
        />
      </Field>
      <div className="flex gap-2">
        <button type="submit" className={primaryButton()} disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </button>
        <button type="button" className={secondaryButton()} onClick={onCancel}>
          Keep it as it is
        </button>
      </div>
    </form>
  )
}

/** Adds a condition report at any point, separate from confirming a handoff. */
function ConditionForm({
  requestId,
  returning,
  onSaved
}: {
  requestId: string
  returning: boolean
  onSaved: () => void
}) {
  const [phase, setPhase] = useState(returning ? "AFTER" : "BEFORE")
  const [condition, setCondition] = useState("good")
  const [notes, setNotes] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setProblem(null)
    try {
      await api.borrow.recordCondition(requestId, { phase, condition, notes: notes.trim() || undefined })
      setNotes("")
      onSaved()
    } catch (cause) {
      setProblem(readStatus(cause, "That report could not be saved."))
    } finally {
      setSaving(false)
    }
  }

  return (
    <details className="rounded-xl border border-[#D8DED8] bg-white p-4">
      <summary className="cursor-pointer text-sm font-medium text-[#1B2A4A]">Add a condition report</summary>
      <form onSubmit={save} className="mt-3 space-y-3" noValidate>
        <p className="text-xs text-[#5A6B85]">
          Both of you can read these reports. They cannot be changed afterwards.
        </p>
        {problem && <Alert tone="error">{problem}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="report-phase" label="When">
            <select
              id="report-phase"
              value={phase}
              onChange={event => setPhase(event.target.value)}
              className={inputClass(null)}
            >
              <option value="BEFORE">At pickup</option>
              <option value="AFTER">At return</option>
            </select>
          </Field>
          <Field id="report-condition" label="Condition">
            <select
              id="report-condition"
              value={condition}
              onChange={event => setCondition(event.target.value)}
              className={inputClass(null)}
            >
              {CONDITIONS.map(row => (
                <option key={row.value} value={row.value}>
                  {row.label}
                </option>
              ))}
              <option value="not_returned">Not returned</option>
            </select>
          </Field>
        </div>
        <Field id="report-notes" label="What you see (optional)">
          <textarea
            id="report-notes"
            rows={2}
            maxLength={2000}
            value={notes}
            onChange={event => setNotes(event.target.value)}
            className={inputClass(null)}
          />
        </Field>
        <button type="submit" className={secondaryButton()} disabled={saving}>
          {saving ? "Saving…" : "Save report"}
        </button>
      </form>
    </details>
  )
}

function Action({
  label,
  onClick,
  disabled,
  danger
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        danger
          ? "rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50"
          : "rounded-lg border border-[#D8DED8] px-3 py-1.5 text-sm text-[#1B2A4A] hover:bg-[#F4F6F2] disabled:opacity-50"
      }
    >
      {label}
    </button>
  )
}

export function StatusPill({ status }: { status: BorrowRequestStatus }) {
  const tones: Record<string, string> = {
    REQUESTED: "bg-[#FFF6E5] text-[#7A5210]",
    APPROVED: "bg-[#EEF6F1] text-[#1E4A36]",
    PICKUP_SCHEDULED: "bg-[#EAF1FB] text-[#1B3E6F]",
    CHECKED_OUT: "bg-[#EAF1FB] text-[#1B3E6F]",
    RETURN_REQUESTED: "bg-[#FFF6E5] text-[#7A5210]",
    RETURNED: "bg-[#EEF6F1] text-[#1E4A36]",
    COMPLETED: "bg-[#F1F3EF] text-[#5A6B85]",
    DECLINED: "bg-[#F7ECEA] text-[#7A2A1B]",
    CANCELLED: "bg-[#F1F3EF] text-[#5A6B85]",
    OVERDUE: "bg-[#F7ECEA] text-[#7A2A1B]",
    DISPUTED: "bg-[#F7ECEA] text-[#7A2A1B]"
  }
  return (
    <span
      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
        tones[status] ?? tones.COMPLETED
      }`}
    >
      {status.toLowerCase().replace(/_/g, " ")}
    </span>
  )
}