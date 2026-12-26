import { useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import { Alert, Field, inputClass } from "../../components/account-ui"

/** What everyone sees: the date and time as the organizer entered them. */
function labels(start: Date) {
  return {
    dateLabel: start.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
    timeLabel: start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
  }
}

export default function EventComposer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [startsAt, setStartsAt] = useState("")
  const [neighborhood, setNeighborhood] = useState("")
  const [names, setNames] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    Promise.all([api.neighborhoods.list(), api.auth.me().catch(() => null)])
      .then(([centers, me]) => {
        if (!active) return
        const available = centers.map(center => center.name)
        const home = me?.profile?.neighborhood ?? ""
        setNames(available)
        setNeighborhood(current => current || (available.includes(home) ? home : ""))
      })
      .catch((cause: unknown) => {
        if (active) setError(readStatus(cause, "Neighborhoods could not be loaded."))
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const start = new Date(startsAt)
    if (title.trim().length < 3) return setError("Add a title of at least 3 characters.")
    if (!startsAt || Number.isNaN(start.getTime()) || start.getTime() <= Date.now()) {
      return setError("Choose a date and time in the future.")
    }
    if (!neighborhood) return setError("Choose a neighborhood.")
    setBusy(true)
    setError("")
    try {
      await api.community.createEvent({
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        neighborhood,
        city: "Atlanta",
        startsAt: start.toISOString(),
        ...labels(start),
      })
      onCreated()
    } catch (cause) {
      setError(readStatus(cause, "This event could not be published."))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 backdrop-blur-sm md:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-composer-title"
        className="max-h-[90vh] w-full max-w-md animate-fade-in-up overflow-y-auto rounded-3xl bg-white p-6"
      >
        <h2 id="event-composer-title" className="mb-4 font-display text-xl font-semibold text-[#1B2A4A]">
          Create an event
        </h2>
        <form className="space-y-4" onSubmit={submit} noValidate>
          <Field id="event-title" label="Title">
            <input
              id="event-title"
              autoFocus
              maxLength={160}
              value={title}
              onChange={event => setTitle(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          <Field id="event-start" label="Date and time">
            <input
              id="event-start"
              type="datetime-local"
              value={startsAt}
              onChange={event => setStartsAt(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          <Field id="event-neighborhood" label="Neighborhood">
            <select
              id="event-neighborhood"
              value={neighborhood}
              onChange={event => setNeighborhood(event.target.value)}
              className={inputClass(null)}
            >
              <option value="">Choose a neighborhood</option>
              {names.map(name => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </Field>
          <Field
            id="event-description"
            label="Details (optional)"
            hint="Anyone can read this. Name a public place, not a home address."
          >
            <textarea
              id="event-description"
              rows={3}
              maxLength={2000}
              value={description}
              onChange={event => setDescription(event.target.value)}
              className={inputClass(null)}
            />
          </Field>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy}
              className="min-h-11 rounded-xl bg-[#2D6A4F] px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Publishing…" : "Publish event"}
            </button>
            <button
              type="button"
              disabled={busy}
              className="min-h-11 rounded-xl border border-[#D8DED8] px-5 py-2 text-sm font-semibold text-[#1B2A4A]"
              onClick={onClose}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
