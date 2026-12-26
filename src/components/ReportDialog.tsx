import { useState } from "react"
import { api, readStatus } from "../api/client"
import { Modal } from "./a11y"
import { Alert, Field, inputClass, primaryButton } from "./account-ui"

type ReportInput = Parameters<typeof api.safety.report>[0]
export type ReportTarget = Pick<ReportInput, "targetType" | "targetId">

const REASONS: Array<{ value: ReportInput["reason"]; label: string }> = [
  { value: "SCAM", label: "It looks like a scam" },
  { value: "SPAM", label: "It is spam" },
  { value: "HARASSMENT", label: "Harassment or threats" },
  { value: "INAPPROPRIATE", label: "Inappropriate content" },
  { value: "OTHER", label: "Something else" },
]

/** Asks what is wrong before anything reaches the people who review reports. */
export default function ReportDialog({
  target,
  title,
  onClose,
  onSent,
}: {
  target: ReportTarget
  title: string
  onClose: () => void
  onSent: () => void
}) {
  const [reason, setReason] = useState<ReportInput["reason"] | "">("")
  const [details, setDetails] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!reason) return setError("Choose a reason.")
    setBusy(true)
    setError("")
    try {
      await api.safety.report({ ...target, reason, ...(details.trim() ? { details: details.trim() } : {}) })
      onSent()
    } catch (cause) {
      setError(readStatus(cause, "Unable to submit this report."))
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={title}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <p className="text-sm text-[#5C6E8A]">
          Neighborly staff review reports. The person you report is not told who sent it.
        </p>
        <Field id="report-reason" label="What is wrong?">
          <select
            id="report-reason"
            value={reason}
            onChange={event => setReason(event.target.value as ReportInput["reason"])}
            className={inputClass(null)}
          >
            <option value="">Choose a reason</option>
            {REASONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field id="report-details" label="Details (optional)">
          <textarea
            id="report-details"
            rows={3}
            maxLength={2000}
            value={details}
            onChange={event => setDetails(event.target.value)}
            className={inputClass(null)}
          />
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
        <button type="submit" className={primaryButton()} disabled={busy}>
          {busy ? "Sending…" : "Send report"}
        </button>
      </form>
    </Modal>
  )
}
