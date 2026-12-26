import { useId, useState, type FormEvent } from "react"
import { api, readStatus } from "../../api/client"
import { Field, inputClass, primaryButton, secondaryButton } from "../account-ui"

interface CounterFormProps {
  offerId: string
  onSent: () => void
  onCancel: () => void
}

/** Proposes a new amount to the other person. Used by both sides of an offer. */
export default function CounterForm({ offerId, onSent, onCancel }: CounterFormProps) {
  const id = useId()
  const [amount, setAmount] = useState("")
  const [message, setMessage] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = Number(amount)
    if (amount.trim() === "" || !Number.isFinite(value) || value < 0) {
      setError("Enter the amount you want to propose.")
      return
    }
    if (!message.trim()) {
      setError("Add a short message so they know what changed.")
      return
    }
    setSending(true)
    setError(null)
    try {
      await api.requests.counterOffer(offerId, {
        amountCents: Math.round(value * 100),
        message: message.trim(),
      })
      onSent()
    } catch (cause) {
      setError(readStatus(cause, "That counteroffer could not be sent."))
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label="Counteroffer"
      className="space-y-3 rounded-xl border border-[#E8E6DF] bg-[#FAFAF7] p-4"
      noValidate
    >
      <Field id={`${id}-amount`} label="Your amount ($)">
        <input
          id={`${id}-amount`}
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className={inputClass(null)}
        />
      </Field>
      <Field id={`${id}-message`} label="Message" error={error}>
        <textarea
          id={`${id}-message`}
          rows={2}
          maxLength={4000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          className={inputClass(error)}
        />
      </Field>
      <div className="flex gap-2">
        <button type="submit" className={primaryButton()} disabled={sending}>
          {sending ? "Sending…" : "Send counteroffer"}
        </button>
        <button type="button" className={secondaryButton()} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
