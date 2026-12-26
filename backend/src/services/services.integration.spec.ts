import { randomUUID } from 'node:crypto'
import { ConflictException, ForbiddenException } from '@nestjs/common'
import { ServicesService } from './services.service'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma } from '../common/testing/integration-fixtures'

const PASSWORD_HASH = '$argon2id$stub'

describe('Services against real PostgreSQL', () => {
  let prisma: PrismaService
  let service: ServicesService
  let owner: string
  let other: string

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    service = new ServicesService(prisma, new OutboxWriter(prisma))
    owner = await makeUser('service-owner')
    other = await makeUser('service-other')
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function makeUser(prefix: string) {
    const id = randomUUID()
    await prisma.user.create({ data: { id, email: `${prefix}-${id}@example.com`, passwordHash: PASSWORD_HASH } })
    await prisma.profile.create({ data: { userId: id, firstName: 'Test', lastName: 'User' } })
    return id
  }

  const input = {
    title: 'House Cleaning',
    businessName: "Rosa's Spotless Cleaning",
    description: 'Deep cleans, move-out cleans, and weekly upkeep.',
    category: 'Cleaning' as const,
    startingPriceCents: 8900,
    location: 'Decatur',
    availability: 'Mon-Sat',
    latitude: 33.77,
    longitude: -84.3
  }

  it('creates a service and returns it from the public read', async () => {
    const created = await service.create(owner, input)
    const loaded = await service.get(created.id)
    expect(loaded.title).toBe(input.title)
    expect(loaded.businessName).toBe(input.businessName)
    expect(loaded).not.toHaveProperty('latitude')
    await service.archive(owner, created.id)
  })

  it('rejects an update from someone who does not own the service', async () => {
    const created = await service.create(owner, { ...input, title: 'Owner only cleaning' })
    await expect(service.update(other, created.id, { title: 'Taken over' })).rejects.toBeInstanceOf(ForbiddenException)
    expect((await service.get(created.id)).title).toBe('Owner only cleaning')
    await service.archive(owner, created.id)
  })

  it('ignores the stored rating column and returns null with reviewCount 0 when there are no reviews', async () => {
    const quiet = await makeUser('service-quiet')
    const created = await service.create(quiet, { ...input, title: 'Unreviewed cleaning' })
    await prisma.serviceListing.update({
      where: { id: created.id },
      data: { rating: 4.9, reviewCount: 142 }
    })
    const loaded = await service.get(created.id)
    expect(loaded.rating).toBeNull()
    expect(loaded.reviewCount).toBe(0)
    expect(loaded.rating).not.toBe(0)
    expect(JSON.stringify(loaded)).not.toContain('4.9')
    await service.archive(quiet, created.id)
  })

  it('returns the published review average and skips pending and hidden reviews', async () => {
    const ratedOwner = await makeUser('service-rated')
    const created = await service.create(ratedOwner, { ...input, title: 'Reviewed cleaning' })
    const publishedA = await prisma.transaction.create({ data: { status: 'COMPLETED' } })
    const publishedB = await prisma.transaction.create({ data: { status: 'COMPLETED' } })
    const pending = await prisma.transaction.create({ data: { status: 'COMPLETED' } })
    const hidden = await prisma.transaction.create({ data: { status: 'COMPLETED' } })
    await prisma.review.create({
      data: { transactionId: publishedA.id, authorId: other, subjectId: ratedOwner, rating: 5, body: 'The apartment was spotless.', status: 'PUBLISHED' }
    })
    await prisma.review.create({
      data: { transactionId: publishedB.id, authorId: other, subjectId: ratedOwner, rating: 4, body: 'On time and careful with the floors.', status: 'PUBLISHED' }
    })
    await prisma.review.create({
      data: { transactionId: pending.id, authorId: other, subjectId: ratedOwner, rating: 1, body: 'Still waiting on the other side.', status: 'PENDING' }
    })
    await prisma.review.create({
      data: {
        transactionId: hidden.id,
        authorId: other,
        subjectId: ratedOwner,
        rating: 1,
        body: 'Hidden by a moderator.',
        status: 'PUBLISHED',
        hiddenAt: new Date()
      }
    })

    const loaded = await service.get(created.id)
    expect(loaded.rating).toBe(4.5)
    expect(loaded.reviewCount).toBe(2)
    expect(loaded.rating).not.toBe(0)
    await service.archive(ratedOwner, created.id)
  })

  describe('answering a quote request', () => {
    async function requested() {
      const listing = await service.create(owner, { ...input, title: 'Quoted cleaning' })
      const quote = await service.createQuote(other, listing.id, { notes: 'Two bedrooms', address: '12 Private Lane' } as never)
      return { listing, quote }
    }

    it('sends the price to the customer and the address to the provider', async () => {
      const { listing, quote } = await requested()
      const row = (await service.listForProvider(owner)).find(item => item.id === listing.id)!
      expect(row.quotes).toHaveLength(1)
      expect(JSON.stringify(row)).not.toContain('12 Private Lane')
      const accepted = await service.acceptQuote(owner, quote.id, 12_500)
      expect(accepted).toMatchObject({ status: 'ACCEPTED', priceCents: 12_500, address: '12 Private Lane' })
      const mine = (await service.listMyQuotes(other)).find(item => item.id === quote.id)
      expect(mine).toMatchObject({ status: 'ACCEPTED', priceCents: 12_500 })
      await expect(service.declineQuote(owner, quote.id)).rejects.toBeInstanceOf(ConflictException)
      const events = await prisma.domainEventOutbox.findMany({
        where: { type: { startsWith: 'service_quote.' }, payload: { path: ['quoteId'], equals: quote.id } },
        orderBy: { createdAt: 'asc' }
      })
      expect(events.map(event => event.payload)).toEqual([
        expect.objectContaining({ recipientId: owner }),
        expect.objectContaining({ recipientId: other, status: 'ACCEPTED' })
      ])
      expect(JSON.stringify(events)).not.toContain('12 Private Lane')
    })

    it('lets only the provider decline, and keeps the address private', async () => {
      const { quote } = await requested()
      await expect(service.declineQuote(other, quote.id)).rejects.toBeInstanceOf(ForbiddenException)
      const declined = await service.declineQuote(owner, quote.id)
      expect(declined.status).toBe('DECLINED')
      expect(JSON.stringify(declined)).not.toContain('12 Private Lane')
      await expect(service.acceptQuote(owner, quote.id, 100)).rejects.toBeInstanceOf(ConflictException)
    })

    it('gives one answer when both are sent at once', async () => {
      const { quote } = await requested()
      const results = await Promise.allSettled([service.acceptQuote(owner, quote.id, 100), service.declineQuote(owner, quote.id)])
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    })

    it('shows a provider only their own services', async () => {
      const { listing } = await requested()
      expect((await service.listForProvider(other)).some(item => item.id === listing.id)).toBe(false)
    })
  })

  it('finds a service by radius from the location it was posted with', async () => {
    const { latitude: _lat, longitude: _lng, ...typed } = input
    const near = await service.create(owner, { ...typed, title: 'Nearby cleaning' })
    const remote = await service.create(owner, { ...typed, title: 'Remote cleaning', location: 'Remote' })
    const found = await service.list({ latitude: 33.77, longitude: -84.3, radiusMiles: 2, limit: 48, offset: 0 } as never)
    const ids = found.map(item => item.id)
    expect(ids).toContain(near.id)
    expect(ids).not.toContain(remote.id)
  })
})
