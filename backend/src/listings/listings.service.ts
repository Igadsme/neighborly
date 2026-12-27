import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common'
import { ListingStatus, Prisma } from '@prisma/client'
import { activeAccountWhere } from '../common/active-account'
import { assertGeoQuery, distanceMiles, ilikeContains, milesFrom, orderByIds, pageWithinRadius, round1, toNumber } from '../common/geo-search'
import { assertNotHiddenByStaff } from '../common/moderation-hold'
import { locationForEdit, locationForPost } from '../common/neighborhoods'
import { membersRatedAtLeast, publicRating, ratingsForOwners } from '../common/public-rating'
import { publicUserSelect } from '../common/public-user.select'
import { sanitizeOptional, sanitizeText } from '../common/text'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import {
  AttachImagesDto,
  CreateListingDto,
  ListListingsQuery,
  MAX_LISTING_IMAGES,
  MyListingsQuery,
  ReorderImagesDto,
  SaveListingDraftDto,
  SaveSearchDto,
  UpdateListingDto,
  UpdateSavedSearchDto
} from './dto'

const publicSeller = {
  select: {
    ...publicUserSelect,
    emailVerifiedAt: true,
    passportPrivacy: { select: { showTrustSignals: true } }
  }
} satisfies Prisma.UserDefaultArgs

/** Sellers whose confirmed email is shown to the public. */
const emailConfirmedWhere = {
  emailVerifiedAt: { not: null },
  NOT: { passportPrivacy: { is: { showTrustSignals: false } } }
} satisfies Prisma.UserWhereInput

/**
 * Coordinates are deliberately absent from the public projection. A
 * seller's exact address is never public; `distanceMiles` and a rounded
 * `approximateLocation` are computed per request instead.
 */
const publicListingSelect = {
  id: true,
  sellerId: true,
  categoryId: true,
  title: true,
  description: true,
  priceCents: true,
  condition: true,
  status: true,
  borrowable: true,
  neighborhood: true,
  city: true,
  radiusMiles: true,
  pickupAvailable: true,
  deliveryAvailable: true,
  shippingAvailable: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  category: true,
  seller: publicSeller
} satisfies Prisma.ListingSelect

const listingWithImages = {
  select: { ...publicListingSelect, images: { orderBy: { sortOrder: 'asc' as const } } }
}

type ListingWithImagesSelect = typeof listingWithImages.select

/**
 * Reduces a coordinate to a ~1km grid cell. Two listings in the same cell
 * share a value, which is enough for a map marker without revealing an
 * address.
 */
function approximate(lat: number, lng: number) {
  return { lat: round1(lat), lng: round1(lng) }
}

type PresentableListing = {
  id: string
  images?: Array<{ id: string; objectKey: string; sortOrder: number }>
  seller?: {
    id: string
    emailVerifiedAt?: Date | null
    passportPrivacy?: { showTrustSignals: boolean } | null
  } | null
}

@Injectable()
export class ListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly outbox: OutboxWriter
  ) {}

  // ------------------------------------------------------------------ discovery

  /**
   * Server-side filtering, sorting, and pagination. `total` lets the client
   * paginate without a second count query of its own.
   */
  async list(query: ListListingsQuery) {
    const origin = assertGeoQuery(query)
    const limit = clampLimit(query.limit)
    const offset = query.offset ?? 0
    const ratedSellers =
      query.minSellerRating === undefined ? undefined : await membersRatedAtLeast(this.prisma, query.minSellerRating)
    if (origin) {
      const page = await pageWithinRadius(this.prisma, 'Listing', origin, this.radiusExtra(query, ratedSellers), limit, offset, radiusOrder(query.sort))
      if (page.ids.length === 0) return { items: [], total: page.total, limit, offset }
      const rows = await this.prisma.listing.findMany({
        where: { id: { in: page.ids } },
        select: { ...listingWithImages.select, latitude: true, longitude: true }
      })
      const items = await this.present(
        orderByIds(rows, page.ids).map(listing => this.withDistance(listing, query, page.distances.get(listing.id) ?? null))
      )
      return { items, total: page.total, limit, offset }
    }

    const where = this.publicWhere(query, ratedSellers)
    const search = query.query?.trim()
    if (query.sort === 'relevance' && search) {
      const page = await this.relevancePage(where, search, limit, offset)
      return {
        items: await this.present(page.items.map(listing => this.withDistance(listing, query))),
        total: page.total,
        limit,
        offset
      }
    }
    const [items, total] = await Promise.all([
      this.prisma.listing.findMany({
        where,
        select: { ...listingWithImages.select, latitude: true, longitude: true },
        orderBy: this.orderBy(query.sort),
        take: limit,
        // A stable secondary sort keeps offset pagination deterministic when
        // two listings share a timestamp or price.
        skip: offset
      }),
      this.prisma.listing.count({ where })
    ])

    return {
      items: await this.present(items.map(listing => this.withDistance(listing, query))),
      total,
      limit,
      offset
    }
  }

  async get(id: string, viewer?: { latitude?: number; longitude?: number }) {
    assertGeoQuery(viewer ?? {})
    const listing = await this.prisma.listing.findFirst({
      // Paused rows are ARCHIVED with deletedAt left null so the owner can
      // publish them again. They are not a public detail read. Sold rows stay
      // readable; drafts never are. A suspended seller's rows stay in the
      // database and reappear when the account is ACTIVE again.
      where: { id, deletedAt: null, status: { in: ['PUBLISHED', 'RESERVED', 'SOLD'] }, seller: activeAccountWhere },
      select: { ...listingWithImages.select, latitude: true, longitude: true }
    })
    if (!listing) throw new NotFoundException('Listing not found')
    const [presented] = await this.present([
      this.withDistance(listing, { latitude: viewer?.latitude, longitude: viewer?.longitude })
    ])
    return presented
  }

  /**
   * Drafts are invisible to everyone but their owner, so the owner has to
   * ask for them explicitly.
   */
  async getForOwner(userId: string, id: string) {
    const listing = await this.prisma.listing.findFirst({
      // Archived rows stay manageable by their owner; only a permanently
      // removed listing is hidden from the management view.
      where: { id, sellerId: userId, status: { not: 'DELETED' } },
      select: { ...listingWithImages.select, latitude: true, longitude: true }
    })
    if (!listing) throw new NotFoundException('Listing not found')
    const [presented] = await this.present([this.withDistance(listing, {})])
    return presented
  }

  // ------------------------------------------------------------------ lifecycle

  create(sellerId: string, input: CreateListingDto) {
    return this.persist(sellerId, input, 'PUBLISHED')
  }

  saveDraft(sellerId: string, input: SaveListingDraftDto) {
    return this.persist(sellerId, input, 'DRAFT')
  }

  async publish(userId: string, id: string) {
    const listing = await this.ownedListing(userId, id)
    assertNotReserved(listing)
    if (listing.status === 'PUBLISHED') return listing
    if (listing.status === 'ARCHIVED') {
      // Restoring an archived listing is the same transition as publishing.
      return this.republish(listing)
    }
    if (listing.status !== 'DRAFT') throw new ConflictException('Only a draft can be published')
    assertComplete(listing)
    return this.prisma.$transaction(async tx => {
      const published = await tx.listing.update({ where: { id }, data: { status: 'PUBLISHED', deletedAt: null } })
      await this.tellFollowers(tx, published)
      return published
    })
  }

  async update(userId: string, id: string, input: UpdateListingDto) {
    const before = await this.ownedListing(userId, id)
    const data: Record<string, unknown> = {}
    if (input.categoryId !== undefined && input.categoryId !== before.categoryId) {
      const category = await this.prisma.category.findUnique({ where: { id: input.categoryId }, select: { id: true } })
      if (!category) throw new BadRequestException('Choose a valid category.')
      data.categoryId = input.categoryId
    }
    if (input.title !== undefined) data.title = sanitizeText(input.title, 140)
    if (input.description !== undefined) data.description = sanitizeText(input.description)
    if (input.priceCents !== undefined) data.priceCents = input.priceCents
    if (input.condition !== undefined) data.condition = input.condition
    if (input.neighborhood !== undefined) data.neighborhood = sanitizeOptional(input.neighborhood, 80)
    if (input.city !== undefined) data.city = sanitizeOptional(input.city, 80)
    Object.assign(data, await locationForEdit(this.prisma, userId, input))
    if (input.radiusMiles !== undefined) data.radiusMiles = input.radiusMiles
    if (input.pickupAvailable !== undefined) data.pickupAvailable = input.pickupAvailable
    if (input.deliveryAvailable !== undefined) data.deliveryAvailable = input.deliveryAvailable
    if (input.shippingAvailable !== undefined) data.shippingAvailable = input.shippingAvailable
    if (Object.keys(data).length === 0) throw new BadRequestException('No fields to update')
    // Editing a published listing keeps it published; editing a draft keeps
    // it a draft, so an edit never silently changes visibility.
    if (input.priceCents === undefined || input.priceCents === before.priceCents) {
      return this.prisma.listing.update({ where: { id }, data })
    }
    return this.prisma.$transaction(async tx => {
      const updated = await tx.listing.update({ where: { id }, data })
      await this.recordPrice(tx, before, updated)
      return updated
    })
  }

  /**
   * Keeps the price history and tells the people who saved the listing about a
   * drop. Only a price below every earlier one is news, so raising a price and
   * lowering it again cannot be used to ping everyone.
   */
  private async recordPrice(
    tx: Prisma.TransactionClient,
    before: { id: string; priceCents: number | null; createdAt: Date },
    after: { id: string; sellerId: string; title: string; status: ListingStatus; priceCents: number | null }
  ) {
    const history = await tx.priceHistory.findMany({ where: { listingId: before.id }, select: { priceCents: true } })
    if (history.length === 0) {
      // Prices were not recorded before this, so the first change also keeps the original.
      await tx.priceHistory.create({
        data: { listingId: before.id, priceCents: before.priceCents, createdAt: before.createdAt }
      })
    }
    const change = await tx.priceHistory.create({ data: { listingId: before.id, priceCents: after.priceCents } })
    if (after.status !== 'PUBLISHED' || after.priceCents === null || before.priceCents === null) return
    const known = [before.priceCents, ...history.map(row => row.priceCents)].filter((price): price is number => price !== null)
    if (after.priceCents >= Math.min(...known)) return
    const savers = await tx.favorite.findMany({
      where: { listingId: after.id, user: reachableBy(after.sellerId) },
      select: { userId: true }
    })
    if (savers.length === 0) return
    await this.outbox.record(
      DOMAIN_EVENTS.listingPriceDropped,
      {
        listingId: after.id,
        listingTitle: after.title,
        fromCents: before.priceCents,
        toCents: after.priceCents,
        recipientIds: savers.map(row => row.userId)
      },
      { actorId: after.sellerId, dedupe: [change.id] },
      tx
    )
  }

  /** Once per listing: pausing and publishing again is not a new listing. */
  private async tellFollowers(tx: Prisma.TransactionClient, listing: { id: string; sellerId: string; title: string }) {
    const [seller, followers] = await Promise.all([
      tx.profile.findUnique({ where: { userId: listing.sellerId }, select: { displayName: true, firstName: true } }),
      tx.neighborFollow.findMany({
        where: { followedId: listing.sellerId, follower: reachableBy(listing.sellerId) },
        select: { followerId: true }
      })
    ])
    if (followers.length === 0) return
    await this.outbox.record(
      DOMAIN_EVENTS.listingPublished,
      {
        listingId: listing.id,
        listingTitle: listing.title,
        sellerName: seller?.displayName || seller?.firstName || 'A neighbor',
        recipientIds: followers.map(row => row.followerId)
      },
      { actorId: listing.sellerId, dedupe: [listing.id] },
      tx
    )
  }

  /**
   * Withdraws a listing. The row is kept and history that references it
   * (offers, transactions, conversations, favorites) stays intact; only the
   * public visibility changes.
   */
  async archive(userId: string, id: string) {
    const listing = await this.ownedListing(userId, id)
    assertNotReserved(listing)
    if (listing.status === 'ARCHIVED') return listing
    return this.prisma.listing.update({ where: { id }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
  }

  async restore(userId: string, id: string) {
    const listing = await this.ownedListing(userId, id)
    if (listing.status !== 'ARCHIVED') throw new ConflictException('Only an archived listing can be restored')
    return this.republish(listing)
  }

  private async republish(listing: { id: string; title: string; description: string }) {
    await assertNotHiddenByStaff(this.prisma, listing.id)
    // An archived draft was never checked, so it is checked here.
    assertComplete(listing)
    return this.prisma.listing.update({ where: { id: listing.id }, data: { status: 'PUBLISHED', deletedAt: null } })
  }

  /**
   * Permanent removal for the owner. Offer and transaction history is
   * detached rather than cascaded, because those records are financial and
   * conversation history that must survive the listing.
   */
  async remove(userId: string, id: string) {
    const listing = await this.ownedListing(userId, id)
    assertNotReserved(listing)
    const imageKeys = listing.images.map(image => image.objectKey)
    await this.prisma.$transaction([
      // Detach the rows that would otherwise cascade away.
      this.prisma.offerItem.deleteMany({ where: { listingId: id } }),
      this.prisma.requestMatch.deleteMany({ where: { listingId: id } }),
      this.prisma.listing.update({ where: { id }, data: { status: 'DELETED', deletedAt: new Date() } })
    ])
    // Storage cleanup is best effort: a failed object delete must not fail
    // the database write that already succeeded.
    await this.storage.removeMany(imageKeys).catch(() => undefined)
    return { id, deleted: true }
  }

  async pause(userId: string, id: string) {
    const listing = await this.ownedListing(userId, id)
    assertNotReserved(listing)
    if (listing.status === 'ARCHIVED') return listing
    if (listing.status !== 'PUBLISHED') throw new ConflictException('Only a published listing can be paused')
    return this.prisma.listing.update({ where: { id }, data: { status: 'ARCHIVED', deletedAt: null } })
  }

  async markSold(userId: string, id: string) {
    const listing = await this.ownedListing(userId, id)
    assertNotReserved(listing)
    if (listing.status === 'SOLD') return listing
    // Sold listings are public too.
    if (listing.status === 'ARCHIVED') await assertNotHiddenByStaff(this.prisma, id)
    if (listing.status !== 'PUBLISHED' && listing.status !== 'ARCHIVED') {
      throw new ConflictException('Only a published or paused listing can be marked sold')
    }
    return this.prisma.listing.update({ where: { id }, data: { status: 'SOLD', deletedAt: null } })
  }

  async listMine(userId: string, query: MyListingsQuery = {}) {
    const rows = await this.prisma.listing.findMany({
      where: {
        sellerId: userId,
        deletedAt: query.status === 'ARCHIVED' ? { not: null } : null,
        ...(query.status ? { status: query.status as ListingStatus } : {}),
        ...(query.status ? {} : { status: { not: 'DELETED' } })
      },
      select: listingWithImages.select,
      orderBy: { updatedAt: 'desc' },
      take: clampLimit(query.limit),
      skip: query.offset ?? 0
    })
    return this.present(rows)
  }

  // --------------------------------------------------------------------- images

  async addImage(userId: string, listingId: string, file: { buffer?: Buffer; mimetype?: string; size?: number }) {
    const listing = await this.ownedListing(userId, listingId)
    if (!file?.buffer || file.buffer.length === 0) throw new BadRequestException('No image was uploaded')
    const existing = await this.prisma.listingImage.count({ where: { listingId } })
    if (existing >= MAX_LISTING_IMAGES) {
      throw new BadRequestException(`A listing can have at most ${MAX_LISTING_IMAGES} images`)
    }
    const stored = await this.storage.putListingImage(listingId, file.buffer, file.mimetype)
    return this.prisma.listingImage.create({
      data: {
        listing: { connect: { id: listing.id } },
        objectKey: stored.objectKey,
        sortOrder: existing
      }
    })
  }

  async attachImages(userId: string, listingId: string, input: AttachImagesDto) {
    await this.ownedListing(userId, listingId)
    if (input.imageIds.length === 0) return this.imagesOf(listingId)
    const images = await this.prisma.listingImage.findMany({ where: { id: { in: input.imageIds }, listingId } })
    if (images.length !== input.imageIds.length) {
      throw new BadRequestException('One or more images do not belong to this listing')
    }
    const current = await this.prisma.listingImage.count({ where: { listingId } })
    if (current + input.imageIds.length > MAX_LISTING_IMAGES) {
      throw new BadRequestException(`A listing can have at most ${MAX_LISTING_IMAGES} images`)
    }
    const start = current
    await this.prisma.listingImage.updateMany({
      where: { id: { in: input.imageIds } },
      data: { sortOrder: { increment: start } }
    })
    return this.imagesOf(listingId)
  }

  async reorderImages(userId: string, listingId: string, input: ReorderImagesDto) {
    await this.ownedListing(userId, listingId)
    const images = await this.prisma.listingImage.findMany({ where: { listingId } })
    const known = new Set(images.map(image => image.id))
    if (input.imageIds.length !== images.length || input.imageIds.some(id => !known.has(id))) {
      throw new BadRequestException('Reorder must list every image on this listing exactly once')
    }
    await this.prisma.$transaction(
      input.imageIds.map((imageId, sortOrder) =>
        this.prisma.listingImage.update({ where: { id: imageId }, data: { sortOrder } })
      )
    )
    return this.imagesOf(listingId)
  }

  async removeImage(userId: string, listingId: string, imageId: string) {
    await this.ownedListing(userId, listingId)
    const image = await this.prisma.listingImage.findFirst({ where: { id: imageId, listingId } })
    if (!image) throw new NotFoundException('Image not found')
    await this.prisma.listingImage.delete({ where: { id: imageId } })
    await this.storage.remove(image.objectKey).catch(() => undefined)
    // Close the gap in sort order so the remaining images stay contiguous.
    await this.prisma.listingImage.updateMany({
      where: { listingId, sortOrder: { gt: image.sortOrder } },
      data: { sortOrder: { decrement: 1 } }
    })
    return this.imagesOf(listingId)
  }

  // --------------------------------------------------------------------- saving

  async toggleFavorite(userId: string, listingId: string) {
    await this.get(listingId)
    const existing = await this.prisma.favorite.findUnique({ where: { userId_listingId: { userId, listingId } } })
    if (existing) {
      await this.prisma.favorite.delete({ where: { userId_listingId: { userId, listingId } } })
      return { saved: false }
    }
    // The composite primary key makes a duplicate insert impossible, so a
    // double tap cannot create two rows.
    await this.prisma.favorite.upsert({
      where: { userId_listingId: { userId, listingId } },
      create: { userId, listingId },
      update: {}
    })
    return { saved: true }
  }

  /** `priceWhenSavedCents` is null when the listing had no price at the time. */
  async listFavorites(userId: string) {
    const rows = await this.prisma.favorite.findMany({
      where: { userId, listing: { deletedAt: null, status: { in: ['PUBLISHED', 'RESERVED', 'SOLD'] } } },
      include: {
        listing: {
          select: {
            ...(listingWithImages.select as ListingWithImagesSelect),
            priceHistory: { select: { priceCents: true, createdAt: true }, orderBy: { createdAt: 'asc' } }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    })
    const histories = rows.map(row => row.listing.priceHistory)
    const listings = await this.present(
      rows.map(({ listing: { priceHistory: _priceHistory, ...listing } }) => listing)
    )
    return rows.map((row, index) => ({
      ...row,
      listing: listings[index],
      priceWhenSavedCents: priceAt(histories[index], row.createdAt, listings[index].priceCents)
    }))
  }

  saveSearch(userId: string, input: SaveSearchDto) {
    if (!input.query.trim()) throw new BadRequestException('Search query is required')
    return this.prisma.savedSearch.create({
      data: { userId, query: input.query.trim(), filters: (input.filters ?? {}) as Prisma.InputJsonValue }
    })
  }

  listSavedSearches(userId: string) {
    return this.prisma.savedSearch.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } })
  }

  async updateSavedSearch(userId: string, id: string, input: UpdateSavedSearchDto) {
    // Scoped by userId so one member cannot edit another's saved search.
    const existing = await this.prisma.savedSearch.findFirst({ where: { id, userId } })
    if (!existing) throw new NotFoundException('Saved search not found')
    return this.prisma.savedSearch.update({
      where: { id },
      data: {
        ...(input.query !== undefined ? { query: input.query.trim() } : {}),
        ...(input.filters !== undefined ? { filters: input.filters as Prisma.InputJsonValue } : {})
      }
    })
  }

  async deleteSavedSearch(userId: string, id: string) {
    const result = await this.prisma.savedSearch.deleteMany({ where: { id, userId } })
    if (result.count === 0) throw new NotFoundException('Saved search not found')
    return { deleted: true }
  }

  // ------------------------------------------------------------------ discovery

  async neighborhoodCounts() {
    const rows = await this.prisma.listing.groupBy({
      by: ['neighborhood'],
      where: { status: 'PUBLISHED', deletedAt: null, seller: activeAccountWhere },
      _count: { _all: true }
    })
    return rows
      .filter((row): row is typeof row & { neighborhood: string } => Boolean(row.neighborhood))
      .map(row => ({ neighborhood: row.neighborhood, count: row._count._all }))
      .sort((a, b) => b.count - a.count || a.neighborhood.localeCompare(b.neighborhood))
  }

  // -------------------------------------------------------------------- helpers

  private publicWhere(query: ListListingsQuery, ratedSellers?: string[]): Prisma.ListingWhereInput {
    const search = query.query?.trim()
    const where: Prisma.ListingWhereInput = {
      // A draft is never public regardless of the requested status.
      // A suspended seller's rows stay published in the database and
      // reappear when the account is ACTIVE again.
      status: query.status ?? 'PUBLISHED',
      deletedAt: null,
      seller: { ...activeAccountWhere, ...(query.emailVerifiedSeller ? emailConfirmedWhere : {}) },
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(ratedSellers ? { AND: [{ sellerId: { in: ratedSellers } }] } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.condition ? { condition: query.condition } : {}),
      ...(query.deliveryAvailable !== undefined ? { deliveryAvailable: query.deliveryAvailable } : {}),
      ...(query.city ? { city: { equals: query.city, mode: 'insensitive' } } : {}),
      ...(query.neighborhood ? { neighborhood: { equals: query.neighborhood, mode: 'insensitive' } } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
              { neighborhood: { contains: search, mode: 'insensitive' } }
            ]
          }
        : {}),
      ...this.priceWhere(query)
    }
    return where
  }

  /**
   * Filters that travel with the ST_DWithin query. Status, deletedAt, and
   * the seller's ACTIVE check live in pageWithinRadius, so a draft, a
   * paused or archived row, and a suspended seller cannot match.
   */
  private radiusExtra(query: ListListingsQuery, ratedSellers?: string[]): Prisma.Sql {
    this.priceWhere(query)
    const status = query.status ?? 'PUBLISHED'
    const parts: Prisma.Sql[] = [Prisma.sql`row.status = CAST(${status} AS "ListingStatus")`]
    if (query.sellerId) parts.push(Prisma.sql`row."sellerId" = CAST(${query.sellerId} AS uuid)`)
    if (ratedSellers) parts.push(Prisma.sql`row."sellerId" = ANY(CAST(${ratedSellers} AS uuid[]))`)
    if (query.emailVerifiedSeller) {
      parts.push(Prisma.sql`owner."emailVerifiedAt" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "PassportPrivacySettings" AS privacy
        WHERE privacy."userId" = owner.id AND privacy."showTrustSignals" = false
      )`)
    }
    if (query.categoryId) parts.push(Prisma.sql`row."categoryId" = CAST(${query.categoryId} AS uuid)`)
    if (query.condition) parts.push(Prisma.sql`row.condition = ${query.condition}`)
    if (query.deliveryAvailable !== undefined) parts.push(Prisma.sql`row."deliveryAvailable" = ${query.deliveryAvailable}`)
    if (query.city) parts.push(Prisma.sql`LOWER(row.city) = LOWER(${query.city})`)
    if (query.neighborhood) parts.push(Prisma.sql`LOWER(row.neighborhood) = LOWER(${query.neighborhood})`)
    if (query.minPriceCents !== undefined) parts.push(Prisma.sql`row."priceCents" IS NOT NULL AND row."priceCents" >= ${query.minPriceCents}`)
    if (query.maxPriceCents !== undefined) parts.push(Prisma.sql`row."priceCents" IS NOT NULL AND row."priceCents" <= ${query.maxPriceCents}`)
    const search = query.query?.trim()
    if (search) {
      parts.push(Prisma.sql`(
        ${ilikeContains('row.title', search)}
        OR ${ilikeContains('row.description', search)}
        OR ${ilikeContains('row.neighborhood', search)}
      )`)
    }
    return Prisma.join(parts, ' AND ')
  }

  private priceWhere(query: ListListingsQuery): Prisma.ListingWhereInput {
    if (query.minPriceCents === undefined && query.maxPriceCents === undefined) return {}
    if (
      query.minPriceCents !== undefined &&
      query.maxPriceCents !== undefined &&
      query.minPriceCents > query.maxPriceCents
    ) {
      throw new BadRequestException('Minimum price cannot exceed maximum price')
    }
    return {
      priceCents: {
        ...(query.minPriceCents !== undefined ? { gte: query.minPriceCents } : {}),
        ...(query.maxPriceCents !== undefined ? { lte: query.maxPriceCents } : {}),
        not: null
      }
    }
  }

  private orderBy(sort: ListListingsQuery['sort']): Prisma.ListingOrderByWithRelationInput[] {
    switch (sort) {
      case 'oldest':
        return [{ createdAt: 'asc' }, { id: 'asc' }]
      case 'price_asc':
        // Listings with no price sort last rather than as zero.
        return [{ priceCents: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }] as Prisma.ListingOrderByWithRelationInput[]
      case 'price_desc':
        return [{ priceCents: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }] as Prisma.ListingOrderByWithRelationInput[]
      case 'relevance':
        // With a search term, list() ranks through relevancePage instead.
        // Without one, relevance has nothing to rank, so newest comes first.
        return [{ createdAt: 'desc' }, { id: 'desc' }]
      default:
        return [{ createdAt: 'desc' }, { id: 'desc' }]
    }
  }

  /**
   * "Most relevant" puts listings whose title matches the search ahead of
   * listings that match only in the description or neighborhood, newest first
   * within each group. Two queries page across the groups so offset paging
   * stays exact.
   *
   * This replaced an orderBy that asked Prisma for `nulls: 'last'` on the
   * title and description columns. Both are required, Prisma rejects that
   * option on a required column, and every text search with the default sort
   * answered 500.
   */
  private async relevancePage(where: Prisma.ListingWhereInput, search: string, limit: number, offset: number) {
    const titleMatch: Prisma.ListingWhereInput = { title: { contains: search, mode: 'insensitive' } }
    const titleWhere: Prisma.ListingWhereInput = { AND: [where, titleMatch] }
    const otherWhere: Prisma.ListingWhereInput = { AND: [where, { NOT: titleMatch }] }
    const order: Prisma.ListingOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'desc' }]
    const select = { ...listingWithImages.select, latitude: true, longitude: true }
    const [titleTotal, otherTotal] = await Promise.all([
      this.prisma.listing.count({ where: titleWhere }),
      this.prisma.listing.count({ where: otherWhere })
    ])
    const first =
      offset < titleTotal
        ? await this.prisma.listing.findMany({ where: titleWhere, select, orderBy: order, take: limit, skip: offset })
        : []
    const remaining = limit - first.length
    const rest =
      remaining > 0
        ? await this.prisma.listing.findMany({
            where: otherWhere,
            select,
            orderBy: order,
            take: remaining,
            skip: Math.max(0, offset - titleTotal)
          })
        : []
    return { items: [...first, ...rest], total: titleTotal + otherTotal }
  }

  /**
   * Strips raw coordinates and adds a coarse location plus, when the caller
   * supplied an origin, the exact distance. This is the only place a public
   * listing shape is produced.
   */
  private withDistance<T extends { latitude: unknown; longitude: unknown }>(
    listing: T,
    query: { latitude?: number; longitude?: number },
    sqlDistance?: number | null
  ) {
    const { latitude: rawLat, longitude: rawLng, ...rest } = listing
    // Prisma returns Decimal columns as objects, so they are coerced before
    // any math. A Decimal would otherwise silently produce NaN.
    const latitude = toNumber(rawLat)
    const longitude = toNumber(rawLng)
    const hasCoords = latitude !== null && longitude !== null
    const miles = sqlDistance !== undefined ? sqlDistance : milesFrom(query, { latitude, longitude })
    return {
      ...rest,
      hasCoordinates: hasCoords,
      approximateLocation: hasCoords ? approximate(latitude, longitude) : null,
      distanceMiles: miles
    }
  }

  /**
   * The last step of every public read: fetchable image URLs, the seller's
   * public rating, whether their email is confirmed, and how many people saved it.
   */
  private async present<T extends PresentableListing>(listings: T[]) {
    const [ratings, saves] = await Promise.all([
      ratingsForOwners(this.prisma, listings.map(listing => listing.seller?.id ?? '')),
      this.saveCounts(listings.map(listing => listing.id))
    ])
    return listings.map(({ seller, images, ...listing }) => {
      const { emailVerifiedAt, passportPrivacy, ...person } = seller ?? {}
      return {
        ...listing,
        images: (images ?? []).map(image => ({ ...image, url: mediaUrl(image) })),
        savedCount: saves.get(listing.id) ?? 0,
        seller: {
          ...person,
          ...publicRating(ratings, seller?.id),
          emailVerified: Boolean(emailVerifiedAt) && passportPrivacy?.showTrustSignals !== false
        }
      }
    })
  }

  /**
   * How many people saved each listing on this page. A `_count` in the select
   * would add up every favorite in the database on every read.
   */
  private async saveCounts(listingIds: string[]) {
    if (listingIds.length === 0) return new Map<string, number>()
    const rows = await this.prisma.favorite.groupBy({
      by: ['listingId'],
      where: { listingId: { in: listingIds } },
      _count: { _all: true }
    })
    return new Map(rows.map(row => [row.listingId, row._count._all]))
  }

  private imagesOf(listingId: string) {
    return this.prisma.listingImage
      .findMany({ where: { listingId }, orderBy: { sortOrder: 'asc' } })
      .then(images => images.map(image => ({ ...image, url: mediaUrl(image) })))
  }

  private async ownedListing(userId: string, id: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id },
      include: { images: { select: { id: true, objectKey: true, sortOrder: true } } }
    })
    if (!listing) throw new NotFoundException('Listing not found')
    // Ownership is checked before status so a caller cannot probe another
    // user's archived listings by guessing ids.
    if (listing.sellerId !== userId) throw new ForbiddenException()
    if (listing.status === 'DELETED') throw new NotFoundException('Listing not found')
    return listing
  }

  private async persist(sellerId: string, input: Partial<CreateListingDto>, status: 'DRAFT' | 'PUBLISHED') {
    const location = await locationForPost(this.prisma, sellerId, input)
    const data: Prisma.ListingUncheckedCreateInput = {
      sellerId,
      categoryId: input.categoryId as string,
      // A draft stores empty strings rather than placeholder copy. Filling
      // in a real title is what makes it publishable, so placeholder text
      // cannot be used to bypass the publish-time content check.
      title: sanitizeText(input.title ?? '', 140),
      description: sanitizeText(input.description ?? '', 5000),
      priceCents: input.priceCents,
      condition: input.condition,
      neighborhood: sanitizeOptional(input.neighborhood, 80),
      city: sanitizeOptional(input.city, 80),
      ...location,
      radiusMiles: input.radiusMiles,
      pickupAvailable: input.pickupAvailable ?? true,
      deliveryAvailable: input.deliveryAvailable ?? false,
      shippingAvailable: input.shippingAvailable ?? false,
      status
    }
    if (status === 'DRAFT') return this.prisma.listing.create({ data })
    return this.prisma.$transaction(async tx => {
      const created = await tx.listing.create({ data })
      await this.tellFollowers(tx, created)
      return created
    })
  }
}

/** Members who can still be told about this seller's listings. */
function reachableBy(sellerId: string): Prisma.UserWhereInput {
  return {
    ...activeAccountWhere,
    id: { not: sellerId },
    blocksGiven: { none: { blockedId: sellerId } },
    blocksReceived: { none: { blockerId: sellerId } }
  }
}

/** The price at a moment in the past. Without a history the price never changed. */
function priceAt(history: Array<{ priceCents: number | null; createdAt: Date }>, at: Date, current: number | null) {
  if (history.length === 0) return current
  const earlier = history.filter(row => row.createdAt.getTime() <= at.getTime())
  return (earlier.at(-1) ?? history[0]).priceCents
}

/**
 * Same-origin media URL. The object key is random per upload, so the URL is
 * immutable and safe to cache for a year.
 */
function mediaUrl(image: { objectKey: string }) {
  const [, listingId, file] = image.objectKey.split('/')
  return listingId && file ? `/api/v1/media/listings/${listingId}/${file}` : ''
}

function assertComplete(listing: { title: string; description: string }) {
  if (listing.title.trim().length < 3 || listing.description.trim().length < 10) {
    throw new BadRequestException('Add a title and description before publishing.')
  }
}

/** An accepted offer holds the item until that exchange is finished or cancelled. */
function assertNotReserved(listing: { status: ListingStatus }) {
  if (listing.status === 'RESERVED') {
    throw new ConflictException('This listing is reserved for an accepted offer. Finish or cancel that exchange first.')
  }
}

/** Search results inside a radius are nearest first unless another order is asked for. */
function radiusOrder(sort: ListListingsQuery['sort']): Prisma.Sql | undefined {
  switch (sort) {
    case 'newest':
      return Prisma.sql`row."createdAt" DESC`
    case 'oldest':
      return Prisma.sql`row."createdAt" ASC`
    case 'price_asc':
      return Prisma.sql`row."priceCents" ASC NULLS LAST`
    case 'price_desc':
      return Prisma.sql`row."priceCents" DESC NULLS LAST`
    default:
      return undefined
  }
}

function clampLimit(limit?: number) {
  if (limit === undefined) return 24
  return Math.min(Math.max(limit, 1), 100)
}

export { distanceMiles, approximate, clampLimit }
