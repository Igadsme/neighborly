import { BadRequestException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

/** Shared cap for every radius search. Matches the listing query DTO. */
export const MAX_RADIUS_MILES = 500

const METERS_PER_MILE = 1609.344

export type GeoQuery = {
  latitude?: number
  longitude?: number
  radiusMiles?: number
}

export type RadiusOrigin = {
  latitude: number
  longitude: number
  radiusMiles: number
}

/**
 * Looks the owner up once for each nearby row. `OFFSET 0` keeps PostgreSQL from
 * turning this into a plain join: it expects a radius to match about two rows,
 * and on that guess compared every nearby row with every member. With 30,000
 * listings and 5,000 members that took seconds instead of milliseconds.
 */
const near = (table: string, owner: string) =>
  Prisma.raw(`FROM "${table}" AS row CROSS JOIN LATERAL (SELECT * FROM "User" WHERE id = row."${owner}" OFFSET 0) AS owner`)

const TABLES = {
  Listing: near('Listing', 'sellerId'),
  HousingListing: near('HousingListing', 'ownerId'),
  JobListing: near('JobListing', 'ownerId'),
  ServiceListing: near('ServiceListing', 'ownerId'),
  NeedRequest: near('NeedRequest', 'requesterId')
} as const

export type RadiusTable = keyof typeof TABLES

export type RadiusPage = {
  ids: string[]
  distances: Map<string, number>
  total: number
}

/**
 * Rejects coordinates outside the valid range and a radius outside 1..MAX.
 * Returns the origin only when latitude, longitude, and radius are all set,
 * which is what turns the request into an ST_DWithin filter.
 */
export function assertGeoQuery(input: GeoQuery): RadiusOrigin | null {
  const { latitude, longitude, radiusMiles } = input
  if (latitude !== undefined) assertRange('Latitude', latitude, -90, 90)
  if (longitude !== undefined) assertRange('Longitude', longitude, -180, 180)
  if (radiusMiles !== undefined) {
    if (typeof radiusMiles !== 'number' || !Number.isInteger(radiusMiles) || radiusMiles < 1 || radiusMiles > MAX_RADIUS_MILES) {
      throw new BadRequestException(`Radius must be an integer from 1 to ${MAX_RADIUS_MILES} miles`)
    }
  }
  if (radiusMiles !== undefined && (latitude === undefined || longitude === undefined)) {
    throw new BadRequestException('Latitude and longitude are required when radiusMiles is set')
  }
  if (latitude === undefined || longitude === undefined || radiusMiles === undefined) return null
  return { latitude, longitude, radiusMiles }
}

function assertRange(label: string, value: number, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new BadRequestException(`${label} must be between ${min} and ${max}`)
  }
}

/** Case-insensitive substring match. `%`, `_`, and `\` in the term stay literal. */
export function ilikeContains(column: string, value: string): Prisma.Sql {
  const escaped = value.replace(/[\\%_]/g, char => `\\${char}`)
  return Prisma.sql`${Prisma.raw(column)} ILIKE ${`%${escaped}%`} ESCAPE '\\'`
}

export function orderByIds<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const byId = new Map(rows.map(row => [row.id, row]))
  return ids.flatMap(id => {
    const row = byId.get(id)
    return row ? [row] : []
  })
}

/** Earth radius in miles, used for the bounding-box prefilter. */
const EARTH_RADIUS_MILES = 3958.8
const DEG_TO_RAD = Math.PI / 180

export function distanceMiles(aLat: number, aLng: number, bLat: number, bLng: number) {
  const dLat = (bLat - aLat) * DEG_TO_RAD
  const dLng = (bLng - aLng) * DEG_TO_RAD
  const lat1 = aLat * DEG_TO_RAD
  const lat2 = bLat * DEG_TO_RAD
  const h = Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Prisma returns Decimal columns as objects; coerce to a number or null. */
export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  if (typeof value === 'object' && 'toNumber' in value) {
    const parsed = (value as { toNumber: () => number }).toNumber()
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** Miles to a stored point, or null when either end has no coordinates. */
export function milesFrom(viewer: GeoQuery, stored: { latitude: unknown; longitude: unknown }): number | null {
  const latitude = toNumber(stored.latitude)
  const longitude = toNumber(stored.longitude)
  if (latitude === null || longitude === null) return null
  if (viewer.latitude === undefined || viewer.longitude === undefined) return null
  return round1(distanceMiles(viewer.latitude, viewer.longitude, latitude, longitude))
}

/** Rounds to one decimal place, which is roughly a tenth of a mile. */
export function round1(value: number) {
  return Math.round(value * 10) / 10
}

/**
 * Published, non-deleted rows whose owner is ACTIVE, inside the radius,
 * ordered by distance unless the caller passes its own order. Drafts, paused
 * rows, archived rows, and suspended sellers are excluded by the WHERE clause, not by a later filter.
 * COUNT(*) OVER() is the full match count on each returned row. A page
 * past the last row has no row to carry it, so that case runs a count.
 *
 * With no origin the same query pages every matching row, newest first unless
 * an order is given. Text searches use that path so the forgiving word match
 * in text-search.ts, which Prisma's filters cannot express, applies to every
 * sort and not only to radius searches.
 */
export async function pageWithinRadius(
  prisma: PrismaService,
  table: RadiusTable,
  origin: RadiusOrigin | null,
  extra: Prisma.Sql,
  limit: number,
  offset: number,
  order?: Prisma.Sql
): Promise<RadiusPage> {
  const from = TABLES[table]
  const point = origin
    ? Prisma.sql`ST_SetSRID(ST_MakePoint(CAST(${origin.longitude} AS double precision), CAST(${origin.latitude} AS double precision)), 4326)::geography`
    : null
  const where = () => Prisma.sql`
    row."deletedAt" IS NULL
    AND owner.status = 'ACTIVE'
    AND owner."deletedAt" IS NULL
    ${point && origin ? Prisma.sql`AND row.geog IS NOT NULL AND ST_DWithin(row.geog, ${point}, ${origin.radiusMiles * METERS_PER_MILE})` : Prisma.empty}
    AND ${extra}
  `
  const distance = point ? Prisma.sql`(ST_Distance(row.geog, ${point}) / ${METERS_PER_MILE})` : Prisma.sql`NULL::double precision`
  const fallback = point ? Prisma.sql`distance_miles ASC` : Prisma.sql`row."createdAt" DESC`
  const rows = await prisma.$queryRaw<Array<{ id: string; distance_miles: number | string | null; total: number | string }>>(Prisma.sql`
    SELECT row.id::text AS id,
           ${distance} AS distance_miles,
           (COUNT(*) OVER())::int AS total
    ${from}
    WHERE ${where()}
    ORDER BY ${order ?? fallback}, row.id ASC
    LIMIT ${limit} OFFSET ${offset}
  `)
  const distances = new Map<string, number>()
  const ids: string[] = []
  for (const row of rows) {
    ids.push(row.id)
    if (row.distance_miles === null) continue
    const miles = Number(row.distance_miles)
    distances.set(row.id, Number.isFinite(miles) ? round1(miles) : 0)
  }
  let total = Number(rows[0]?.total ?? 0)
  if (rows.length === 0 && offset > 0) {
    const [c] = await prisma.$queryRaw<{ total: number }[]>(
      Prisma.sql`SELECT COUNT(*)::int AS total ${from} WHERE ${where()}`
    )
    total = Number(c?.total ?? 0)
  }
  return { ids, distances, total }
}
