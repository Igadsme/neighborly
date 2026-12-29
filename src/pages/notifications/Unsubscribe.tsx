import { useState } from "react"
import { api, readError } from "../../api/client"
import { Alert, primaryButton, ScreenTitle, secondaryButton } from "../../components/account-ui"

/**
 * Where the unsubscribe link in a notification email lands. Opening the page
 * changes nothing: some mail scanners open every link, so the change waits for
 * the person to press the button. Mail apps with one-click unsubscribe call
 * the API directly instead.
 */
export default function Unsubscribe({ query, onNavigate }: { query: string | null; onNavigate: (page: string) => void }) {
  const params = new URLSearchParams(query ?? "")
  const userId = params.get("u") ?? ""
  const token = params.get("t") ?? ""
  const [state, setState] = useState<"ready" | "working" | "done">("ready")
  const [error, setError] = useState("")

  async function confirm() {
    setState("working")
    setError("")
    try {
      await api.email.unsubscribe(userId, token)
      setState("done")
    } catch (cause) {
      setError(readError(cause, "That did not work. Try the link again, or turn emails off in your notification settings."))
      setState("ready")
    }
  }

  return (
    <section className="mx-auto w-full max-w-md px-6 py-16">
      <ScreenTitle title="Stop notification emails" subtitle="You will still see notifications in the app." />
      <div className="mt-8 space-y-5">
        {!userId || !token ? (
          <Alert tone="error">
            This link is missing part of its address. Open it again from the email, or change your choices in notification
            settings.
          </Alert>
        ) : state === "done" ? (
          <Alert tone="success">
            Done. Neighborly will not send you notification emails. Emails about your account, such as password resets,
            still arrive.
          </Alert>
        ) : (
          <>
            {error && <Alert tone="error">{error}</Alert>}
            <p className="text-sm text-[#33415C]">
              Emails about your account, such as confirming your address or resetting your password, will still arrive.
            </p>
            <button type="button" className={primaryButton()} onClick={() => void confirm()} disabled={state === "working"}>
              {state === "working" ? "Turning off…" : "Turn off notification emails"}
            </button>
          </>
        )}
        <button type="button" className={secondaryButton()} onClick={() => onNavigate("notification-preferences")}>
          Choose which emails you get
        </button>
      </div>
    </section>
  )
}
