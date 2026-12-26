import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { TransactionStatus } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { createTestPrisma, drainUntilDelivered } from '../common/testing/integration-fixtures'
import { stubStorage } from '../common/testing/stub-storage'
import { OutboxWriter } from '../events/outbox-writer'
import { MessagingGateway } from '../messaging/messaging.gateway'
import { NotificationWorker } from '../notifications/notification-worker'
import { PrismaService } from '../prisma/prisma.service'
import { TransactionsService } from '../transactions/transactions.service'
import { ListingOffersService, releaseListingOffers } from './listing-offers.service'
import { ListingsService } from './listings.service'

const IN_AN_HOUR = () => new Date(Date.now() + 3_600_000).toISOString()
const TOMORROW = () => new Date(Date.now() + 86_400_000).toISOString()

describe('Listing offers and the exchanges they start, against real PostgreSQL', () => {
  let prisma: PrismaService
  let listings: ListingsService
  let offers: ListingOffersService
  let exchanges: TransactionsService
  let worker: NotificationWorker
  let category: string
  let seller: string
  let buyer: string
  let rival: string
  let staff: string

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    const outbox = new OutboxWriter(prisma)
    listings = new ListingsService(prisma, stubStorage().provider.useValue, new OutboxWriter(prisma))
    offers = new ListingOffersService(prisma, outbox)
    exchanges = new TransactionsService(prisma, outbox)
    worker = new NotificationWorker(prisma, { publishNotification: async () => undefined } as unknown as MessagingGateway)
    const slug = `offers-${randomUUID()}`
    category = (await prisma.category.create({ data: { name: slug, slug } })).id
    seller = await makeUser()
    buyer = await makeUser()
    rival = await makeUser()
    staff = await makeUser()
    await prisma.staffRoleAssignment.create({ data: { userId: staff, role: 'MODERATOR' } })
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function makeUser() {
    const id = randomUUID()
    await prisma.user.create({ data: { id, email: `offers-${id}@example.com`, passwordHash: 'stub' } })
    await prisma.profile.create({ data: { userId: id, firstName: 'Test', lastName: 'Neighbor' } })
    return id
  }

  function makeListing(overrides: Record<string, unknown> = {}, owner = seller) {
    return listings.create(owner, {
      categoryId: category,
      title: 'Oak dining chair',
      description: 'Solid oak dining chair in good shape',
      priceCents: 5000,
      neighborhood: 'Inman Park',
      ...overrides
    } as never)
  }

  const statusOf = async (id: string) => (await prisma.listing.findUniqueOrThrow({ where: { id } })).status

  async function acceptedExchange() {
    const listing = await makeListing()
    const offer = await offers.create(buyer, listing.id, { amountCents: 4000 })
    const accepted = await offers.accept(seller, offer.id, { amountCents: 4000 })
    return { listing, offer, transactionId: accepted.transaction!.id, conversationId: accepted.transaction!.conversationId }
  }

  async function disputedExchange() {
    const exchange = await acceptedExchange()
    await exchanges.transition(buyer, exchange.transactionId, { status: 'SCHEDULED', startsAt: IN_AN_HOUR() })
    await exchanges.transition(buyer, exchange.transactionId, { status: 'IN_PROGRESS' })
    await exchanges.transition(buyer, exchange.transactionId, { status: 'DISPUTED', note: 'The chair is broken' })
    return exchange
  }

  it('runs an offer, a counter, and an acceptance through to a sold listing', async () => {
    const listing = await makeListing()
    const offer = await offers.create(buyer, listing.id, { amountCents: 3000, message: 'Can pick up today' })
    expect(offer).toMatchObject({ status: 'PENDING', amountCents: 3000, proposedById: buyer, transaction: null })

    await expect(offers.accept(buyer, offer.id, { amountCents: 3000 })).rejects.toBeInstanceOf(BadRequestException)
    const countered = await offers.counter(seller, offer.id, { amountCents: 4000 })
    expect(countered).toMatchObject({ status: 'COUNTERED', amountCents: 4000, proposedById: seller })
    expect(countered.revisions.map(row => row.amountCents)).toEqual([3000, 4000])
    await expect(offers.accept(seller, offer.id, { amountCents: 4000 })).rejects.toBeInstanceOf(BadRequestException)
    // The buyer still has the old price on screen.
    await expect(offers.accept(buyer, offer.id, { amountCents: 3000 })).rejects.toBeInstanceOf(ConflictException)

    const other = await offers.create(rival, listing.id, { amountCents: 3500 })
    const accepted = await offers.accept(buyer, offer.id, { amountCents: 4000 })
    expect(accepted.status).toBe('ACCEPTED')
    expect(await statusOf(listing.id)).toBe('RESERVED')

    const id = accepted.transaction!.id
    const people = await prisma.conversationParticipant.findMany({
      where: { conversationId: accepted.transaction!.conversationId! },
      select: { userId: true }
    })
    expect(people.map(row => row.userId).sort()).toEqual([buyer, seller].sort())

    const mine = (await exchanges.list(seller)).find(row => row.id === id)!
    expect(mine.listingOffer).toMatchObject({ amountCents: 4000, listing: { title: 'Oak dining chair' } })

    await exchanges.transition(seller, id, { status: 'SCHEDULED', startsAt: IN_AN_HOUR() })
    await exchanges.transition(seller, id, { status: 'IN_PROGRESS' })
    await exchanges.transition(seller, id, { status: 'COMPLETED' })
    expect(await statusOf(listing.id)).toBe('RESERVED')
    await exchanges.transition(buyer, id, { status: 'COMPLETED' })
    expect(await statusOf(listing.id)).toBe('SOLD')
    expect((await prisma.listingOffer.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('EXPIRED')
  })

  it('promises the item to one buyer when two offers are accepted at once', async () => {
    const listing = await makeListing()
    const [a, b] = [
      await offers.create(buyer, listing.id, { amountCents: 4000 }),
      await offers.create(rival, listing.id, { amountCents: 4100 })
    ]
    const results = await Promise.allSettled([
      offers.accept(seller, a.id, { amountCents: 4000 }),
      offers.accept(seller, b.id, { amountCents: 4100 })
    ])
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    expect(await prisma.transaction.count({ where: { listingOffer: { listingId: listing.id } } })).toBe(1)
  })

  it('never starts an exchange from an offer withdrawn at the same moment', async () => {
    for (let round = 0; round < 5; round += 1) {
      const listing = await makeListing()
      const offer = await offers.create(buyer, listing.id, { amountCents: 4000 })
      const results = await Promise.allSettled([offers.close(buyer, offer.id), offers.accept(seller, offer.id, { amountCents: 4000 })])
      expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
      const { status, transaction } = await prisma.listingOffer.findUniqueOrThrow({
        where: { id: offer.id },
        include: { transaction: true }
      })
      expect(transaction !== null).toBe(status === 'ACCEPTED')
      expect(await statusOf(listing.id)).toBe(status === 'ACCEPTED' ? 'RESERVED' : 'PUBLISHED')
    }
  })

  it('refuses offers that make no sense', async () => {
    const listing = await makeListing()
    await expect(offers.create(seller, listing.id, { amountCents: 100 })).rejects.toBeInstanceOf(BadRequestException)
    await expect(offers.create(buyer, listing.id, {})).rejects.toBeInstanceOf(BadRequestException)
    await offers.create(buyer, listing.id, { amountCents: 100 })
    await expect(offers.create(buyer, listing.id, { amountCents: 200 })).rejects.toBeInstanceOf(ConflictException)
    const tool = await makeListing()
    await prisma.listing.update({ where: { id: tool.id }, data: { borrowable: true } })
    await expect(offers.create(buyer, tool.id, { amountCents: 100 })).rejects.toBeInstanceOf(BadRequestException)
    const draft = await listings.saveDraft(seller, { categoryId: category, title: 'Unfinished bench' } as never)
    await expect(offers.create(buyer, draft.id, { amountCents: 100 })).rejects.toBeInstanceOf(NotFoundException)
  })

  it('refuses an offer between people who blocked each other', async () => {
    const blocked = await makeUser()
    const listing = await makeListing()
    await prisma.blockedUser.create({ data: { blockerId: seller, blockedId: blocked } })
    await expect(offers.create(blocked, listing.id, { amountCents: 100 })).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('shows and hands offers only to the people in them', async () => {
    const listing = await makeListing()
    const offer = await offers.create(buyer, listing.id, { amountCents: 4000 })
    await expect(offers.accept(rival, offer.id, { amountCents: 4000 })).rejects.toBeInstanceOf(NotFoundException)
    await expect(offers.counter(rival, offer.id, { amountCents: 1 })).rejects.toBeInstanceOf(NotFoundException)
    await expect(offers.close(rival, offer.id)).rejects.toBeInstanceOf(NotFoundException)
    expect(await offers.listForListing(rival, listing.id)).toEqual([])
    expect(await offers.listForListing(seller, listing.id)).toHaveLength(1)
    expect((await offers.listMine(rival)).some(row => row.id === offer.id)).toBe(false)
    expect(JSON.stringify(await offers.listForListing(seller, listing.id))).not.toContain('@example.com')
  })

  it('keeps a reserved listing from being sold or withdrawn, and out of browsing', async () => {
    const { listing } = await acceptedExchange()
    await expect(listings.markSold(seller, listing.id)).rejects.toBeInstanceOf(ConflictException)
    await expect(listings.remove(seller, listing.id)).rejects.toBeInstanceOf(ConflictException)
    await expect(offers.create(rival, listing.id, { amountCents: 1 })).rejects.toBeInstanceOf(NotFoundException)
    expect((await listings.list({ limit: 48 })).items.some(row => row.id === listing.id)).toBe(false)
    expect((await listings.get(listing.id)).status).toBe('RESERVED')
  })

  it('puts the listing back when the exchange is cancelled', async () => {
    const { listing, transactionId } = await acceptedExchange()
    await exchanges.transition(buyer, transactionId, { status: 'CANCELLED' })
    expect(await statusOf(listing.id)).toBe('PUBLISHED')
    // The same buyer may try again.
    await expect(offers.create(buyer, listing.id, { amountCents: 4500 })).resolves.toMatchObject({ status: 'PENDING' })
  })

  it('frees the other person when a member deletes their account', async () => {
    const leaver = await makeUser()
    const reserved = await makeListing()
    const accepted = await offers.create(leaver, reserved.id, { amountCents: 4000 })
    const { transaction } = await offers.accept(seller, accepted.id, { amountCents: 4000 })
    const open = await offers.create(leaver, (await makeListing()).id, { amountCents: 4000 })
    await prisma.$transaction(tx => releaseListingOffers(tx, leaver))
    expect(await statusOf(reserved.id)).toBe('PUBLISHED')
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id: transaction!.id } })).status).toBe('CANCELLED')
    expect((await prisma.listingOffer.findUniqueOrThrow({ where: { id: open.id } })).status).toBe('WITHDRAWN')
  })

  it('notifies the other person at each step, with a link that opens it', async () => {
    const [from, to] = [await makeUser(), await makeUser()]
    const listing = await makeListing({ title: 'Walnut lamp' }, to)
    const offer = await offers.create(from, listing.id, { amountCents: 100 })
    await offers.counter(to, offer.id, { amountCents: 200 })
    const accepted = await offers.accept(from, offer.id, { amountCents: 200 })
    const titles = (userId: string) => prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
    const received = await drainUntilDelivered(worker, () => titles(to), rows => rows.length >= 2)
    expect(received.map(row => row.title).sort()).toEqual(['New offer on "Walnut lamp"', 'Your price for "Walnut lamp" was accepted'])
    expect(received.find(row => row.type === 'offer_accepted')!.link).toBe(`/messages/${accepted.transaction!.conversationId}`)
    const countered = await drainUntilDelivered(worker, () => titles(from), rows => rows.length >= 1)
    expect(countered[0]).toMatchObject({ title: 'New price proposed for "Walnut lamp"', link: `/listings/${listing.id}` })
  })

  describe('rescheduling', () => {
    it('adds a new meetup time and tells the other person', async () => {
      const { transactionId } = await acceptedExchange()
      await expect(exchanges.reschedule(buyer, transactionId, { startsAt: TOMORROW() })).rejects.toBeInstanceOf(BadRequestException)
      await exchanges.transition(buyer, transactionId, { status: 'SCHEDULED', startsAt: IN_AN_HOUR(), locationNote: 'Library' })
      const later = TOMORROW()
      await exchanges.reschedule(seller, transactionId, { startsAt: later, locationNote: 'Cafe' })
      const row = (await exchanges.list(buyer)).find(item => item.id === transactionId)!
      expect(row.status).toBe('SCHEDULED')
      expect(row.appointments).toHaveLength(2)
      expect(row.appointments.at(-1)).toMatchObject({ startsAt: new Date(later), locationNote: 'Cafe' })
      const notices = await drainUntilDelivered(
        worker,
        () => prisma.notification.findMany({ where: { userId: buyer, title: 'The meetup for your exchange was changed' } }),
        rows => rows.length >= 1
      )
      expect(notices).toHaveLength(1)
    })

    it('refuses a past time and anyone outside the exchange', async () => {
      const { transactionId } = await acceptedExchange()
      await exchanges.transition(buyer, transactionId, { status: 'SCHEDULED', startsAt: IN_AN_HOUR() })
      await expect(exchanges.reschedule(rival, transactionId, { startsAt: TOMORROW() })).rejects.toBeInstanceOf(ForbiddenException)
      await expect(
        exchanges.reschedule(buyer, transactionId, { startsAt: new Date(Date.now() - 1000).toISOString() })
      ).rejects.toBeInstanceOf(BadRequestException)
    })
  })

  describe('disputes', () => {
    it('shows staff what was reported, and nobody else', async () => {
      const { transactionId } = await disputedExchange()
      const row = (await exchanges.listDisputes(staff)).find(item => item.id === transactionId)!
      expect(row).toMatchObject({
        title: 'Oak dining chair',
        amountCents: 4000,
        source: 'listing',
        reportedById: buyer,
        statusBefore: 'IN_PROGRESS',
        reason: 'The chair is broken'
      })
      await expect(exchanges.listDisputes(seller)).rejects.toBeInstanceOf(ForbiddenException)
      const seen = (await exchanges.list(seller)).find(item => item.id === transactionId)
      expect(JSON.stringify(seen)).not.toContain('The chair is broken')
    })

    it('closes the exchange, its report, and tells both people why', async () => {
      const { listing, transactionId } = await disputedExchange()
      const report = await prisma.report.findFirstOrThrow({
        where: { reporterId: buyer, targetId: seller, details: { startsWith: `Disputed exchange ${transactionId}` } }
      })
      // Several disputes in this file share the two people; this one stands alone.
      await prisma.report.update({
        where: { id: report.id },
        data: { details: `Disputed exchange ${transactionId}: The chair is broken` }
      })
      await exchanges.transition(staff, transactionId, { status: TransactionStatus.CANCELLED, note: 'The chair goes back' })
      expect(await statusOf(listing.id)).toBe('ARCHIVED')
      expect((await prisma.report.findUniqueOrThrow({ where: { id: report.id } })).status).toBe('RESOLVED')
      for (const person of [buyer, seller]) {
        const row = (await exchanges.list(person)).find(item => item.id === transactionId)!
        expect(row.milestones.at(-1)).toMatchObject({ toStatus: 'CANCELLED', note: 'The chair goes back' })
      }
      expect((await exchanges.listDisputes(staff)).some(item => item.id === transactionId)).toBe(false)
    })

    it('does not let staff decide an exchange they are part of', async () => {
      const { transactionId } = await disputedExchange()
      await prisma.staffRoleAssignment.create({ data: { userId: seller, role: 'MODERATOR' } })
      try {
        await expect(exchanges.transition(seller, transactionId, { status: 'COMPLETED' })).rejects.toBeInstanceOf(ForbiddenException)
      } finally {
        await prisma.staffRoleAssignment.deleteMany({ where: { userId: seller } })
      }
    })
  })
})
