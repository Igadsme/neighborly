import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException
} from '@nestjs/common'
import { ListingStatus, OfferStatus, Prisma, TransactionStatus } from '@prisma/client'
import { activeAccountWhere } from '../common/active-account'
import { assertNotBlocked } from '../common/blocks'
import { audit } from '../common/logger'
import { publicUserSelect } from '../common/public-user.select'
import { sanitizeText } from '../common/text'
import { DOMAIN_EVENTS, DomainEventType } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { AcceptListingOfferDto, CounterListingOfferDto, CreateListingOfferDto } from './listing-offers.dto'

type Tx = Prisma.TransactionClient

const OPEN: OfferStatus[] = [OfferStatus.PENDING, OfferStatus.COUNTERED]

const offerSelect = {
  id: true,
  listingId: true,
  buyerId: true,
  amountCents: true,
  proposedById: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  buyer: { select: publicUserSelect },
  listing: {
    select: { id: true, title: true, priceCents: true, status: true, sellerId: true, seller: { select: publicUserSelect } }
  },
  revisions: {
    orderBy: { createdAt: 'asc' as const },
    select: { id: true, fromUserId: true, amountCents: true, message: true, createdAt: true }
  },
  transaction: { select: { id: true, conversationId: true, status: true } }
} satisfies Prisma.ListingOfferSelect

/**
 * Offers on listings, and the exchange an accepted one starts.
 *
 * The listing row is the contended resource: creating and accepting both lock
 * it, so an item can be promised to one buyer only.
 */
@Injectable()
export class ListingOffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxWriter
  ) {}

  async create(buyerId: string, listingId: string, input: CreateListingOfferDto) {
    const listing = await this.prisma.listing.findFirst({
      where: { id: listingId, deletedAt: null, status: ListingStatus.PUBLISHED, seller: activeAccountWhere },
      select: { sellerId: true, title: true, priceCents: true, borrowable: true }
    })
    if (!listing) throw new NotFoundException('This listing is not taking offers')
    if (listing.sellerId === buyerId) throw new BadRequestException('You cannot make an offer on your own listing')
    if (listing.borrowable) throw new BadRequestException('This item is for borrowing, not for sale')
    if (listing.priceCents && input.amountCents === undefined) throw new BadRequestException('Enter the amount you are offering')
    await assertNotBlocked(this.prisma, buyerId, listing.sellerId)

    const id = await this.prisma.$transaction(async tx => {
      await this.lockListing(tx, listingId, ListingStatus.PUBLISHED)
      const open = await tx.listingOffer.findFirst({
        where: { listingId, buyerId, status: { in: OPEN } },
        select: { id: true }
      })
      if (open) throw new ConflictException('You already have an open offer on this listing')
      const amountCents = input.amountCents ?? null
      const offer = await tx.listingOffer.create({
        data: {
          listingId,
          buyerId,
          proposedById: buyerId,
          amountCents,
          revisions: { create: { fromUserId: buyerId, amountCents, message: clean(input.message) } }
        }
      })
      await this.record(tx, DOMAIN_EVENTS.listingOfferReceived, buyerId, listing.sellerId, {
        offerId: offer.id,
        listingId,
        listingTitle: listing.title
      })
      return offer.id
    })
    audit('listing_offer.created', { buyerId, offerId: id, listingId })
    return this.present(id)
  }

  /** The seller sees every offer on the listing; anyone else sees their own. */
  async listForListing(userId: string, listingId: string) {
    const listing = await this.prisma.listing.findUnique({ where: { id: listingId }, select: { sellerId: true } })
    // Someone else's id and an id that does not exist look the same: no offers.
    return this.prisma.listingOffer.findMany({
      where: { listingId, ...(listing?.sellerId === userId ? {} : { buyerId: userId }) },
      select: offerSelect,
      orderBy: { createdAt: 'desc' },
      take: 100
    })
  }

  /** Offers the member made or received, newest activity first. */
  listMine(userId: string) {
    return this.prisma.listingOffer.findMany({
      where: { OR: [{ buyerId: userId }, { listing: { sellerId: userId } }] },
      select: offerSelect,
      orderBy: { updatedAt: 'desc' },
      take: 100
    })
  }

  /** Puts a new price on the table. Only the other person can then accept it. */
  async counter(userId: string, offerId: string, input: CounterListingOfferDto) {
    const { offer, otherId } = await this.party(userId, offerId)
    await assertNotBlocked(this.prisma, userId, otherId)
    await this.prisma.$transaction(async tx => {
      await this.lockListing(tx, offer.listingId, ListingStatus.PUBLISHED)
      const claimed = await tx.listingOffer.updateMany({
        where: { id: offerId, status: { in: OPEN } },
        data: { status: OfferStatus.COUNTERED, amountCents: input.amountCents, proposedById: userId }
      })
      if (claimed.count === 0) throw new ConflictException('This offer is closed')
      const revision = await tx.listingOfferRevision.create({
        data: { offerId, fromUserId: userId, amountCents: input.amountCents, message: clean(input.message) }
      })
      await this.record(
        tx,
        DOMAIN_EVENTS.listingOfferCountered,
        userId,
        otherId,
        { offerId, listingId: offer.listingId, listingTitle: offer.listing.title },
        revision.id
      )
    })
    audit('listing_offer.countered', { userId, offerId })
    return this.present(offerId)
  }

  /** Reserves the listing and opens the exchange, all or nothing. */
  async accept(userId: string, offerId: string, input: AcceptListingOfferDto) {
    const { offer, otherId } = await this.party(userId, offerId)
    await assertNotBlocked(this.prisma, userId, otherId)
    const other = await this.prisma.user.findFirst({ where: { id: otherId, ...activeAccountWhere }, select: { id: true } })
    if (!other) throw new BadRequestException('This person can no longer take part in an exchange')

    const conversationId = await this.prisma.$transaction(async tx => {
      await this.lockListing(tx, offer.listingId, ListingStatus.PUBLISHED)
      const current = await tx.listingOffer.findUniqueOrThrow({ where: { id: offerId } })
      if (!OPEN.includes(current.status)) throw new ConflictException('This offer is closed')
      if (current.proposedById === userId) {
        throw new BadRequestException('The other person has to accept the price you proposed')
      }
      if (current.amountCents !== (input.amountCents ?? null)) {
        throw new ConflictException('The price changed. Check the new one before accepting.')
      }
      // Closing an offer does not lock the listing, so the claim is conditional.
      const claimed = await tx.listingOffer.updateMany({
        where: { id: offerId, status: { in: OPEN } },
        data: { status: OfferStatus.ACCEPTED }
      })
      if (claimed.count === 0) throw new ConflictException('This offer is closed')
      await tx.listing.update({ where: { id: offer.listingId }, data: { status: ListingStatus.RESERVED } })
      const conversation = await tx.conversation.create({
        data: { participants: { create: [{ userId: offer.buyerId }, { userId: offer.listing.sellerId }] } }
      })
      const transaction = await tx.transaction.create({
        data: {
          listingOfferId: offerId,
          conversationId: conversation.id,
          status: TransactionStatus.ACCEPTED,
          participants: {
            create: [
              { userId: offer.buyerId, role: 'buyer' },
              { userId: offer.listing.sellerId, role: 'seller' }
            ]
          },
          milestones: { create: { toStatus: TransactionStatus.ACCEPTED, actorId: userId } }
        }
      })
      await this.record(tx, DOMAIN_EVENTS.listingOfferAccepted, userId, otherId, {
        offerId,
        listingId: offer.listingId,
        listingTitle: offer.listing.title,
        transactionId: transaction.id,
        conversationId: conversation.id
      })
      return conversation.id
    })
    audit('listing_offer.accepted', { userId, offerId, conversationId })
    return this.present(offerId)
  }

  /** The buyer withdraws, or the seller declines. Either way it is closed. */
  async close(userId: string, offerId: string) {
    const { offer, otherId } = await this.party(userId, offerId)
    const status = userId === offer.buyerId ? OfferStatus.WITHDRAWN : OfferStatus.REJECTED
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.listingOffer.updateMany({ where: { id: offerId, status: { in: OPEN } }, data: { status } })
      if (claimed.count === 0) throw new ConflictException('This offer is closed')
      await this.record(tx, DOMAIN_EVENTS.listingOfferClosed, userId, otherId, {
        offerId,
        listingId: offer.listingId,
        listingTitle: offer.listing.title,
        status
      })
    })
    audit('listing_offer.closed', { userId, offerId, status })
    return this.present(offerId)
  }

  private present(id: string) {
    return this.prisma.listingOffer.findUniqueOrThrow({ where: { id }, select: offerSelect })
  }

  private async party(userId: string, offerId: string) {
    const offer = await this.prisma.listingOffer.findUnique({
      where: { id: offerId },
      include: { listing: { select: { sellerId: true, title: true } } }
    })
    // The same answer for a missing offer and someone else's, so ids cannot be probed.
    if (!offer || (offer.buyerId !== userId && offer.listing.sellerId !== userId)) {
      throw new NotFoundException('Offer not found')
    }
    return { offer, otherId: offer.buyerId === userId ? offer.listing.sellerId : offer.buyerId }
  }

  private async lockListing(tx: Tx, listingId: string, expected: ListingStatus) {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${listingId}::uuid FOR UPDATE`
    const listing = await tx.listing.findUnique({ where: { id: listingId }, select: { status: true, deletedAt: true } })
    if (!listing || listing.deletedAt || listing.status !== expected) {
      throw new ConflictException('This listing is no longer taking offers')
    }
  }

  private record(
    tx: Tx,
    type: DomainEventType,
    actorId: string,
    recipientId: string,
    payload: Record<string, string>,
    ...extra: string[]
  ) {
    return this.outbox.record(type, { ...payload, recipientId }, { actorId, dedupe: [payload.offerId, ...extra] }, tx)
  }
}

/**
 * Moves the listing behind an exchange when that exchange ends. Runs in the
 * caller's transaction. An exchange that came from a request has no listing.
 */
export async function settleListing(tx: Tx, listingOfferId: string | null, from: TransactionStatus, to: TransactionStatus) {
  if (!listingOfferId) return
  const ended: TransactionStatus[] = [TransactionStatus.COMPLETED, TransactionStatus.CANCELLED, TransactionStatus.REFUNDED]
  if (!ended.includes(to)) return
  const offer = await tx.listingOffer.findUnique({ where: { id: listingOfferId }, select: { listingId: true } })
  if (!offer) return
  const status =
    to === TransactionStatus.COMPLETED
      ? ListingStatus.SOLD
      : // After a dispute the seller decides whether to list it again.
        from === TransactionStatus.DISPUTED
        ? ListingStatus.ARCHIVED
        : ListingStatus.PUBLISHED
  await tx.listing.updateMany({ where: { id: offer.listingId, status: ListingStatus.RESERVED }, data: { status } })
  if (status === ListingStatus.SOLD) {
    await tx.listingOffer.updateMany({
      where: { listingId: offer.listingId, status: { in: OPEN } },
      data: { status: OfferStatus.EXPIRED }
    })
  }
}

function clean(message?: string) {
  return sanitizeText(message ?? '', 1000) || null
}

/** Closes what a member leaving would otherwise leave hanging for the other side. */
export async function releaseListingOffers(tx: Tx, userId: string) {
  const active = await tx.transaction.findMany({
    where: {
      listingOfferId: { not: null },
      status: { in: [TransactionStatus.ACCEPTED, TransactionStatus.SCHEDULED, TransactionStatus.IN_PROGRESS] },
      participants: { some: { userId } }
    },
    select: { id: true, status: true, listingOfferId: true }
  })
  for (const row of active) {
    await tx.transaction.update({ where: { id: row.id }, data: { status: TransactionStatus.CANCELLED } })
    await tx.transactionMilestone.create({
      data: { transactionId: row.id, fromStatus: row.status, toStatus: TransactionStatus.CANCELLED, actorId: userId }
    })
    await settleListing(tx, row.listingOfferId, row.status, TransactionStatus.CANCELLED)
  }
  await tx.listingOffer.updateMany({
    where: { status: { in: OPEN }, OR: [{ buyerId: userId }, { listing: { sellerId: userId } }] },
    data: { status: OfferStatus.WITHDRAWN }
  })
}
