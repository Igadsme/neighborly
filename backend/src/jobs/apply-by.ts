/**
 * When applications for a job close.
 *
 * "Apply by" is free text, because a job can be "Rolling" or "Until filled".
 * When it names a calendar day (the posting form sends 2027-01-15, and older
 * posts may say "January 15, 2027" or "1/15/2027"), applications close at the
 * end of that day in Neighborly's home time zone. Text with no full date, or
 * no year, never closes a job on its own.
 */
export const HOME_TIME_ZONE = 'America/New_York'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** The calendar day the text names, or null. Months are 0-based. */
export function calendarDay(text: string | null | undefined): { year: number; month: number; day: number } | null {
  const value = text?.trim().toLowerCase() ?? ''
  if (!value) return null
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (match) return checked(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
  if (match) return checked(Number(match[3]), Number(match[1]) - 1, Number(match[2]))
  match = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(value)
  if (match && MONTHS.includes(match[1])) return checked(Number(match[3]), MONTHS.indexOf(match[1]), Number(match[2]))
  return null
}

function checked(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null
  return { year, month, day }
}

/** Minutes the home time zone is ahead of UTC at that instant (negative in Atlanta). */
function offsetMinutes(at: number) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: HOME_TIME_ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric'
    })
      .formatToParts(new Date(at))
      .map(part => [part.type, Number(part.value)])
  )
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return Math.round((wall - at) / 60_000)
}

/** The first instant after the named day ends, or null when the text names no day. */
export function applicationsCloseAt(deadline: string | null | undefined): Date | null {
  const day = calendarDay(deadline)
  if (!day) return null
  const midnight = Date.UTC(day.year, day.month, day.day + 1)
  // Twice, so a clock change between the guess and midnight is accounted for.
  let at = midnight - offsetMinutes(midnight) * 60_000
  at = midnight - offsetMinutes(at) * 60_000
  return new Date(at)
}

export function applicationsOpen(deadline: string | null | undefined, now = new Date()) {
  const closes = applicationsCloseAt(deadline)
  return !closes || now.getTime() < closes.getTime()
}

/** "January 15, 2027" for the day the text names, or the text itself. */
export function closingDayLabel(deadline: string | null | undefined) {
  const day = calendarDay(deadline)
  if (!day) return deadline?.trim() ?? ''
  return new Date(Date.UTC(day.year, day.month, day.day)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  })
}
