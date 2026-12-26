/** What everyone sees: the date and time as the organizer entered them. */
export function eventLabels(start: Date) {
  return {
    dateLabel: start.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
    timeLabel: start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
  }
}

/** The value a `datetime-local` input takes, in the reader's own time zone. */
export function localDateTime(iso: string | null | undefined): string {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

const DAY_MS = 86_400_000

/** The day a moment falls on for the reader, as a `date` input takes it. */
export function localDay(value: string | number | Date): string {
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

/**
 * Noon on the chosen day, where the reader is. Reading the bare date instead
 * means midnight in London, which is still the day before in Atlanta.
 */
export function dayToIso(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString()
}

/**
 * The chosen day, a whole number of 24-hour days after `from`. A clock change
 * in between can then never push a loan over or under a limit set in days.
 */
export function laterDayToIso(from: string, day: string): string {
  const days = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${localDay(from)}T00:00:00Z`)) / DAY_MS)
  return new Date(Date.parse(from) + days * DAY_MS).toISOString()
}

/** The last moment of the chosen day, for a deadline. */
export function dayEndToIso(day: string): string {
  return new Date(`${day}T23:59:59`).toISOString()
}
