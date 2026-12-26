import type { PrismaService } from '../prisma/prisma.service'

export type ApproximateLocation = { latitude: number; longitude: number }

/**
 * Approximate centers of the neighborhoods the app offers. The names match
 * `src/lib/neighborhoods.ts` in the web app exactly.
 *
 * A post is placed at one of these points rather than at an address, so a
 * radius search can find it and nobody can work back to a home. Two decimals
 * is about half a mile. Launch is Atlanta only, so this is the whole list.
 */
export const NEIGHBORHOOD_CENTERS: ReadonlyArray<{ name: string } & ApproximateLocation> = [
  { name: 'Inman Park', latitude: 33.76, longitude: -84.35 },
  { name: 'Decatur', latitude: 33.77, longitude: -84.3 },
  { name: 'Midtown', latitude: 33.78, longitude: -84.38 },
  { name: 'Buckhead', latitude: 33.84, longitude: -84.38 },
  { name: 'Grant Park', latitude: 33.74, longitude: -84.37 },
  { name: 'Little Five Points', latitude: 33.76, longitude: -84.35 },
  { name: 'East Atlanta', latitude: 33.74, longitude: -84.34 },
  { name: 'Westside', latitude: 33.79, longitude: -84.41 },
  { name: 'Ponce City Market Area', latitude: 33.77, longitude: -84.37 },
  { name: 'Candler Park', latitude: 33.76, longitude: -84.34 }
]

export const LAUNCH_CITY = 'Atlanta'
export const CITY_CENTER: ApproximateLocation = { latitude: 33.75, longitude: -84.39 }

/** Other spellings people type into free-text fields. */
const ALIASES: Record<string, string> = {
  'east atl': 'East Atlanta',
  'east atlanta village': 'East Atlanta',
  'west midtown': 'Westside',
  'ponce city market': 'Ponce City Market Area',
  'little 5 points': 'Little Five Points'
}

/** Longest first, so "West Midtown" is not read as "Midtown". */
const LOOKUP = [
  ...NEIGHBORHOOD_CENTERS.map(row => [row.name.toLowerCase(), row] as const),
  ...Object.entries(ALIASES).map(
    ([alias, name]) => [alias, NEIGHBORHOOD_CENTERS.find(row => row.name === name)!] as const
  )
].sort((a, b) => b[0].length - a[0].length)

function point(row: ApproximateLocation): ApproximateLocation {
  return { latitude: row.latitude, longitude: row.longitude }
}

/** Finds the first known neighborhood in free text, then the city itself. */
export function centerFor(text: string | null | undefined): ApproximateLocation | null {
  const value = (text ?? '').toLowerCase()
  if (!value.trim()) return null
  const match = LOOKUP.find(([name]) => new RegExp(`\\b${name}\\b`).test(value))
  if (match) return point(match[1])
  return new RegExp(`\\b${LAUNCH_CITY.toLowerCase()}\\b`).test(value) ? point(CITY_CENTER) : null
}

/** Drops the precision that would identify a building. */
export function coarsen(latitude: number, longitude: number): ApproximateLocation {
  return { latitude: Math.round(latitude * 100) / 100, longitude: Math.round(longitude * 100) / 100 }
}

type LocationInput = {
  latitude?: number | null
  longitude?: number | null
  neighborhood?: string | null
  city?: string | null
}

const UNKNOWN = { latitude: null, longitude: null }

/**
 * The coordinates to store for a post: the caller's, coarsened, or the center
 * of the neighborhood the post names, or of the author's own neighborhood.
 *
 * An author who hides their neighborhood on their passport is placed at the
 * city center instead, because a post's approximate location is public.
 */
export async function locationForPost(
  prisma: Pick<PrismaService, 'profile' | 'passportPrivacySettings'>,
  authorId: string,
  input: LocationInput
): Promise<{ latitude: number | null; longitude: number | null }> {
  if (typeof input.latitude === 'number' && typeof input.longitude === 'number') {
    return coarsen(input.latitude, input.longitude)
  }
  const elsewhere = Boolean(input.city?.trim()) && centerFor(input.city) === null
  if (input.neighborhood?.trim()) {
    return centerFor(input.neighborhood) ?? (elsewhere ? UNKNOWN : point(CITY_CENTER))
  }
  if (elsewhere) return UNKNOWN
  const [profile, privacy] = await Promise.all([
    prisma.profile.findUnique({ where: { userId: authorId }, select: { neighborhood: true } }),
    prisma.passportPrivacySettings.findUnique({ where: { userId: authorId }, select: { showNeighborhood: true } })
  ])
  const own = privacy?.showNeighborhood === false ? null : centerFor(profile?.neighborhood)
  return own ?? point(CITY_CENTER)
}

/**
 * The coordinate columns an edit should change. Empty when the edit says
 * nothing about where the post is, so an unrelated edit never moves it.
 */
export async function locationForEdit(
  prisma: Pick<PrismaService, 'profile' | 'passportPrivacySettings'>,
  authorId: string,
  input: LocationInput
) {
  const touched = [input.latitude, input.longitude, input.neighborhood, input.city].some(value => value !== undefined)
  // A lone city edit cannot place a post better than its neighborhood did.
  if (!touched || (input.neighborhood === undefined && input.latitude === undefined)) return {}
  return locationForPost(prisma, authorId, input)
}
