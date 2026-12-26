/**
 * The Atlanta neighborhoods a member can pick.
 *
 * Neighborly never works out where someone lives. The member chooses one of
 * these names, it is stored on their profile, and posts carry the name only.
 * The API keys its approximate map centers on the same spelling.
 */
export const NEIGHBORHOODS = [
  "Inman Park",
  "Decatur",
  "Midtown",
  "Buckhead",
  "Grant Park",
  "Little Five Points",
  "East Atlanta",
  "Westside",
  "Ponce City Market Area",
  "Candler Park",
] as const

export const HOME_CITY = "Atlanta"
export const HOME_STATE = "GA"

/** Options for a picker, keeping a stored value that is not on the list. */
export function neighborhoodOptions(current?: string | null): string[] {
  const saved = current?.trim()
  if (!saved || (NEIGHBORHOODS as readonly string[]).includes(saved)) return [...NEIGHBORHOODS]
  return [saved, ...NEIGHBORHOODS]
}
