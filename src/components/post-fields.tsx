import NeighborhoodSelect from "./NeighborhoodSelect"
import { Field, inputClass } from "./account-ui"

export type PostValue = string | boolean
export type PostValues = Record<string, PostValue>

export interface PostField {
  name: string
  label: string
  /** `list` is one item per line, and `dollars` is a price typed in dollars. */
  kind?: "text" | "textarea" | "select" | "number" | "dollars" | "list" | "datetime" | "neighborhood" | "check"
  options?: ReadonlyArray<string | { value: string; label: string }>
  hint?: string
  /** Shortest text the API accepts. Anything above zero makes the field required. */
  min?: number
  max?: number
}

/** Up to twelve non-empty lines, as the API stores them. */
export function lines(value: PostValue | undefined): string[] {
  return String(value ?? "")
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .slice(0, 12)
}

/** Leaves out what nobody filled in, so a new post stores nothing it was not told. */
export function filledIn<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : Boolean(value))),
  ) as Partial<T>
}

export function cents(value: PostValue | undefined): number {
  return Math.round(Number(value) * 100)
}

/** What a person has to put right before saving, or nothing. */
export function fieldProblem(fields: readonly PostField[], values: PostValues): string {
  for (const { name, label, kind = "text", min = 0, max = kind === "number" ? 100_000 : undefined } of fields) {
    if (kind === "check") continue
    const value = String(values[name] ?? "").trim()
    if (kind === "dollars" || kind === "number") {
      const amount = Number(value)
      if (!value || !Number.isFinite(amount) || amount < 0) return `${label} needs a number, zero or more.`
      if (kind === "number" && !Number.isInteger(amount)) return `${label} needs a whole number.`
      if (kind === "number" && max !== undefined && amount > max) return `${label} can be at most ${max}.`
      continue
    }
    if (kind === "datetime") {
      const start = new Date(value).getTime()
      if (!value || Number.isNaN(start) || start <= Date.now()) return "Choose a date and time in the future."
      continue
    }
    if (kind === "neighborhood" && !value) return "Choose a neighborhood."
    if (value.length < min) return `${label} needs at least ${min} characters.`
  }
  return ""
}

export default function PostFields({
  idPrefix,
  fields,
  values,
  onChange,
}: {
  idPrefix: string
  fields: readonly PostField[]
  values: PostValues
  onChange: (name: string, value: PostValue) => void
}) {
  return (
    <>
      {fields.map(field => {
        const id = `${idPrefix}-${field.name}`
        if (field.kind === "check") {
          return (
            <label key={id} htmlFor={id} className="flex min-h-11 items-center gap-2 text-sm font-medium text-[#1B2A4A]">
              <input
                id={id}
                type="checkbox"
                checked={values[field.name] === true}
                onChange={event => onChange(field.name, event.target.checked)}
                className="h-4 w-4 accent-[#2D6A4F]"
              />
              {field.label}
            </label>
          )
        }
        const value = String(values[field.name] ?? "")
        const shared = {
          id,
          value,
          className: inputClass(null),
          "aria-describedby": field.hint ? `${id}-hint` : undefined,
          onChange: (event: { target: { value: string } }) => onChange(field.name, event.target.value),
        }
        return (
          <Field key={id} id={id} label={field.label} hint={field.hint}>
            {field.kind === "neighborhood" ? (
              <NeighborhoodSelect
                id={id}
                value={value}
                onChange={next => onChange(field.name, next)}
                className={inputClass(null)}
              />
            ) : field.kind === "select" ? (
              <select {...shared}>
                {(field.options ?? []).map(option => {
                  const { value: key, label } = typeof option === "string" ? { value: option, label: option } : option
                  return (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  )
                })}
              </select>
            ) : field.kind === "textarea" || field.kind === "list" ? (
              <textarea {...shared} rows={field.kind === "list" ? 3 : 4} maxLength={field.max} />
            ) : (
              <input
                {...shared}
                type={field.kind === "number" ? "number" : field.kind === "datetime" ? "datetime-local" : "text"}
                inputMode={field.kind === "dollars" ? "decimal" : undefined}
                min={field.kind === "number" ? 0 : undefined}
                maxLength={field.kind === "number" ? undefined : field.max}
              />
            )}
          </Field>
        )
      })}
    </>
  )
}
