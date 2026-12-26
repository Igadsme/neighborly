import { useState } from "react"
import { readStatus } from "../api/client"
import { useSaved } from "../lib/saved"
import { Button } from "./ui"

/** Following is private: the other person is not told, and nobody else can see it. */
export default function FollowButton({ userId, name, fullWidth }: { userId: string; name: string; fullWidth?: boolean }) {
  const follows = useSaved("neighbor")
  const [error, setError] = useState("")
  const following = follows.has(userId)
  return (
    <span className={fullWidth ? "block" : "inline-block"}>
      <Button
        variant={following ? "primary" : "soft"}
        size="sm"
        fullWidth={fullWidth}
        disabled={!follows.ready}
        aria-pressed={following}
        aria-label={`${following ? "Following" : "Follow"} ${name}`}
        onClick={() => {
          setError("")
          follows.toggle(userId).catch((cause: unknown) => setError(readStatus(cause, "Following is unavailable right now.")))
        }}
      >
        {following ? "✓ Following" : "Follow"}
      </Button>
      {error && (
        <span role="alert" className="mt-1 block text-xs text-[#A63D27]">
          {error}
        </span>
      )}
    </span>
  )
}
