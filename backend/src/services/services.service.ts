import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, QuoteStatus } from '@prisma/client'
import { assertNotBlocked } from '../common/blocks'
import { activeAccountWhere } from '../common/active-account'
import { assertGeoQuery, orderByIds, pageWithinRadius } from '../common/geo-search'
import { rankedOrder, searchTerms, textMatchSql } from '../common/text-search'
import { publicRating, ratingsForOwners, type PublicRating } from '../common/public-rating'
import { centerFor, coarsen } from '../common/neighborhoods'
import { publicUserSelect } from '../common/public-user.select'
import { cleanList, cleanText, sanitizeText } from '../common/text'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { uploadedPhotoUrl } from '../photos/photo-url'
import { PrismaService } from '../prisma/prisma.service'
import { CreateQuoteDto, CreateServiceDto, ListServicesQuery, UpdateServiceDto } from './dto'

const publicServiceSelect = {
  id: true,
  title: true,
  businessName: true,
  description: true,
  category: true,
  startingPriceCents: true,
  location: true,
  availability: true,
  tags: true,
  imageKey: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: publicUserSelect }
} satisfies Prisma.ServiceListingSelect

const quoteForProviderSelect = {
  id: true,
  serviceId: true,
  preferredDate: true,
  preferredTime: true,
  notes: true,
  address: true,
  status: true,
  priceCents: true,
  createdAt: true,
  updatedAt: true,
  requester: { select: publicUserSelect }
} satisfies Prisma.ServiceQuoteSelect

type ProviderQuote = Prisma.ServiceQuoteGetPayload<{ select: typeof quoteForProviderSelect }>

function presentService<T extends { imageKey: string | null }>(row: T) {
  const { imageKey, ...rest } = row
  const publicRow = rest as T & {
    backgroundCheck?: boolean
    rating?: Prisma.Decimal | number | string | null
    reviewCount?: number
  }
  delete publicRow.backgroundCheck
  delete publicRow.rating
  delete publicRow.reviewCount
  // An uploaded photo gets the path it is served at; a stock photo id stays as it is.
  return { ...publicRow, image: uploadedPhotoUrl(imageKey) ?? imageKey }
}

function presentQuoteForProvider(quote: ProviderQuote) {
  const card = {
    id: quote.id,
    serviceId: quote.serviceId,
    preferredDate: quote.preferredDate,
    preferredTime: quote.preferredTime,
    notes: quote.notes,
    status: quote.status,
    priceCents: quote.priceCents,
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    requester: quote.requester
  }
  if (quote.status === QuoteStatus.ACCEPTED) return { ...card, address: quote.address }
  return card
}

@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxWriter
  ) {}

  async list(query: ListServicesQuery) {
    const origin = assertGeoQuery(query)
    if (origin || searchTerms(query.query).length > 0) {
      // A text search goes through SQL so it can match words in any order,
      // plurals and small typos (see common/text-search).
      const page = await pageWithinRadius(
        this.prisma,
        'ServiceListing',
        origin,
        serviceRadiusExtra(query),
        query.limit,
        query.offset,
        rankedOrder(SERVICE_PRIMARY, SERVICE_SECONDARY, query.query, Boolean(origin))
      )
      if (page.ids.length === 0) return []
      const rows = await this.prisma.serviceListing.findMany({
        where: { id: { in: page.ids } },
        select: publicServiceSelect
      })
      return this.withRatings(orderByIds(rows, page.ids).map(presentService))
    }
    const rows = await this.prisma.serviceListing.findMany({
      where: {
        status: 'PUBLISHED',
        deletedAt: null,
        owner: activeAccountWhere,
        ...(query.category ? { category: query.category } : {})
      },
      select: publicServiceSelect,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset
    })
    return this.withRatings(rows.map(presentService))
  }

  async categoryCounts(): Promise<Record<string, number>> {
    const groups = await this.prisma.serviceListing.groupBy({
      by: ['category'],
      where: { status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere },
      _count: { _all: true }
    })
    return Object.fromEntries(groups.map(group => [group.category, group._count._all]))
  }

  async get(id: string) {
    const row = await this.prisma.serviceListing.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere },
      select: publicServiceSelect
    })
    if (!row) throw new NotFoundException('Service not found')
    const [presented] = await this.withRatings([presentService(row)])
    return presented
  }

  async toggleSave(userId: string, serviceId: string) {
    await this.get(serviceId)
    const where = { userId, serviceId }
    const removed = await this.prisma.serviceSave.deleteMany({ where })
    if (removed.count > 0) return { saved: false }
    await this.prisma.serviceSave.createMany({ data: [where], skipDuplicates: true })
    return { saved: true }
  }

  async listSaved(userId: string) {
    const rows = await this.prisma.serviceSave.findMany({
      where: { userId, service: { status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere } },
      select: { createdAt: true, service: { select: publicServiceSelect } },
      orderBy: { createdAt: 'desc' }
    })
    const services = await this.withRatings(rows.map(row => presentService(row.service)))
    return rows.map((row, index) => ({ createdAt: row.createdAt, service: services[index] }))
  }

  async create(ownerId: string, input: CreateServiceDto) {
    const created = await this.prisma.serviceListing.create({
      data: {
        ownerId,
        title: input.title.trim(),
        businessName: input.businessName.trim(),
        description: sanitizeText(input.description),
        category: input.category,
        startingPriceCents: input.startingPriceCents,
        location: input.location.trim(),
        availability: input.availability.trim(),
        tags: cleanList(input.tags) ?? [],
        imageKey: cleanText(input.imageKey),
        ...placeOf(input),
        status: 'PUBLISHED'
      },
      select: publicServiceSelect
    })
    const [presented] = await this.withRatings([presentService(created)])
    return presented
  }

  async update(userId: string, id: string, input: UpdateServiceDto) {
    await this.requireOwner(id, userId)
    await this.prisma.serviceListing.update({
      where: { id },
      data: {
        title: input.title?.trim(),
        businessName: input.businessName?.trim(),
        description: input.description?.trim(),
        category: input.category,
        startingPriceCents: input.startingPriceCents,
        location: input.location?.trim(),
        availability: input.availability?.trim(),
        tags: cleanList(input.tags),
        imageKey: cleanText(input.imageKey),
        ...placeOf(input)
      }
    })
    return this.get(id)
  }

  async archive(userId: string, id: string) {
    await this.requireOwner(id, userId)
    await this.prisma.serviceListing.update({ where: { id }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
    return { id, status: 'ARCHIVED' as const }
  }

  async createQuote(userId: string, serviceId: string, input: CreateQuoteDto) {
    const service = await this.prisma.serviceListing.findFirst({
      where: { id: serviceId, status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere },
      select: { ownerId: true, title: true }
    })
    if (!service) throw new NotFoundException('Service not found')
    if (service.ownerId === userId) throw new BadRequestException('You cannot request a quote on your own service')
    await assertNotBlocked(this.prisma, userId, service.ownerId)
    const quote = await this.prisma.serviceQuote.create({
      data: {
        serviceId,
        requesterId: userId,
        preferredDate: cleanText(input.preferredDate),
        preferredTime: cleanText(input.preferredTime),
        notes: sanitizeText(input.notes, 4000),
        address: cleanText(input.address),
        status: 'PENDING'
      },
      select: {
        id: true,
        serviceId: true,
        preferredDate: true,
        preferredTime: true,
        notes: true,
        address: true,
        status: true,
        createdAt: true,
        updatedAt: true
      }
    })
    await this.outbox.record(
      DOMAIN_EVENTS.serviceQuoteRequested,
      { quoteId: quote.id, serviceTitle: service.title, recipientId: service.ownerId },
      { actorId: userId, dedupe: [quote.id] }
    )
    return quote
  }

  /** The provider's own services, each with the quote requests it received. */
  async listForProvider(userId: string) {
    const rows = await this.prisma.serviceListing.findMany({
      where: { ownerId: userId, deletedAt: null },
      select: { id: true, title: true, status: true, quotes: { select: quoteForProviderSelect, orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'desc' }
    })
    return rows.map(row => ({ ...row, quotes: row.quotes.map(presentQuoteForProvider) }))
  }

  async listMyQuotes(userId: string) {
    const rows = await this.prisma.serviceQuote.findMany({
      where: { requesterId: userId },
      select: {
        id: true,
        serviceId: true,
        preferredDate: true,
        preferredTime: true,
        notes: true,
        address: true,
        status: true,
        priceCents: true,
        createdAt: true,
        updatedAt: true,
        service: { select: publicServiceSelect }
      },
      orderBy: { createdAt: 'desc' }
    })
    const presented = rows.map(row => ({ ...row, service: presentService(row.service) }))
    const summaries = await ratingsForOwners(this.prisma, presented.map(row => row.service.owner.id))
    return presented.map(row => ({
      ...row,
      service: { ...row.service, ...publicRating(summaries, row.service.owner.id) }
    }))
  }

  async listQuotesForProvider(userId: string, serviceId: string) {
    await this.requireOwner(serviceId, userId)
    const quotes = await this.prisma.serviceQuote.findMany({
      where: { serviceId },
      select: quoteForProviderSelect,
      orderBy: { createdAt: 'desc' }
    })
    return quotes.map(presentQuoteForProvider)
  }

  acceptQuote(userId: string, quoteId: string, priceCents?: number) {
    return this.answerQuote(userId, quoteId, QuoteStatus.ACCEPTED, priceCents)
  }

  declineQuote(userId: string, quoteId: string) {
    return this.answerQuote(userId, quoteId, QuoteStatus.DECLINED)
  }

  private async answerQuote(userId: string, quoteId: string, status: QuoteStatus, priceCents?: number) {
    const quote = await this.prisma.serviceQuote.findUnique({
      where: { id: quoteId },
      select: {
        ...quoteForProviderSelect,
        service: { select: { ownerId: true, title: true, deletedAt: true, status: true } }
      }
    })
    if (!quote || quote.service.deletedAt || quote.service.status !== 'PUBLISHED') throw new NotFoundException('Quote not found')
    if (quote.service.ownerId !== userId) throw new ForbiddenException('Only the provider can answer a quote request')
    if (quote.status === status) return presentQuoteForProvider(quote)
    await assertNotBlocked(this.prisma, userId, quote.requester.id)
    // Conditional, so an accept and a decline sent together cannot both win.
    const claimed = await this.prisma.serviceQuote.updateMany({
      where: { id: quoteId, status: QuoteStatus.PENDING },
      data: { status, priceCents }
    })
    if (claimed.count === 0) throw new ConflictException('This quote request was already answered')
    await this.outbox.record(
      DOMAIN_EVENTS.serviceQuoteAnswered,
      { quoteId, serviceTitle: quote.service.title, recipientId: quote.requester.id, status },
      { actorId: userId, dedupe: [quoteId] }
    )
    const updated = await this.prisma.serviceQuote.findUniqueOrThrow({ where: { id: quoteId }, select: quoteForProviderSelect })
    return presentQuoteForProvider(updated)
  }

  private async requireOwner(id: string, userId: string) {
    const row = await this.prisma.serviceListing.findUnique({ where: { id }, select: { ownerId: true, deletedAt: true } })
    if (!row || row.deletedAt) throw new NotFoundException('Service not found')
    if (row.ownerId !== userId) throw new ForbiddenException('You can only change your own service')
  }

  private async withRatings<T extends { owner: { id: string } }>(rows: T[]): Promise<Array<T & PublicRating>> {
    const summaries = await ratingsForOwners(this.prisma, rows.map(row => row.owner.id))
    return rows.map(row => ({ ...row, ...publicRating(summaries, row.owner.id) }))
  }
}

function serviceRadiusExtra(query: ListServicesQuery): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`row.status = 'PUBLISHED'`]
  if (query.category) parts.push(Prisma.sql`row.category = ${query.category}`)
  const match = textMatchSql([...SERVICE_PRIMARY, ...SERVICE_SECONDARY], query.query)
  if (match) parts.push(match)
  return Prisma.join(parts, ' AND ')
}

const SERVICE_PRIMARY = ['row.title', 'row."businessName"']
const SERVICE_SECONDARY = ['row.description', 'row.category', 'row.location']

/**
 * Coordinates from the free-text location: a known neighborhood, the city, or
 * nothing when it names neither, as "Remote" does. An edit that leaves the
 * location alone returns nothing, so it does not move the post.
 */
function placeOf(input: { latitude?: number; longitude?: number; location?: string }) {
  if (input.latitude !== undefined && input.longitude !== undefined) return coarsen(input.latitude, input.longitude)
  if (input.location === undefined) return {}
  return centerFor(input.location) ?? { latitude: null, longitude: null }
}
