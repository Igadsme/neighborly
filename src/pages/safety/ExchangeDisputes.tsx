import { useCallback, useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import type { ApiExchangeDispute } from "../../api/types"
import BorrowDecisions from "./BorrowDecisions"
import { Alert, Field, formatDate, inputClass, ScreenTitle, secondaryButton } from "../../components/account-ui"
import { dollars, personName } from "../../lib/view"

const OUTCOMES = [
  { status: "COMPLETED", label: "Complete it", hint: "Both people got what they agreed on. They can review each other." },
  { status: "CANCELLED", label: "Cancel it", hint: "The exchange did not happen." },
  {
    status: "REFUNDED",
    label: "Close as refunded",
    hint: "The money went back between the two people. Neighborly does not move money.",
  },
] as const

/**
 * Staff decide exchanges that a participant reported a problem with. Only
 * staff can move one out of DISPUTED, and the API refuses everyone else.
 */
export default function ExchangeDisputes({ onNavigate }: { onNavigate: (page: string, id?: string) => void }) {
  const [rows, setRows] = useState<ApiExchangeDispute[] | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [deciding, setDeciding] = useState("")
  const [outcome, setOutcome] = useState<string>("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setRows(await api.transactions.disputes())
    } catch (cause) {
      setError(readStatus(cause, "Disputed exchanges could not be loaded."))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function decide(event: React.FormEvent, row: ApiExchangeDispute) {
    event.preventDefault()
    if (!outcome) {
      setError("Choose how to close this exchange.")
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
      await api.transactions.transition(row.id, outcome, { note: note.trim() })
      setNotice(`"${row.title}" is closed. Both people have been told.`)
      setDeciding("")
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That decision could not be saved."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6 px-6 py-12 pb-28">
      <ScreenTitle
        title="Disputed exchanges"
        subtitle="A neighbor reported a problem. The exchange stays stopped until staff close it."
      />
      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {!error && rows === null && <Alert tone="info">Loading disputed exchanges…</Alert>}
      {rows?.length === 0 && <Alert tone="info">No exchange is waiting for a decision.</Alert>}
      <ul className="space-y-4">
        {rows?.map(row => {
          const reporter = row.participants.find(person => person.userId === row.reportedById)
          return (
            <li key={row.id} className="space-y-3 rounded-2xl border border-[#E8E6DF] bg-white p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-[#1B2A4A]">{row.title}</h2>
                <p className="text-xs text-[#5C6E8A]">Reported {formatDate(row.reportedAt)}</p>
              </div>
              <p className="text-sm text-[#5A6B85]">
                From a {row.source}
                {row.amountCents ? ` · $${dollars(row.amountCents)}` : ""}
                {row.statusBefore ? ` · was ${row.statusBefore.toLowerCase().replace("_", " ")}` : ""}
              </p>
              <blockquote className="whitespace-pre-wrap rounded-xl border border-[#E8E6DF] bg-[#FAFAF7] p-3 text-sm text-[#1B2A4A]">
                {row.reason || "No details were given."}
                <footer className="mt-1 text-xs text-[#5C6E8A]">
                  {reporter ? personName(reporter.user) : "One of the two people"}
                </footer>
              </blockquote>
              <ul className="space-y-1 text-sm text-[#5A6B85]">
                {row.participants.map(person => (
                  <li key={person.userId}>
                    <button
                      type="button"
                      className="font-semibold text-[#2D6A4F] underline"
                      onClick={() => onNavigate("passport", person.userId)}
                    >
                      {personName(person.user)}
                    </button>{" "}
                    · {person.role} · {person.completionConfirmedAt ? "marked it complete" : "has not marked it complete"}
                  </li>
                ))}
              </ul>
              {row.appointment && (
                <p className="text-sm text-[#5A6B85]">
                  Meetup: {formatDate(row.appointment.startsAt)}
                  {row.appointment.locationNote ? ` · ${row.appointment.locationNote}` : ""}
                </p>
              )}
              {deciding === row.id ? (
                <form className="space-y-3" onSubmit={event => void decide(event, row)} noValidate>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-[#1B2A4A]">Outcome</legend>
                    {OUTCOMES.map(option => (
                      <label key={option.status} className="flex items-start gap-2 text-sm text-[#1B2A4A]">
                        <input
                          type="radio"
                          name={`outcome-${row.id}`}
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
                  <Field id={`decision-${row.id}`} label="Reason" hint="Both people will read this.">
                    <textarea
                      id={`decision-${row.id}`}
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
                      {busy ? "Closing…" : "Close exchange"}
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
              )}
            </li>
          )
        })}
      </ul>
      <BorrowDecisions onNavigate={onNavigate} />
      <button type="button" className={secondaryButton()} onClick={() => onNavigate("report-queue")}>
        Back to the report queue
      </button>
    </section>
  )
}
