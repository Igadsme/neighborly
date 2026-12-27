import { randomUUID } from 'node:crypto'
import { BadRequestException } from '@nestjs/common'
import { OutboxWriter } from '../events/outbox-writer'
import { HousingService } from '../housing/housing.service'
import { JobsService } from '../jobs/jobs.service'
import { ListingsService } from '../listings/listings.service'
import { ServicesService } from '../services/services.service'
import { CategoriesService } from '../categories/categories.service'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma } from '../common/testing/integration-fixtures'
import { stubStorage } from '../common/testing/stub-storage'
import { SearchService } from './search.service'

const PASSWORD_HASH = '$argon2id$stub'

/**
 * Milestone 23: any post can be found by a reasonable search. Each test uses a
 * made-up word so rows other suites leave in the shared database never match.
 */
describe('Forgiving search across every kind of post', () => {
  let prisma: PrismaService
  let search: SearchService
  let listings: ListingsService
  let housing: HousingService
  let jobs: JobsService
  let services: ServicesService
  let owner: string
  let category: string
  const word = `zorbly${randomUUID().slice(0, 6).replace(/[^a-z]/g, 'q')}`

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    const outbox = new OutboxWriter(prisma)
    search = new SearchService(prisma)
    listings = new ListingsService(prisma, stubStorage().provider.useValue, outbox)
    housing = new HousingService(prisma)
    jobs = new JobsService(prisma, outbox)
    services = new ServicesService(prisma, outbox)
    owner = randomUUID()
    await prisma.user.create({ data: { id: owner, email: `search-${owner}@example.com`, passwordHash: PASSWORD_HASH } })
    await prisma.profile.create({ data: { userId: owner, firstName: 'Search', lastName: 'Owner' } })
    category = (
      await prisma.category.upsert({
        where: { slug: 'm23-furniture' },
        update: {},
        create: { name: 'M23 Furniture', slug: 'm23-furniture' }
      })
    ).id
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function listing(title: string, description = 'Good condition, pick up any evening.') {
    return prisma.listing.create({
      data: { sellerId: owner, categoryId: category, title, description, priceCents: 4000, status: 'PUBLISHED' }
    })
  }

  const ids = (rows: Array<{ id: string }>) => rows.map(row => row.id)

  describe('item search', () => {
    it('finds the same item whatever the word order, plural or a one-letter typo', async () => {
      const bookcase = await listing(`Solid oak bookcase ${word}`)
      for (const query of [`oak bookcase ${word}`, `bookcase oak ${word}`, `bookcases ${word}`, `bookcse ${word}`, `${word} OAK`]) {
        const page = await listings.list({ query, sellerId: owner, limit: 24, offset: 0 } as never)
        expect({ query, found: ids(page.items) }).toEqual({ query, found: expect.arrayContaining([bookcase.id]) })
      }
    })

    it('still needs every word, so an unrelated word finds nothing', async () => {
      await listing(`Walnut side table ${word}`)
      const page = await listings.list({ query: `walnut piano ${word}`, sellerId: owner, limit: 24, offset: 0 } as never)
      expect(page.items).toHaveLength(0)
    })

    it('ranks the exact title above a looser match', async () => {
      const loose = await listing(`Bench ${word}`, 'Matches a cabinet too, in the description only.')
      const exact = await listing(`Cabinet ${word}`)
      const page = await listings.list({ query: `cabinet ${word}`, sellerId: owner, sort: 'relevance', limit: 24, offset: 0 } as never)
      expect(ids(page.items).indexOf(exact.id)).toBeLessThan(ids(page.items).indexOf(loose.id))
    })

    it('pages a text search and reports the real total', async () => {
      for (let index = 0; index < 5; index += 1) await listing(`Lamp number ${index} ${word}pager`)
      const first = await listings.list({ query: `lamps ${word}pager`, sellerId: owner, limit: 2, offset: 0 } as never)
      const third = await listings.list({ query: `lamps ${word}pager`, sellerId: owner, limit: 2, offset: 4 } as never)
      expect(first.total).toBe(5)
      expect(first.items).toHaveLength(2)
      expect(third.items).toHaveLength(1)
    })

    it('ignores punctuation, so a search never carries a LIKE wildcard', async () => {
      const table = await listing(`Pine side-table ${word}`)
      const page = await listings.list({ query: `"pine", side_table! ${word}%`, sellerId: owner, limit: 24, offset: 0 } as never)
      expect(ids(page.items)).toEqual([table.id])
    })
  })

  describe('site-wide search', () => {
    it('finds a job, a home and a service, not only items for sale', async () => {
      const job = await jobs.create(owner, {
        title: `Barista ${word}`,
        company: 'Corner Coffee',
        description: 'Morning shifts making espresso.',
        type: 'Part-time',
        level: 'Entry',
        salary: '$16/hr',
        location: 'Midtown',
        remote: 'On-site'
      } as never)
      const home = await housing.create(owner, {
        title: `Garden flat ${word}`,
        description: 'Quiet one bedroom with a yard.',
        type: 'Apartment',
        listingType: 'rent',
        priceCents: 150000,
        beds: 1,
        baths: 1,
        neighborhood: 'Inman Park',
        city: 'Atlanta'
      } as never)
      const service = await services.create(owner, {
        title: `Dog walking ${word}`,
        businessName: 'Happy Paws',
        description: 'Daily walks around the park.',
        category: 'Cleaning',
        availability: 'Weekdays',
        startingPriceCents: 2000,
        location: 'Midtown'
      } as never)

      const barista = await search.search({ q: `baristas ${word}`, limit: 20, offset: 0 })
      expect(barista.items.map(hit => [hit.kind, hit.id])).toContainEqual(['job', job.id])

      const typo = await search.search({ q: `barsta ${word}`, limit: 20, offset: 0 })
      expect(typo.items.map(hit => hit.id)).toContain(job.id)

      const everything = await search.search({ q: word, limit: 50, offset: 0 })
      expect(everything.counts).toMatchObject({ job: expect.any(Number), housing: expect.any(Number), service: expect.any(Number) })
      expect(everything.items.map(hit => hit.id)).toEqual(expect.arrayContaining([job.id, home.id, service.id]))
      expect(everything.total).toBe(everything.items.length)
    })

    it('narrows to one kind and lists that kind with no words, as the Explore chips do', async () => {
      const homes = await search.search({ kinds: ['housing'], limit: 50, offset: 0 })
      expect(homes.items.every(hit => hit.kind === 'housing')).toBe(true)
      expect(homes.items.length).toBeGreaterThan(0)
    })

    it('finds community posts, events, giveaways and lost and found', async () => {
      const post = await prisma.communityPost.create({ data: { authorId: owner, type: 'discussion', title: `Block party ${word}`, body: 'Bring a dish.' } })
      const event = await prisma.communityEvent.create({ data: { organizerId: owner, title: `Garden swap ${word}`, dateLabel: 'Sat', timeLabel: '10am' } })
      const giveaway = await prisma.giveaway.create({ data: { authorId: owner, item: `Spare bricks ${word}` } })
      const lost = await prisma.lostFoundItem.create({ data: { authorId: owner, kind: 'lost', item: `Grey cat ${word}` } })
      const found = await search.search({ q: word, kinds: ['post', 'event', 'giveaway', 'lost_found'], limit: 50, offset: 0 })
      expect(found.items.map(hit => hit.id)).toEqual(expect.arrayContaining([post.id, event.id, giveaway.id, lost.id]))
      expect(found.items.find(hit => hit.id === lost.id)?.title).toBe(`Lost: Grey cat ${word}`)
    })

    it('never shows drafts, deleted posts or a suspended member’s posts', async () => {
      const hidden = randomUUID()
      await prisma.user.create({ data: { id: hidden, email: `search-hidden-${hidden}@example.com`, passwordHash: PASSWORD_HASH } })
      const draft = await prisma.listing.create({
        data: { sellerId: owner, categoryId: category, title: `Draft desk ${word}`, description: 'Not yet.', status: 'DRAFT' }
      })
      const gone = await prisma.communityPost.create({
        data: { authorId: owner, type: 'discussion', title: `Removed ${word}`, body: 'Gone.', deletedAt: new Date() }
      })
      const suspended = await prisma.communityPost.create({
        data: { authorId: hidden, type: 'discussion', title: `Suspended ${word}`, body: 'Hidden.' }
      })
      await prisma.user.update({ where: { id: hidden }, data: { status: 'SUSPENDED' } })
      const page = await search.search({ q: word, limit: 50, offset: 0 })
      expect(page.items.map(hit => hit.id)).not.toEqual(expect.arrayContaining([draft.id]))
      expect(page.items.map(hit => hit.id)).not.toContain(gone.id)
      expect(page.items.map(hit => hit.id)).not.toContain(suspended.id)
    })

    it('asks for words when no kind narrows the search', async () => {
      await expect(search.search({ q: '   ', limit: 20, offset: 0 })).rejects.toBeInstanceOf(BadRequestException)
    })
  })

  it('keeps the internal draft category out of the category list', async () => {
    await prisma.category.upsert({
      where: { id: '00000000-0000-4000-8000-000000000000' },
      update: {},
      create: { id: '00000000-0000-4000-8000-000000000000', name: 'Unsorted draft', slug: 'unsorted-draft' }
    })
    const rows = await new CategoriesService(prisma).list()
    expect(rows.map(row => row.slug)).not.toContain('unsorted-draft')
  })
})
