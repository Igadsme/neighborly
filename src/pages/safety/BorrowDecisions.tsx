import { useCallback, useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import type { OpenBorrowDispute } from "../../api/types"
import { Alert, Field, formatDate, inputClass } from "../../components/account-ui"
import { personName } from "../../lib/view"

const OUTCOMES = [
  {
    status: "RESOLVED",
    label: "Let them carry on",
    hint: "The borrowing goes back to the step it stopped at, so they can finish the return.",
  },
  {
    status: "CLOSED",
    label: "End the borrowing",
    hint: "For an item that is not coming back. Neither person gets a completed borrowing on their passport.",
  },
] as const

type Outcome = (typeof OUTCOMES)[number]["status"]

/** Problems reported on a borrowing. They stay paused until staff decide. */
export default function BorrowDecisions({ onNavigate }: { onNavigate: (page: string, id?: string) => void }) {
  const [rows, setRows] = useState<OpenBorrowDispute[] | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [deciding, setDeciding] = useState("")
  const [outcome, setOutcome] = useState<Outcome | "">("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setRows(await api.borrow.openDisputes())
    } catch (cause) {
      setError(readStatus(cause, "Disputed borrowings could not be loaded."))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function decide(event: React.FormEvent, row: OpenBorrowDispute) {
    event.preventDefault()
    if (!outcome) {
      setError("Choose what happens to this borrowing.")
      return
    }
    if (note.trim().length < 10) {
      setError("Explain the decision in a sentence. Both people will read it.")
      return
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await api.borrow.decideDispute(row.id, outcome, note.trim())
      setNotice(`The dispute about "${row.borrowRequest.listing.title}" is decided. Both people have been told.`)
      setDeciding("")
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That decision could not be saved."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Disputed borrowings" className="space-y-4">
      <h2 className="font-display text-xl font-semibold text-[#1B2A4A]">Disputed borrowings</h2>
      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {!error && rows === null && <Alert tone="info">Loading disputed borrowings…</Alert>}
      {rows?.length === 0 && <Alert tone="info">No borrowing is waiting for a decision.</Alert>}
      <ul className="space-y-4">
        {rows?.map(row => (
          <li key={row.id} className="space-y-3 rounded-2xl border border-[#E8E6DF] bg-white p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold text-[#1B2A4A]">{row.borrowRequest.listing.title}</h3>
              <p className="text-xs text-[#5C6E8A]">Reported {formatDate(row.createdAt)}</p>
            </div>
            <p className="text-sm text-[#5A6B85]">
              {personName(row.borrowRequest.borrower)} borrowed it from {personName(row.borrowRequest.lender)} · due{" "}
              {formatDate(row.borrowRequest.endAt)}
            </p>
            <blockquote className="whitespace-pre-wrap rounded-xl border border-[#E8E6DF] bg-[#FAFAF7] p-3 text-sm text-[#1B2A4A]">
              {row.summary}
              <footer className="mt-1 text-xs text-[#5C6E8A]">
                {personName(row.openedBy)} · {row.reason.toLowerCase().replace(/_/g, " ")}
              </footer>
            </blockquote>
            {deciding === row.id ? (
              <form className="space-y-3" onSubmit={event => void decide(event, row)} noValidate>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-[#1B2A4A]">Outcome</legend>
                  {OUTCOMES.map(option => (
                    <label key={option.status} className="flex items-start gap-2 text-sm text-[#1B2A4A]">
                      <input
                        type="radio"
                        name={`borrow-outcome-${row.id}`}
                        className="mt-0.5 h-5 w-5 accent-[#2D6A4F]"
                        checked={outcome === option.status}
                        onChange={() => setOutcome(option.status)}
                      />
                      <span>
                        {option.label}
                        <span className="block text-xs text-[#5C6E8A]">{option.hint}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <Field id={`borrow-decision-${row.id}`} label="Reason" hint="Both people will read this.">
                  <textarea
                    id={`borrow-decision-${row.id}`}
                    rows={3}
                    maxLength={1500}
                    value={note}
                    onChange={event => setNote(event.target.value)}
                    className={inputClass(null)}
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {busy ? "Saving…" : "Save decision"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="min-h-9 rounded-xl border border-[#D8DED8] px-4 py-2 text-sm font-semibold text-[#1B2A4A]"
                    onClick={() => setDeciding("")}
                  >
                    Back
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white"
                  onClick={() => {
                    setError("")
                    setOutcome("")
                    setNote("")
                    setDeciding(row.id)
                  }}
                >
                  Decide
                </button>
                <button
                  type="button"
                  className="min-h-9 rounded-xl border border-[#D8DED8] px-4 py-2 text-sm font-semibold text-[#1B2A4A]"
                  onClick={() => onNavigate("borrow-dispute", row.id)}
                >
                  See photos and history
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
