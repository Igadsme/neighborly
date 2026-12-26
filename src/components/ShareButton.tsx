import { useState } from "react"
import { copyShareUrl } from "../lib/paths"
import { Icon } from "./ui"

/** Copies a link to one post, and says whether that worked. */
export default function ShareButton({ path, name, compact }: { path: string; name: string; compact?: boolean }) {
  const [note, setNote] = useState("")
  async function share() {
    const result = await copyShareUrl(path)
    setNote(result === "copied" ? "Link copied" : "Copying is blocked in this browser")
    window.setTimeout(() => setNote(""), 2500)
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={event => {
          event.stopPropagation()
          void share()
        }}
        aria-label={`Share: ${name}`}
        title="Copy a link"
        className={
          compact
            ? "flex h-8 w-8 items-center justify-center rounded-lg text-[#5C6E8A] hover:text-[#1B2A4A]"
            : "flex h-10 w-10 items-center justify-center rounded-full bg-[#F5F4EF] transition-colors hover:bg-[#EEF0F5]"
        }
      >
        <Icon name="share" size={compact ? 13 : 16} />
      </button>
      <span role="status" className="text-xs text-[#2D6A4F]">
        {note}
      </span>
    </span>
  )
}
