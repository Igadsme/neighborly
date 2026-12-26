import { useState } from "react"
import type { ReviewableExchange } from "../api/types"
import { Field, inputClass, primaryButton } from "./account-ui"

/** Writes one review of the other person in a completed exchange. */
export default function ReviewComposer({
  exchange,
  busy,
  onSubmit
}: {
  exchange: ReviewableExchange
  busy: boolean
  onSubmit: (rating: number, body: string) => void
}) {
  const [rating, setRating] = useState(5)
  const [body, setBody] = useState("")
  return (
    <form
      className="space-y-3 rounded-2xl border border-[#E8E6DF] bg-white p-4"
      onSubmit={event => {
        event.preventDefault()
        onSubmit(rating, body)
      }}
      noValidate
    >
      <p className="text-sm font-medium text-[#1B2A4A]">
        Exchange with{" "}
        {exchange.counterparty?.profile?.displayName ||
          exchange.counterparty?.profile?.firstName ||
          "a neighbor"}
      </p>
      <p className="text-xs text-[#5C6E8A]">
        Completed {new Date(exchange.completedAt).toLocaleDateString()}
      </p>
      <Field id={`rating-${exchange.transactionId}`} label="Rating">
        <select
          id={`rating-${exchange.transactionId}`}
          value={rating}
          onChange={event => setRating(Number(event.target.value))}
          className={inputClass(null)}
        >
          {[5, 4, 3, 2, 1].map(value => (
            <option key={value} value={value}>
              {value} star{value === 1 ? "" : "s"}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`body-${exchange.transactionId}`} label="What was it like?">
        <textarea
          id={`body-${exchange.transactionId}`}
          rows={3}
          value={body}
          onChange={event => setBody(event.target.value)}
          className={inputClass(null)}
        />
      </Field>
      <button type="submit" className={primaryButton()} disabled={busy}>
        {busy ? "Saving…" : "Write review"}
      </button>
      <p className="text-xs text-[#5C6E8A]">
        Your review appears once they review too, or after your publication window closes. It is not
        a way to pressure anyone.
      </p>
    </form>
  )
}
