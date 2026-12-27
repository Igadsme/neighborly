import { useState } from "react"
import { api, readStatus } from "../api/client"
import type { ApiHousing } from "../api/types"
import { housingCard } from "../lib/verticals"
import { mediaSrc } from "../lib/view"
import { Modal } from "./a11y"
import { Alert, Field, inputClass, primaryButton } from "./account-ui"
import ShareButton from "./ShareButton"
import { Badge, Button, SaveButton } from "./ui"
import { ReportButton } from "./ReportDialog"

/** Everything the owner wrote about a home. The card has room for only part of it. */
export function HousingDetail({
  row,
  mine,
  onClose,
  onMessage,
  onTour,
  onEdit,
  onOwner,
  onReport,
}: {
  row: ApiHousing
  mine: boolean
  onClose: () => void
  onMessage: () => void
  onTour: () => void
  onEdit: () => void
  onOwner: () => void
  /** Closes the detail and opens the report dialog in its place. */
  onReport?: () => void
}) {
  const home = housingCard(row)
  const [photoIndex, setPhotoIndex] = useState(0)
  const photo = mediaSrc(home.images[photoIndex], "w=1000&h=600&fit=crop&auto=format")
  const facts = [
    ["Type", home.type],
    ["Bedrooms", home.beds === 0 ? "Studio" : String(home.beds)],
    ["Bathrooms", String(home.baths)],
    ["Size", home.sqft > 0 ? `${home.sqft.toLocaleString()} sqft` : "Not given"],
    ["Available", home.available],
    ["Lease", home.lease],
    ["Utilities", home.utilities],
    ["Pets", home.pets ? "Welcome" : "Not listed as allowed"],
    ["Furnished", home.furnished ? "Yes" : "No"],
  ]
  return (
    <Modal open onClose={onClose} title={home.title}>
      <div className="space-y-4">
        {photo && <img src={photo} alt={home.title} className="h-56 w-full rounded-2xl object-cover" />}
        {home.images.length > 1 && (
          <div className="flex gap-2">
            {home.images.map((_, index) => (
              <button
                key={index}
                type="button"
                aria-label={`Photo ${index + 1}`}
                aria-pressed={index === photoIndex}
                onClick={() => setPhotoIndex(index)}
                className={`h-8 w-8 rounded-lg text-xs font-semibold ${index === photoIndex ? "bg-[#2D6A4F] text-white" : "bg-[#F5F4EF] text-[#5C6E8A]"}`}
              >
                {index + 1}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-2xl font-semibold text-[#1B2A4A]">
              ${home.price.toLocaleString()}
              <span className="text-sm font-normal text-[#5C6E8A]">{home.priceUnit}</span>
            </p>
            <p className="text-sm text-[#5C6E8A]">{home.neighborhood}</p>
          </div>
          <div className="relative flex items-center gap-2">
            <Badge variant={home.listingType === "rent" ? "blue" : "green"}>
              {home.listingType === "rent" ? "For Rent" : "For Sale"}
            </Badge>
            <SaveButton kind="housing" id={row.id} name={home.title} className="h-10 w-10 bg-[#F5F4EF]" />
            <ShareButton path={`/housing?open=${row.id}`} name={home.title} />
          </div>
        </div>
        <p className="whitespace-pre-line text-sm leading-relaxed text-[#5C6E8A]">{row.description}</p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="rounded-xl bg-[#F5F4EF] p-3">
              <dt className="text-xs text-[#5C6E8A]">{label}</dt>
              <dd className="text-sm font-semibold text-[#1B2A4A]">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-[#5C6E8A]">
          Listed by{" "}
          <button type="button" onClick={onOwner} className="font-semibold text-[#2D6A4F] hover:underline">
            {home.seller.name}
          </button>
        </p>
        {mine ? (
          <Button variant="primary" fullWidth onClick={onEdit}>
            Edit your home
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" fullWidth onClick={onTour}>
              Ask for a tour
            </Button>
            <Button variant="primary" fullWidth onClick={onMessage}>
              Message
            </Button>
          </div>
        )}
        {!mine && onReport && <ReportButton label={`Report this home: ${home.title}`} onClick={onReport} />}
      </div>
    </Modal>
  )
}

/** Asks the owner for a visit. The owner answers in the conversation it opens. */
export function TourRequest({
  row,
  onClose,
  onSent,
}: {
  row: ApiHousing
  onClose: () => void
  onSent: (conversationId: string) => void
}) {
  const [date, setDate] = useState("")
  const [time, setTime] = useState("Morning")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const today = new Date()
  const earliest = new Date(today.getTime() - today.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!date || date < earliest) return setError("Choose a day from today on.")
    setBusy(true)
    setError("")
    const day = new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
    })
    try {
      const result = await api.conversations.create({
        participantId: row.owner.id,
        body: [`Hi, could I tour "${row.title}" on ${day}, in the ${time.toLowerCase()}?`, note.trim()]
          .filter(Boolean)
          .join(" "),
      })
      onSent(result.conversation.id)
    } catch (cause) {
      setError(readStatus(cause, "Your tour request could not be sent."))
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Ask for a tour">
      <form className="space-y-4" onSubmit={submit} noValidate>
        <p className="text-sm text-[#5C6E8A]">
          This sends a message about {row.title}. The visit is not booked until the owner agrees.
        </p>
        <Field id="tour-date" label="Day">
          <input
            id="tour-date"
            type="date"
            min={earliest}
            value={date}
            onChange={event => setDate(event.target.value)}
            className={inputClass(null)}
          />
        </Field>
        <Field id="tour-time" label="Time of day">
          <select id="tour-time" value={time} onChange={event => setTime(event.target.value)} className={inputClass(null)}>
            {["Morning", "Afternoon", "Evening"].map(option => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </Field>
        <Field id="tour-note" label="Anything else (optional)">
          <textarea
            id="tour-note"
            rows={3}
            maxLength={500}
            value={note}
            onChange={event => setNote(event.target.value)}
            className={inputClass(null)}
          />
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
        <button type="submit" className={primaryButton()} disabled={busy}>
          {busy ? "Sending…" : "Send tour request"}
        </button>
      </form>
    </Modal>
  )
}
