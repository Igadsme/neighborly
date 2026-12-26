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
