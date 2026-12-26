import { useState } from "react"
import { api, readStatus } from "../../api/client"
import { Alert, Field, inputClass } from "../../components/account-ui"

/** Asks a moderator to look again at a hidden review or a declined verification. */
export default function AppealForm({
  subjectType,
  subjectId,
  onFiled,
}: {
  subjectType: "REVIEW" | "VERIFICATION"
  subjectId: string
  onFiled: () => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (reason.trim().length < 10) {
      setError("Tell the moderator why, in a sentence or two.")
      return
    }
    setBusy(true)
    setError("")
    try {
      await api.passport.submitAppeal({ subjectType, subjectId, reason: reason.trim() })
      onFiled()
    } catch (cause) {
      setError(readStatus(cause, "Your appeal could not be sent."))
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        className="mt-3 min-h-9 rounded-xl border border-[#D8DED8] px-4 py-2 text-sm font-semibold text-[#1B2A4A] hover:bg-[#F4F6F2]"
        onClick={() => setOpen(true)}
      >
        Appeal this decision
      </button>
    )
  }
  return (
    <form className="mt-3 space-y-3" onSubmit={submit} noValidate>
      <Field id={`appeal-${subjectId}`} label="Why should a moderator look again?">
        <textarea
          id={`appeal-${subjectId}`}
          rows={3}
          autoFocus
          maxLength={2000}
          value={reason}
          onChange={event => setReason(event.target.value)}
          className={inputClass(null)}
        />
      </Field>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy}
          className="min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Sending…" : "Send appeal"}
        </button>
        <button
          type="button"
          disabled={busy}
          className="min-h-9 rounded-xl border border-[#D8DED8] px-4 py-2 text-sm font-semibold text-[#1B2A4A]"
          onClick={() => setOpen(false)}
        >
          Back
        </button>
      </div>
    </form>
  )
}
