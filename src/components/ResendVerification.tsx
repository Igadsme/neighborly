import { useState } from "react"
import { api, readError } from "../api/client"
import { Alert, primaryButton } from "./account-ui"

/**
 * Sends another confirmation email. The API only does this for a signed-in
 * member, because it has to know whose address to confirm.
 */
export default function ResendVerification({ className = primaryButton() }: { className?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [sent, setSent] = useState(false)

  if (!api.auth.hasSession()) {
    return <Alert tone="info">Sign in first, then you can ask for a new link from your dashboard.</Alert>
  }

  async function send() {
    setBusy(true)
    setError("")
    try {
      await api.auth.resendVerification()
      setSent(true)
    } catch (cause) {
      setError(readError(cause, "A new link could not be sent."))
    } finally {
      setBusy(false)
    }
  }

  if (sent) return <Alert tone="success">We sent a new link to your email address.</Alert>
  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      <button type="button" className={className} disabled={busy} onClick={() => void send()}>
        {busy ? "Sending…" : "Send a new link"}
      </button>
    </div>
  )
}
