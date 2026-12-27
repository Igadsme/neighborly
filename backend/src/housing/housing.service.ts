import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { activeAccountWhere } from '../common/active-account'
import { assertGeoQuery, milesFrom, orderByIds, pageWithinRadius, type GeoQuery } from '../common/geo-search'
import { publicRating, ratingsForOwners, type PublicRating } from '../common/public-rating'
import { locationForEdit, locationForPost } from '../common/neighborhoods'
import { publicUserSelect } from '../common/public-user.select'
import { cleanList, cleanText, sanitizeText } from '../common/text'
import { searchTerms, textMatchSql, textRankSql } from '../common/text-search'
import { uploadedPhotoUrl } from '../photos/photo-url'
import { PrismaService } from '../prisma/prisma.service'
import { CreateHousingDto, ListHousingQuery, UpdateHousingDto } from './dto'

const publicHousingSelect = {
  id: true,
  title: true,
  description: true,
  propertyType: true,
  listingType: true,
  priceCents: true,
  priceUnit: true,
  beds: true,
  baths: true,
  sqft: true,
  neighborhood: true,
  city: true,
  available: true,
  lease: true,
  pets: true,
  furnished: true,
  utilities: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: publicUserSelect },
  images: { orderBy: { sortOrder: 'asc' }, select: { id: true, objectKey: true, sortOrder: true } }
} satisfies Prisma.HousingListingSelect

/** Read to work out a distance and never returned. */
const withCoordinates = { ...publicHousingSelect, latitude: true, longitude: true } satisfies Prisma.HousingListingSelect

function withDistance<T extends { latitude: unknown; longitude: unknown }>(row: T, viewer: GeoQuery) {
  const { latitude, longitude, ...rest } = row
  return { ...rest, distanceMiles: milesFrom(viewer, { latitude, longitude }) }
}

function presentHousing<T extends { propertyType: string; images?: Array<{ objectKey: string }> }>(row: T) {
  const { propertyType, ...rest } = row
  const publicRow = rest as T & { verified?: boolean }
  delete publicRow.verified
  // An uploaded photo gets the path it is served at. A stock photo id has none.
  const images = row.images?.map(image => ({ ...image, url: uploadedPhotoUrl(image.objectKey) }))
  return { ...publicRow, ...(images ? { images } : {}), type: propertyType }
}

@Injectable()
export class HousingService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListHousingQuery) {
    const origin = assertGeoQuery(query)
    // A text search goes through SQL so words match in any order, in the
    // singular, or with a small typo (common/text-search.ts).
    if (origin || searchTerms(query.query).length > 0) {
      const page = await pageWithinRadius(
        this.prisma,
        'HousingListing',
        origin,
        housingRadiusExtra(query),
        query.limit,
        query.offset,
        housingOrder(query, Boolean(origin))
      )
      if (page.ids.length === 0) return []
      const rows = await this.prisma.housingListing.findMany({
        where: { id: { in: page.ids } },
        select: withCoordinates
      })
      return this.withRatings(orderByIds(rows, page.ids).map(row => presentHousing(withDistance(row, query))))
    }
    const rows = await this.prisma.housingListing.findMany({
      where: {
        status: 'PUBLISHED',
        deletedAt: null,
        owner: activeAccountWhere,
        ...(query.listingType ? { listingType: query.listingType } : {}),
        ...(query.type ? { propertyType: query.type } : {}),
        ...(query.minBeds ? { beds: { gte: query.minBeds } } : {}),
        ...(query.maxPriceCents !== undefined ? { priceCents: { lte: query.maxPriceCents } } : {}),
        ...(query.pets ? { pets: true } : {}),
        ...(query.furnished ? { furnished: true } : {}),
        ...(query.verified ? { verified: true } : {}),
        ...(query.utilitiesIncluded
          ? {
              NOT: {
                OR: [
                  { utilities: null },
                  { utilities: { in: ['N/A', ''] } },
                  { utilities: { startsWith: 'Resident', mode: 'insensitive' } }
                ]
              }
            }
          : {})
      },
      select: withCoordinates,
      orderBy:
        query.sort === 'price_asc'
          ? { priceCents: 'asc' }
          : query.sort === 'price_desc'
            ? { priceCents: 'desc' }
            : query.sort === 'beds'
              ? { beds: 'desc' }
              : { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset
    })
    return this.withRatings(rows.map(row => presentHousing(withDistance(row, query))))
  }

  async get(id: string) {
    const row = await this.prisma.housingListing.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere },
      select: publicHousingSelect
    })
    if (!row) throw new NotFoundException('Housing listing not found')
    const [presented] = await this.withRatings([presentHousing(row)])
    return presented
  }

  async toggleSave(userId: string, housingId: string) {
    await this.get(housingId)
    const where = { userId, housingId }
    const removed = await this.prisma.housingSave.deleteMany({ where })
    if (removed.count > 0) return { saved: false }
    await this.prisma.housingSave.createMany({ data: [where], skipDuplicates: true })
    return { saved: true }
  }

  async listSaved(userId: string) {
    const rows = await this.prisma.housingSave.findMany({
      where: { userId, housing: { status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere } },
      select: { createdAt: true, housing: { select: publicHousingSelect } },
      orderBy: { createdAt: 'desc' }
    })
    const homes = await this.withRatings(rows.map(row => presentHousing(row.housing)))
    return rows.map((row, index) => ({ createdAt: row.createdAt, housing: homes[index] }))
  }

  async create(ownerId: string, input: CreateHousingDto) {
    const location = await locationForPost(this.prisma, ownerId, input)
    const created = await this.prisma.housingListing.create({
      data: {
        ownerId,
        title: sanitizeText(input.title, 140),
        description: sanitizeText(input.description),
        propertyType: input.type,
        listingType: input.listingType,
        priceCents: input.priceCents,
        priceUnit: cleanText(input.priceUnit),
        beds: input.beds,
        baths: input.baths,
        sqft: input.sqft ?? 0,
        neighborhood: input.neighborhood.trim(),
        city: cleanText(input.city),
        available: cleanText(input.available),
        lease: cleanText(input.lease),
        pets: input.pets ?? false,
        furnished: input.furnished ?? false,
        utilities: cleanText(input.utilities),
        ...location,
        status: 'PUBLISHED',
        images: input.imageKeys?.length
          ? { create: cleanList(input.imageKeys)!.map((objectKey, sortOrder) => ({ objectKey, sortOrder })) }
          : undefined
      },
      select: publicHousingSelect
    })
    const [presented] = await this.withRatings([presentHousing(created)])
    return presented
  }

  async update(userId: string, id: string, input: UpdateHousingDto) {
    await this.requireOwner(id, userId)
    const location = await locationForEdit(this.prisma, userId, input)
    await this.prisma.housingListing.update({
      where: { id },
      data: {
        title: input.title?.trim(),
        description: input.description?.trim(),
        propertyType: input.type,
        listingType: input.listingType,
        priceCents: input.priceCents,
        priceUnit: cleanText(input.priceUnit),
        beds: input.beds,
        baths: input.baths,
        sqft: input.sqft,
        neighborhood: input.neighborhood?.trim(),
        city: cleanText(input.city),
        available: cleanText(input.available),
        lease: cleanText(input.lease),
        pets: input.pets,
        furnished: input.furnished,
        utilities: cleanText(input.utilities),
        ...location
      }
    })
    if (input.imageKeys) {
      const keys = cleanList(input.imageKeys) ?? []
      await this.prisma.housingImage.deleteMany({ where: { housingId: id } })
      if (keys.length) {
        await this.prisma.housingImage.createMany({
          data: keys.map((objectKey, sortOrder) => ({ housingId: id, objectKey, sortOrder }))
        })
      }
    }
    return this.get(id)
  }

  async archive(userId: string, id: string) {
    await this.requireOwner(id, userId)
    await this.prisma.housingListing.update({
      where: { id },
      data: { status: 'ARCHIVED', deletedAt: new Date() }
    })
    return { id, status: 'ARCHIVED' as const }
  }

  private async withRatings<T extends { owner: { id: string } }>(rows: T[]): Promise<Array<T & PublicRating>> {
    const summaries = await ratingsForOwners(this.prisma, rows.map(row => row.owner.id))
    return rows.map(row => ({ ...row, ...publicRating(summaries, row.owner.id) }))
  }

  private async requireOwner(id: string, userId: string) {
    const row = await this.prisma.housingListing.findUnique({ where: { id }, select: { ownerId: true, deletedAt: true } })
    if (!row || row.deletedAt) throw new NotFoundException('Housing listing not found')
    if (row.ownerId !== userId) throw new ForbiddenException('You can only change your own housing listing')
  }
}

function housingRadiusExtra(query: ListHousingQuery): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`row.status = 'PUBLISHED'`]
  if (query.listingType) parts.push(Prisma.sql`row."listingType" = ${query.listingType}`)
  if (query.type) parts.push(Prisma.sql`row."propertyType" = ${query.type}`)
  if (query.minBeds) parts.push(Prisma.sql`row.beds >= ${query.minBeds}`)
  if (query.maxPriceCents !== undefined) parts.push(Prisma.sql`row."priceCents" <= ${query.maxPriceCents}`)
  if (query.pets) parts.push(Prisma.sql`row.pets = true`)
  if (query.furnished) parts.push(Prisma.sql`row.furnished = true`)
  if (query.verified) parts.push(Prisma.sql`row.verified = true`)
  if (query.utilitiesIncluded) {
    parts.push(Prisma.sql`row.utilities IS NOT NULL AND row.utilities <> 'N/A' AND row.utilities <> '' AND row.utilities NOT ILIKE 'Resident%'`)
  }
  const match = textMatchSql(['row.title', 'row.description', 'row.neighborhood', 'row.city', 'row."propertyType"'], query.query)
  if (match) parts.push(match)
  return Prisma.join(parts, ' AND ')
}

/** The chosen sort, then the best text match, then distance or newest. */
function housingOrder(query: ListHousingQuery, hasOrigin: boolean): Prisma.Sql | undefined {
  if (query.sort === 'price_asc') return Prisma.sql`row."priceCents" ASC`
  if (query.sort === 'price_desc') return Prisma.sql`row."priceCents" DESC`
  if (query.sort === 'beds') return Prisma.sql`row.beds DESC`
  if (searchTerms(query.query).length === 0) return hasOrigin ? undefined : Prisma.sql`row."createdAt" DESC`
  const rank = textRankSql(['row.title'], ['row.description', 'row.neighborhood', 'row.city', 'row."propertyType"'], query.query)
  return hasOrigin ? Prisma.sql`${rank} DESC, distance_miles ASC` : Prisma.sql`${rank} DESC, row."createdAt" DESC`
}
