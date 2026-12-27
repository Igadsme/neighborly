import { useState } from "react"
import { api, readStatus } from "../api/client"
import type {
  ApiCommunityEvent,
  ApiCommunityPost,
  ApiGiveaway,
  ApiHousing,
  ApiJob,
  ApiLostFound,
  ApiServiceListing,
  HousingCreateInput,
  JobCreateInput,
} from "../api/types"
import { eventLabels, localDateTime } from "../lib/event-time"
import { SERVICE_CATEGORIES } from "../lib/verticals"
import { Modal } from "./a11y"
import { Alert, primaryButton, secondaryButton } from "./account-ui"
import PhotoPicker, { type ShownPhoto } from "./PhotoPicker"
import { mediaSrc } from "../lib/view"
import PostFields, { cents, fieldProblem, lines, type PostField, type PostValues } from "./post-fields"

/** One of the member's own posts, with the row the API returned for it. */
export type EditablePost =
  | { kind: "housing"; row: ApiHousing }
  | { kind: "job"; row: ApiJob }
  | { kind: "service"; row: ApiServiceListing }
  | { kind: "post"; row: ApiCommunityPost }
  | { kind: "event"; row: ApiCommunityEvent }
  | { kind: "lostFound"; row: ApiLostFound }
  | { kind: "giveaway"; row: ApiGiveaway }

/** Details the API stores that are optional when posting a home. */
export const HOUSING_EXTRAS: PostField[] = [
  { name: "sqft", label: "Square feet", kind: "number", hint: "Enter 0 if you do not know." },
  { name: "available", label: "Available from", max: 80 },
  { name: "lease", label: "Lease length", max: 80 },
  { name: "utilities", label: "Utilities", max: 80, hint: "Say \"Included\" if the price covers them." },
  { name: "pets", label: "Pets are welcome", kind: "check" },
  { name: "furnished", label: "Furnished", kind: "check" },
]

export const JOB_EXTRAS: PostField[] = [
  { name: "responsibilities", label: "Key responsibilities", kind: "list", hint: "One per line, up to 12." },
  { name: "tags", label: "Skills", kind: "list", hint: "One per line, up to 12." },
  {
    name: "deadline",
    label: "Apply by",
    max: 80,
    hint: "A date such as 2027-01-31 or January 31, 2027 stops new applications after that day. Leave it empty to keep it open.",
  },
]

export const SERVICE_EXTRAS: PostField[] = [
  { name: "tags", label: "What you cover", kind: "list", hint: "One per line, up to 12." },
]

export function housingExtras(values: PostValues) {
  return {
    sqft: Number(values.sqft) || 0,
    available: String(values.available ?? "").trim(),
    lease: String(values.lease ?? "").trim(),
    utilities: String(values.utilities ?? "").trim(),
    pets: values.pets === true,
    furnished: values.furnished === true,
  }
}

export function jobExtras(values: PostValues) {
  return {
    responsibilities: lines(values.responsibilities).map(line => line.slice(0, 200)),
    tags: lines(values.tags).map(tag => tag.slice(0, 40)),
    deadline: String(values.deadline ?? "").trim(),
  }
}

export function serviceExtras(values: PostValues) {
  return { tags: lines(values.tags).map(tag => tag.slice(0, 40)) }
}

const TITLE: PostField = { name: "title", label: "Title", min: 3, max: 140 }
const DESCRIPTION: PostField = { name: "description", label: "Description", kind: "textarea", min: 10, max: 5000 }
const NEIGHBORHOOD: PostField = { name: "neighborhood", label: "Neighborhood", kind: "neighborhood" }

interface Editor {
  noun: string
  fields: PostField[]
  initial: PostValues
  save: (values: PostValues) => Promise<unknown>
  remove: () => Promise<unknown>
}

function editorFor(post: EditablePost): Editor {
  const id = post.row.id
  switch (post.kind) {
    case "housing": {
      const { row } = post
      return {
        noun: "home",
        fields: [
          TITLE,
          DESCRIPTION,
          { name: "type", label: "Property type", kind: "select", options: ["Apartment", "House", "Condo", "Room", "Studio", "Sublet"] },
          {
            name: "listingType",
            label: "For rent or sale",
            kind: "select",
            options: [
              { value: "rent", label: "For rent" },
              { value: "sale", label: "For sale" },
            ],
          },
          { name: "price", label: "Price", kind: "dollars" },
          { name: "beds", label: "Bedrooms", kind: "number", max: 30 },
          { name: "baths", label: "Bathrooms", kind: "number", max: 30 },
          NEIGHBORHOOD,
          ...HOUSING_EXTRAS,
        ],
        initial: {
          title: row.title,
          description: row.description,
          type: row.type,
          listingType: row.listingType === "sale" ? "sale" : "rent",
          price: String(row.priceCents / 100),
          beds: String(row.beds),
          baths: String(row.baths),
          neighborhood: row.neighborhood,
          sqft: String(row.sqft ?? 0),
          available: row.available ?? "",
          lease: row.lease ?? "",
          utilities: row.utilities ?? "",
          pets: row.pets,
          furnished: row.furnished,
        },
        save: values =>
          api.housing.update(id, {
            title: String(values.title).trim(),
            description: String(values.description).trim(),
            type: values.type as HousingCreateInput["type"],
            listingType: values.listingType as HousingCreateInput["listingType"],
            priceCents: cents(values.price),
            priceUnit: values.listingType === "rent" ? "/mo" : "",
            beds: Number(values.beds),
            baths: Number(values.baths),
            neighborhood: String(values.neighborhood),
            ...housingExtras(values),
          }),
        remove: () => api.housing.remove(id),
      }
    }
    case "job": {
      const { row } = post
      return {
        noun: "job",
        fields: [
          TITLE,
          { name: "company", label: "Company", min: 2, max: 120 },
          DESCRIPTION,
          { name: "type", label: "Job type", kind: "select", options: ["Full-time", "Part-time", "Freelance", "Internship"] },
          { name: "level", label: "Experience level", kind: "select", options: ["Entry", "Mid", "Senior", "Executive"] },
          { name: "remote", label: "Workplace", kind: "select", options: ["On-site", "Hybrid", "Remote"] },
          { name: "salary", label: "Pay", min: 1, max: 40 },
          { name: "location", label: "Location", min: 2, max: 80 },
          ...JOB_EXTRAS,
        ],
        initial: {
          title: row.title,
          company: row.company,
          description: row.description,
          type: row.type,
          level: row.level,
          remote: row.remote,
          salary: row.salary,
          location: row.location,
          responsibilities: (row.responsibilities ?? []).join("\n"),
          tags: (row.tags ?? []).join("\n"),
          deadline: row.deadline ?? "",
        },
        save: values =>
          api.jobs.update(id, {
            title: String(values.title).trim(),
            company: String(values.company).trim(),
            description: String(values.description).trim(),
            type: values.type as JobCreateInput["type"],
            level: String(values.level),
            remote: values.remote as JobCreateInput["remote"],
            salary: String(values.salary).trim(),
            location: String(values.location).trim(),
            ...jobExtras(values),
          }),
        remove: () => api.jobs.remove(id),
      }
    }
    case "service": {
      const { row } = post
      return {
        noun: "service",
        fields: [
          TITLE,
          { name: "businessName", label: "Business name", min: 2, max: 120 },
          DESCRIPTION,
          { name: "category", label: "Service category", kind: "select", options: SERVICE_CATEGORIES },
          { name: "price", label: "Starting price", kind: "dollars" },
          { name: "location", label: "Location", min: 2, max: 120 },
          { name: "availability", label: "Availability", min: 2, max: 80 },
          ...SERVICE_EXTRAS,
        ],
        initial: {
          title: row.title,
          businessName: row.businessName,
          description: row.description,
          category: row.category,
          price: String(row.startingPriceCents / 100),
          location: row.location,
          availability: row.availability,
          tags: (row.tags ?? []).join("\n"),
        },
        save: values =>
          api.services.update(id, {
            title: String(values.title).trim(),
            businessName: String(values.businessName).trim(),
            description: String(values.description).trim(),
            category: String(values.category),
            startingPriceCents: cents(values.price),
            location: String(values.location).trim(),
            availability: String(values.availability).trim(),
            ...serviceExtras(values),
          }),
        remove: () => api.services.remove(id),
      }
    }
    case "post": {
      const { row } = post
      return {
        noun: "post",
        fields: [TITLE, { name: "body", label: "Post", kind: "textarea", min: 10, max: 5000 }, NEIGHBORHOOD],
        initial: { title: row.title, body: row.body, neighborhood: row.neighborhood },
        save: values =>
          api.community.updatePost(id, {
            title: String(values.title).trim(),
            body: String(values.body).trim(),
            neighborhood: String(values.neighborhood),
          }),
        remove: () => api.community.removePost(id),
      }
    }
    case "event": {
      const { row } = post
      return {
        noun: "event",
        fields: [
          TITLE,
          { name: "startsAt", label: "Date and time", kind: "datetime" },
          NEIGHBORHOOD,
          {
            name: "description",
            label: "Details (optional)",
            kind: "textarea",
            max: 2000,
            hint: "Anyone can read this. Name a public place, not a home address.",
          },
        ],
        initial: {
          title: row.title,
          startsAt: localDateTime(row.startsAt),
          neighborhood: row.neighborhood,
          description: row.description ?? "",
        },
        save: values => {
          const start = new Date(String(values.startsAt))
          return api.community.updateEvent(id, {
            title: String(values.title).trim(),
            description: String(values.description).trim(),
            neighborhood: String(values.neighborhood),
            startsAt: start.toISOString(),
            ...eventLabels(start),
          })
        },
        remove: () => api.community.removeEvent(id),
      }
    }
    case "lostFound": {
      const { row } = post
      return {
        noun: "lost and found post",
        fields: [
          {
            name: "type",
            label: "Lost or found",
            kind: "select",
            options: [
              { value: "lost", label: "Lost" },
              { value: "found", label: "Found" },
            ],
          },
          { name: "item", label: "Item", min: 3, max: 200 },
          NEIGHBORHOOD,
        ],
        initial: { type: row.type, item: row.item, neighborhood: row.neighborhood },
        save: values =>
          api.community.updateLostFound(id, {
            type: values.type as "lost" | "found",
            item: String(values.item).trim(),
            neighborhood: String(values.neighborhood),
          }),
        remove: () => api.community.removeLostFound(id),
      }
    }
    case "giveaway": {
      const { row } = post
      return {
        noun: "giveaway",
        fields: [{ name: "item", label: "Item", min: 3, max: 200 }, NEIGHBORHOOD],
        initial: { item: row.item, neighborhood: row.neighborhood },
        save: values =>
          api.community.updateGiveaway(id, {
            item: String(values.item).trim(),
            neighborhood: String(values.neighborhood),
          }),
        remove: () => api.community.removeGiveaway(id),
      }
    }
  }
}

/** The photos a home or a service already has, as the editor shows them. */
function photosOf(post: EditablePost): ShownPhoto[] {
  const params = "w=200&h=200&fit=crop&auto=format"
  if (post.kind === "housing") {
    return post.row.images.flatMap(image => {
      const src = mediaSrc(image.url || image.objectKey || undefined, params)
      return image.id && src ? [{ id: image.id, src }] : []
    })
  }
  if (post.kind === "service") {
    const src = mediaSrc(post.row.image || undefined, params)
    return src ? [{ id: "current", src }] : []
  }
  return []
}

/** Lets the person who posted something change it or take it down. */
export default function PostEditor({
  post,
  onClose,
  onDone,
}: {
  post: EditablePost
  onClose: () => void
  /** Called once the server has the change, so the screen can load it again. */
  onDone: (message: string) => void
}) {
  const [editor] = useState(() => editorFor(post))
  const [values, setValues] = useState(editor.initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirming, setConfirming] = useState(false)
  // Homes keep several photos and a service keeps one. Other posts have none.
  const photoRoom = post.kind === "housing" ? 8 : post.kind === "service" ? 1 : 0
  const [savedPhotos, setSavedPhotos] = useState<ShownPhoto[]>(() => photosOf(post))
  const [newPhotos, setNewPhotos] = useState<File[]>([])

  /** Removes the photos taken off, then uploads the ones added. */
  async function savePhotos() {
    if (post.kind === "housing") {
      for (const photo of photosOf(post)) {
        if (!savedPhotos.some(kept => kept.id === photo.id)) await api.housing.removePhoto(post.row.id, photo.id)
      }
      for (const file of newPhotos) await api.housing.addPhoto(post.row.id, file)
    }
    if (post.kind === "service") {
      if (newPhotos[0]) await api.services.setPhoto(post.row.id, newPhotos[0])
      else if (post.row.image && !savedPhotos.length) await api.services.removePhoto(post.row.id)
    }
  }

  async function run(action: () => Promise<unknown>, done: string, failed: string) {
    setBusy(true)
    setError("")
    try {
      await action()
      onDone(done)
    } catch (cause) {
      setError(readStatus(cause, failed))
      setBusy(false)
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const problem = fieldProblem(editor.fields, values)
    if (problem) return setError(problem)
    void run(
      async () => {
        await editor.save(values)
        await savePhotos()
      },
      "Your changes are saved.",
      "Your changes could not be saved.",
    )
  }

  return (
    <Modal open onClose={onClose} title={`Edit your ${editor.noun}`}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <PostFields
          idPrefix="edit"
          fields={editor.fields}
          values={values}
          onChange={(name, value) => setValues(current => ({ ...current, [name]: value }))}
        />
        {photoRoom > 0 && (
          <PhotoPicker
            label={post.kind === "housing" ? "Photos of the home" : "A photo of your work"}
            max={photoRoom}
            files={newPhotos}
            onChange={setNewPhotos}
            saved={savedPhotos}
            onRemoveSaved={id => setSavedPhotos(current => current.filter(photo => photo.id !== id))}
          />
        )}
        {error && <Alert tone="error">{error}</Alert>}
        <button type="submit" className={primaryButton()} disabled={busy}>
          {busy ? "Working…" : "Save changes"}
        </button>
        {confirming ? (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="text-sm text-red-800">Neighbors will no longer see this. You cannot undo it.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={busy}
                className="min-h-11 rounded-xl bg-red-700 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60"
                onClick={() => void run(editor.remove, `Your ${editor.noun} was removed.`, "This could not be removed.")}
              >
                Yes, remove it
              </button>
              <button type="button" disabled={busy} className={secondaryButton()} onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className={secondaryButton()} disabled={busy} onClick={() => setConfirming(true)}>
            Remove this {editor.noun}
          </button>
        )}
      </form>
    </Modal>
  )
}
