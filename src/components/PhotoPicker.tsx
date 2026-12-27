import { useEffect, useId, useMemo, useState } from "react"
import { readStatus } from "../api/client"
import { ACCEPTED_IMAGE_TYPES } from "./listing/ImageManager"
import { Alert } from "./account-ui"

const MAX_BYTES = 5 * 1024 * 1024

export interface ShownPhoto {
  id: string
  src: string
}

interface PhotoPickerProps {
  /** What the photos are of, for the label: "Photos of the home". */
  label: string
  /** How many photos the post can hold in all, saved ones included. */
  max: number
  /** Photos chosen here and not uploaded yet. */
  files: File[]
  onChange: (files: File[]) => void
  /** Photos the post already has. */
  saved?: ShownPhoto[]
  onRemoveSaved?: (id: string) => void
  hint?: string
}

/** A preview URL for a chosen file, where the browser can make one. */
function previewOf(file: File) {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : ""
}

/**
 * Lets someone pick photos while they fill in a form. Nothing is uploaded
 * here: the form uploads them once the post exists, with `uploadEach`.
 */
export default function PhotoPicker({ label, max, files, onChange, saved = [], onRemoveSaved, hint }: PhotoPickerProps) {
  const inputId = useId()
  const [error, setError] = useState("")
  const previews = useMemo(() => files.map(previewOf), [files])
  useEffect(
    () => () => previews.forEach(url => url && typeof URL.revokeObjectURL === "function" && URL.revokeObjectURL(url)),
    [previews],
  )
  const room = max - saved.length - files.length

  function choose(list: FileList | null) {
    setError("")
    const chosen = Array.from(list ?? [])
    const accepted: File[] = []
    for (const file of chosen) {
      if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
        setError(`${file.name} is not a JPEG, PNG or WebP photo.`)
        continue
      }
      if (file.size > MAX_BYTES) {
        setError(`${file.name} is larger than 5 MB.`)
        continue
      }
      accepted.push(file)
    }
    if (accepted.length > room) {
      setError(max === 1 ? "Only one photo fits here." : `Up to ${max} photos fit here.`)
    }
    if (accepted.length) onChange([...files, ...accepted.slice(0, Math.max(room, 0))])
  }

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="block text-sm font-medium text-[#1B2A4A]">
        {label}
      </label>
      {hint && <p className="text-xs text-[#5A6B85]">{hint}</p>}
      {(saved.length > 0 || files.length > 0) && (
        <ul className="flex flex-wrap gap-2" aria-label={label}>
          {saved.map(photo => (
            <li key={photo.id} className="relative">
              <img src={photo.src} alt="" className="h-20 w-20 rounded-lg object-cover bg-[#EEF0F5]" />
              {onRemoveSaved && (
                <button
                  type="button"
                  onClick={() => onRemoveSaved(photo.id)}
                  className="mt-1 block text-xs font-medium text-[#B42318] hover:underline"
                >
                  Remove saved photo
                </button>
              )}
            </li>
          ))}
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="relative">
              {previews[index] ? (
                <img src={previews[index]} alt="" className="h-20 w-20 rounded-lg object-cover bg-[#EEF0F5]" />
              ) : (
                <span className="flex h-20 w-20 items-center justify-center rounded-lg bg-[#EEF0F5] p-1 text-center text-[10px] text-[#5A6B85]">
                  {file.name}
                </span>
              )}
              <button
                type="button"
                onClick={() => onChange(files.filter((_, at) => at !== index))}
                className="mt-1 block text-xs font-medium text-[#B42318] hover:underline"
              >
                Remove {file.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {room > 0 && (
        <input
          id={inputId}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(",")}
          multiple={max > 1}
          onChange={event => {
            choose(event.target.files)
            event.target.value = ""
          }}
          className="block text-sm text-[#5A6B85] file:mr-3 file:rounded-lg file:border-0 file:bg-[#EEF6F1] file:px-3 file:py-2 file:text-sm file:font-semibold file:text-[#2D6A4F]"
        />
      )}
      {error && <Alert tone="error">{error}</Alert>}
    </div>
  )
}

/**
 * Uploads each chosen photo in turn. A failed photo does not stop the rest,
 * and the message says which ones did not make it.
 */
export async function uploadEach(files: File[], upload: (file: File) => Promise<unknown>): Promise<string | null> {
  const failed: string[] = []
  let reason = ""
  for (const file of files) {
    try {
      await upload(file)
    } catch (cause) {
      failed.push(file.name)
      reason = readStatus(cause, "The upload did not finish.")
    }
  }
  if (!failed.length) return null
  return `Your post was saved, but ${failed.length === 1 ? "this photo" : "these photos"} did not upload: ${failed.join(", ")}. ${reason}`
}
