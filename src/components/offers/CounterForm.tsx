import { useId, useState, type FormEvent } from "react"
import { api, readStatus } from "../../api/client"
import type { ApiScopedOffer } from "../../api/types"
import { Field, inputClass, primaryButton, secondaryButton } from "../account-ui"

interface CounterFormProps {
  offerId: string
  /** Set when the person who made the offer is changing it, before any reply. */
  editing?: Pick<ApiScopedOffer, "amountCents" | "message">
  onSent: () => void
  onCancel: () => void
}

/** Proposes a new amount to the other person, or changes an offer nobody has answered yet. */
export default function CounterForm({ offerId, editing, onSent, onCancel }: CounterFormProps) {
  const id = useId()
  const [amount, setAmount] = useState(editing?.amountCents != null ? String(editing.amountCents / 100) : "")
  const [message, setMessage] = useState(editing?.message ?? "")
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const value = Number(amount)
    const blank = amount.trim() === ""
    // An offer sent without an amount may stay that way.
    const mayBeBlank = editing !== undefined && editing.amountCents == null
    if ((blank && !mayBeBlank) || !Number.isFinite(value) || value < 0) {
      setError("Enter the amount you want to propose.")
      return
    }
    if (message.trim().length < (editing ? 2 : 1)) {
      setError(editing ? "Tell the requester what you are offering." : "Add a short message so they know what changed.")
      return
    }
    setSending(true)
    setError(null)
    try {
      const terms = {
        ...(blank ? {} : { amountCents: Math.round(value * 100) }),
        message: message.trim(),
      }
      if (editing) await api.requests.editOffer(offerId, terms)
      else await api.requests.counterOffer(offerId, terms)
      onSent()
    } catch (cause) {
      setError(readStatus(cause, editing ? "Your offer could not be changed." : "That counteroffer could not be sent."))
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label={editing ? "Change your offer" : "Counteroffer"}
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
          {sending ? "Sending…" : editing ? "Save offer" : "Send counteroffer"}
        </button>
        <button type="button" className={secondaryButton()} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
