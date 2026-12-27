import { randomUUID } from 'node:crypto'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { createTestPrisma, drainUntilDelivered } from '../common/testing/integration-fixtures'
import { stubStorage } from '../common/testing/stub-storage'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { HousingService } from '../housing/housing.service'
import { NotificationWorker } from '../notifications/notification-worker'
import { PrismaService } from '../prisma/prisma.service'
import { SafetyService } from '../safety/safety.service'
import { ServicesService } from '../services/services.service'
import { FollowsService } from '../users/follows.service'
import { UsersService } from '../users/users.service'
import { ListingsService } from './listings.service'

/** Following, saving, price alerts and seller filters against real PostgreSQL. */
describe('Saves, follows, and seller signals against real PostgreSQL', () => {
  let prisma: PrismaService
  let listings: ListingsService
  let follows: FollowsService
  let worker: NotificationWorker
  let category: string

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    listings = new ListingsService(prisma, stubStorage().provider.useValue, new OutboxWriter(prisma))
    follows = new FollowsService(prisma)
    worker = new NotificationWorker(prisma, { publishNotification: () => undefined } as never)
    category = (
      await prisma.category.create({ data: { name: 'Saves', slug: `saves-${randomUUID()}` } })
    ).id
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function member(name: string, neighborhood = 'Candler Park', emailVerified = false) {
    const id = randomUUID()
    await prisma.user.create({
      data: {
        id,
        email: `${name.toLowerCase()}-${id}@example.com`,
        passwordHash: '$argon2id$stub',
        ...(emailVerified ? { emailVerifiedAt: new Date() } : {}),
        profile: { create: { firstName: name, lastName: 'Test', neighborhood, city: 'Atlanta', emailVerified } }
      }
    })
    return id
  }

  function list(sellerId: string, overrides: Record<string, unknown> = {}) {
    return listings.create(sellerId, {
      categoryId: category,
      title: 'Walnut bookshelf',
      description: 'Five shelves and very sturdy',
      priceCents: 10_000,
      neighborhood: 'Candler Park',
      ...overrides
    } as never)
  }

  /** A published review needs an exchange behind it. */
  async function review(subjectId: string, rating: number, status: 'PUBLISHED' | 'PENDING' = 'PUBLISHED') {
    const authorId = await member('Reviewer')
    const conversation = await prisma.conversation.create({ data: {} })
    const transaction = await prisma.transaction.create({
      data: {
        conversationId: conversation.id,
        status: 'COMPLETED',
        participants: { create: [{ userId: subjectId, role: 'OFFERER' }, { userId: authorId, role: 'REQUESTER' }] }
      }
    })
    await prisma.review.create({
      data: { transactionId: transaction.id, authorId, subjectId, rating, body: 'Test review', authorRole: 'REQUESTER', status }
    })
  }

  const eventsFor = (type: string, listingId: string) =>
    prisma.domainEventOutbox.count({ where: { type, payload: { path: ['listingId'], equals: listingId } } })

  it('tells people who saved a listing when its price drops below every earlier price', async () => {
    const seller = await member('Seller')
    const saver = await member('Saver')
    const muted = await member('Muted')
    await prisma.notificationPreference.create({ data: { userId: muted, priceDrops: false } })
    const item = await list(seller)
    await listings.toggleFavorite(saver, item.id)
    await listings.toggleFavorite(muted, item.id)

    await listings.update(seller, item.id, { priceCents: 7_500 })
    const alerts = () => prisma.notification.findMany({ where: { type: 'price_drop', userId: { in: [saver, muted, seller] } } })
    const sent = await drainUntilDelivered(worker, alerts, rows => rows.length > 0)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      userId: saver,
      title: 'Price drop on "Walnut bookshelf"',
      body: 'Now $75, down from $100.',
      link: `/listings/${item.id}`
    })

    const [saved] = await listings.listFavorites(saver)
    expect(saved.priceWhenSavedCents).toBe(10_000)
    expect(saved.listing.priceCents).toBe(7_500)
    expect(JSON.stringify(saved)).not.toContain('priceHistory')

    // Up and back down to the same price is not a new drop.
    await listings.update(seller, item.id, { priceCents: 9_000 })
    await listings.update(seller, item.id, { priceCents: 7_500 })
    expect(await eventsFor(DOMAIN_EVENTS.listingPriceDropped, item.id)).toBe(1)
    await listings.update(seller, item.id, { priceCents: 7_000 })
    expect(await eventsFor(DOMAIN_EVENTS.listingPriceDropped, item.id)).toBe(2)
  })

  it('tells followers about a new listing once, and never about a draft', async () => {
    const seller = await member('Priya')
    const follower = await member('Follower')
    await follows.follow(follower, seller)
    await follows.follow(follower, seller)

    const draft = await listings.saveDraft(seller, {
      categoryId: category,
      title: 'Reading lamp',
      description: 'Warm light, works well'
    })
    expect(await eventsFor(DOMAIN_EVENTS.listingPublished, draft.id)).toBe(0)
    await listings.publish(seller, draft.id)
    await listings.pause(seller, draft.id)
    await listings.publish(seller, draft.id)
    expect(await eventsFor(DOMAIN_EVENTS.listingPublished, draft.id)).toBe(1)

    const news = () => prisma.notification.findMany({ where: { userId: follower, type: 'new_listing' } })
    const sent = await drainUntilDelivered(worker, news, rows => rows.length > 0)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ title: 'Priya listed "Reading lamp"', link: `/listings/${draft.id}` })
  })

  it('refuses to follow yourself, a missing member, or anyone in a block, and a block ends following', async () => {
    const one = await member('One')
    const two = await member('Two')
    await expect(follows.follow(one, one)).rejects.toBeInstanceOf(BadRequestException)
    await expect(follows.follow(one, randomUUID())).rejects.toBeInstanceOf(NotFoundException)

    await follows.follow(one, two)
    await follows.follow(two, one)
    expect((await follows.listFollowing(one)).map(row => row.person.id)).toEqual([two])

    await new SafetyService(prisma, new OutboxWriter(prisma)).block(two, one)
    expect(await prisma.neighborFollow.count({ where: { followerId: { in: [one, two] } } })).toBe(0)
    await expect(follows.follow(one, two)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('suggests active neighbors nearby first and hides a private neighborhood', async () => {
    const me = await member('Me', 'Grant Park')
    const near = await member('Near', 'Grant Park')
    const hidden = await member('Hidden', 'Grant Park')
    const quiet = await member('Quiet', 'Grant Park')
    await prisma.passportPrivacySettings.create({ data: { userId: hidden, showNeighborhood: false } })
    await list(near)
    await list(hidden)

    const suggested = await follows.suggestions(me)
    expect(suggested[0].id).toBe(near)
    expect(suggested.map(person => person.id)).not.toContain(me)
    expect(suggested.map(person => person.id)).not.toContain(quiet)
    expect(suggested.find(person => person.id === hidden)?.profile?.neighborhood ?? null).toBeNull()

    await follows.follow(me, near)
    expect((await follows.suggestions(me)).map(person => person.id)).not.toContain(near)
    await follows.unfollow(me, near)
    expect((await follows.suggestions(me))[0].id).toBe(near)
  })

  it('shows and filters on the seller’s published rating and confirmed email, with and without a radius', async () => {
    const rated = await member('Rated', 'Buckhead', true)
    const plain = await member('Plain', 'Buckhead')
    await review(rated, 5)
    await review(rated, 4)
    // Not published yet, so it counts nowhere.
    await review(rated, 1, 'PENDING')
    const good = await list(rated, { neighborhood: 'Buckhead', title: 'Rated seller lamp' })
    const other = await list(plain, { neighborhood: 'Buckhead', title: 'Plain seller lamp' })

    const area = { latitude: 33.84, longitude: -84.38, radiusMiles: 1 }
    for (const place of [{ neighborhood: 'Buckhead' }, area]) {
      const all = await listings.list(place)
      expect(all.items.map(row => row.id)).toEqual(expect.arrayContaining([good.id, other.id]))
      for (const filter of [{ minSellerRating: 4.5 }, { emailVerifiedSeller: true }]) {
        const page = await listings.list({ ...place, ...filter })
        expect(page.items.map(row => row.id)).toEqual([good.id])
        expect(page.total).toBe(1)
        expect(page.items[0].seller).toMatchObject({ rating: 4.5, reviewCount: 2, emailVerified: true })
      }
      expect((await listings.list({ ...place, minSellerRating: 5 })).items).toEqual([])
    }
    expect(await new UsersService(prisma).publicProfile(rated)).toMatchObject({ ratingAverage: 4.5, reviewCount: 2 })

    // Choices made on the passport hold on listing cards too.
    await prisma.passportPrivacySettings.create({ data: { userId: rated, showRatings: false, showTrustSignals: false } })
    const hidden = await listings.get(good.id)
    expect(hidden.seller).toMatchObject({ rating: null, reviewCount: 0, emailVerified: false })
    expect((await listings.list({ ...area, emailVerifiedSeller: true })).items).toEqual([])
    expect((await listings.list({ neighborhood: 'Buckhead', emailVerifiedSeller: true })).items).toEqual([])
    expect((await listings.list({ neighborhood: 'Buckhead', minSellerRating: 1 })).items).toEqual([])
  })

  it('returns fetchable image links and a save count wherever a listing is shown', async () => {
    const seller = await member('Photo')
    const saver = await member('Keeper')
    const item = await list(seller)
    await prisma.listingImage.create({
      data: { listingId: item.id, objectKey: `listings/${item.id}/photo.webp`, sortOrder: 0 }
    })
    await listings.toggleFavorite(saver, item.id)
    const url = `/api/v1/media/listings/${item.id}/photo.webp`
    expect(await listings.get(item.id)).toMatchObject({ savedCount: 1, images: [{ url }] })
    expect((await listings.listFavorites(saver))[0].listing).toMatchObject({ savedCount: 1, images: [{ url }] })
    expect((await listings.listMine(seller))[0]).toMatchObject({ savedCount: 1, images: [{ url }] })
  })

  it('saves homes and services and gives a distance without coordinates', async () => {
    const owner = await member('Owner')
    const reader = await member('Reader')
    const housing = new HousingService(prisma)
    const services = new ServicesService(prisma, new OutboxWriter(prisma))
    const home = await housing.create(owner, {
      title: 'Sunny flat',
      description: 'Bright two-bedroom near the park.',
      type: 'Apartment',
      listingType: 'rent',
      priceCents: 180_000,
      beds: 2,
      baths: 1,
      neighborhood: 'Decatur'
    } as never)
    const service = await services.create(owner, {
      title: 'House cleaning',
      businessName: 'Spark',
      description: 'Weekly cleaning for apartments and houses.',
      category: 'Cleaning',
      startingPriceCents: 8_000,
      location: 'Decatur',
      availability: 'Weekdays'
    } as never)

    expect(await housing.toggleSave(reader, home.id)).toEqual({ saved: true })
    expect(await services.toggleSave(reader, service.id)).toEqual({ saved: true })
    expect((await housing.listSaved(reader)).map(row => row.housing.id)).toEqual([home.id])
    expect((await services.listSaved(reader)).map(row => row.service.id)).toEqual([service.id])
    expect(await housing.listSaved(owner)).toEqual([])

    const near = (await housing.list({ latitude: 33.77, longitude: -84.3, sort: 'newest', limit: 50, offset: 0 })).find(
      row => row.id === home.id
    )
    expect(near?.distanceMiles).toBe(0)
    expect(near).not.toHaveProperty('latitude')

    await housing.archive(owner, home.id)
    expect(await housing.listSaved(reader)).toEqual([])
    expect(await services.toggleSave(reader, service.id)).toEqual({ saved: false })
    expect(await services.listSaved(reader)).toEqual([])
  })
})
