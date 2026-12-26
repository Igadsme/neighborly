import { useEffect, useRef } from "react"
import { Icon } from "./ui"

/** Shows one photo as large as the screen allows, with the whole picture in view. */
export default function PhotoViewer({
  photos,
  index,
  title,
  onIndex,
  onClose,
}: {
  photos: string[]
  index: number
  title: string
  onIndex: (index: number) => void
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const step = (by: number) => onIndex((index + by + photos.length) % photos.length)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    return () => opener?.focus?.()
  }, [])

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") return onClose()
    if (event.key === "ArrowRight") return step(1)
    if (event.key === "ArrowLeft") return step(-1)
    if (event.key !== "Tab") return
    // Keeps focus inside the viewer until it is closed.
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"))
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.shiftKey ? at - 1 : at + 1
    event.preventDefault()
    buttons[(next + buttons.length) % buttons.length]?.focus()
  }

  const round = "flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-[#1B2A4A]"
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Photos of ${title}`}
      onKeyDown={onKeyDown}
      onClick={event => {
        if (event.target === event.currentTarget) onClose()
      }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4"
    >
      <img src={photos[index]} alt={`${title}, photo ${index + 1} of ${photos.length}`} className="max-h-full max-w-full object-contain" />
      <button ref={closeRef} type="button" aria-label="Close photos" onClick={onClose} className={`absolute right-4 top-4 ${round}`}>
        <Icon name="x" size={18} />
      </button>
      {photos.length > 1 && (
        <>
          <button type="button" aria-label="Previous photo" onClick={() => step(-1)} className={`absolute left-4 top-1/2 -translate-y-1/2 ${round}`}>
            <Icon name="chevronRight" size={18} className="rotate-180" />
          </button>
          <button type="button" aria-label="Next photo" onClick={() => step(1)} className={`absolute right-4 top-1/2 -translate-y-1/2 ${round}`}>
            <Icon name="chevronRight" size={18} />
          </button>
        </>
      )}
    </div>
  )
}
