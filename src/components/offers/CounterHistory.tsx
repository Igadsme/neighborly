import type { ApiCounterOffer } from "../../api/types"
import { dollars, relativeTime } from "../../lib/view"

interface CounterHistoryProps {
  counters?: ApiCounterOffer[]
  viewerId: string
  otherName: string
}

/** Every counteroffer so far, oldest first, so both sides see the same terms. */
export default function CounterHistory({ counters, viewerId, otherName }: CounterHistoryProps) {
  if (!counters?.length) return null
  return (
    <ol aria-label="Counteroffers" className="mt-3 space-y-2 border-l-2 border-[#D8F3DC] pl-3">
      {counters.map((counter) => (
        <li key={counter.id} className="text-sm text-[#1B2A4A]">
          <span className="font-semibold">
            {counter.fromUserId === viewerId ? "You" : otherName} countered
            {counter.amountCents == null ? "" : ` $${dollars(counter.amountCents)}`}
          </span>
          <span className="text-xs text-[#5C6E8A]"> · {relativeTime(counter.createdAt)}</span>
          <p className="whitespace-pre-wrap text-[#5C6E8A]">{counter.message}</p>
        </li>
      ))}
    </ol>
  )
}
