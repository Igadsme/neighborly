import { randomUUID } from 'node:crypto'
import { NotFoundException } from '@nestjs/common'
import { OutboxWriter } from '../events/outbox-writer'
import { MessagingGateway } from '../messaging/messaging.gateway'
import { NotificationWorker } from '../notifications/notification-worker'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma, drainUntilDelivered } from '../common/testing/integration-fixtures'
import { SafetyService } from './safety.service'

const PASSWORD_HASH = '$argon2id$stub'

/**
 * Milestone 24: staff can judge, act on or dismiss any report from one
 * screen, every kind of post can be reported, and the owner is told when
 * staff take their post down.
 */
describe('Staff report tools', () => {
  let prisma: PrismaService
  let safety: SafetyService
  let worker: NotificationWorker
  let notifications: NotificationsService
  let owner: string
  let reporter: string
  let moderator: string

  async function person(label: string) {
    const id = randomUUID()
    await prisma.user.create({ data: { id, email: `${label}-${id}@example.com`, passwordHash: PASSWORD_HASH } })
    await prisma.profile.create({ data: { userId: id, firstName: label, lastName: 'Neighbor', displayName: `${label} N.` } })
    return id
  }

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    const realtime = {
      publishMessage: async () => undefined,
      publishUnreadCounts: async () => undefined,
      publishNotification: async () => undefined
    } as unknown as MessagingGateway
    safety = new SafetyService(prisma, new OutboxWriter(prisma))
    worker = new NotificationWorker(prisma, realtime)
    notifications = new NotificationsService(prisma)
    owner = await person('Owner')
    reporter = await person('Reporter')
    moderator = await person('Moderator')
    await prisma.staffRoleAssignment.create({ data: { userId: moderator, role: 'MODERATOR' } })
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  const posts = {
    HOUSING: () =>
      prisma.housingListing.create({
        data: {
          ownerId: owner,
          title: 'Sunny one bedroom',
          description: 'Near the park, cash only, wire the deposit first.',
          propertyType: 'Apartment',
          listingType: 'Rent',
          priceCents: 150000,
          beds: 1,
          baths: 1
        }
      }),
    JOB: () =>
      prisma.jobListing.create({
        data: {
          ownerId: owner,
          title: 'Barista',
          company: 'Corner Cafe',
          description: 'Mornings, pays in gift cards.',
          employmentType: 'Part-time',
          level: 'Entry',
          salary: '$15/hr',
          location: 'Downtown',
          remote: 'On-site'
        }
      }),
    SERVICE: () =>
      prisma.serviceListing.create({
        data: {
          ownerId: owner,
          title: 'Deep cleaning',
          businessName: 'Spark Clean',
          description: 'Whole home, same day.',
          category: 'Cleaning',
          startingPriceCents: 8000,
          location: 'Midtown',
          availability: 'Weekdays'
        }
      }),
    COMMUNITY_EVENT: () =>
      prisma.communityEvent.create({
        data: { organizerId: owner, title: 'Block party', dateLabel: 'Saturday', timeLabel: '2 PM', description: 'Bring a dish.' }
      }),
    LOST_FOUND: () => prisma.lostFoundItem.create({ data: { authorId: owner, kind: 'lost', item: 'Gray cat' } }),
    GIVEAWAY: () => prisma.giveaway.create({ data: { authorId: owner, item: 'Moving boxes' } })
  } as const

  const hiddenRow = {
    HOUSING: (id: string) => prisma.housingListing.findUniqueOrThrow({ where: { id } }),
    JOB: (id: string) => prisma.jobListing.findUniqueOrThrow({ where: { id } }),
    SERVICE: (id: string) => prisma.serviceListing.findUniqueOrThrow({ where: { id } }),
    COMMUNITY_EVENT: (id: string) => prisma.communityEvent.findUniqueOrThrow({ where: { id } }),
    LOST_FOUND: (id: string) => prisma.lostFoundItem.findUniqueOrThrow({ where: { id } }),
    GIVEAWAY: (id: string) => prisma.giveaway.findUniqueOrThrow({ where: { id } })
  } as const

  const titles = {
    HOUSING: 'Sunny one bedroom',
    JOB: 'Barista at Corner Cafe',
    SERVICE: 'Deep cleaning',
    COMMUNITY_EVENT: 'Block party',
    LOST_FOUND: 'Lost: Gray cat',
    GIVEAWAY: 'Free: Moving boxes'
  } as const

  for (const type of Object.keys(posts) as Array<keyof typeof posts>) {
    it(`reports a ${type.toLowerCase()} post, shows it in the queue, hides it and tells the owner`, async () => {
      const post = await posts[type]()
      const report = await safety.createReport(reporter, { targetType: type, targetId: post.id, reason: 'SCAM', details: 'Asked me to pay first.' })

      const queue = await safety.listQueue(moderator, 'OPEN')
      const queued = queue.find(row => row.id === report.id)
      expect(queued?.preview).toEqual(
        expect.objectContaining({ title: titles[type], ownerId: owner, ownerName: 'Owner N.', hidden: false })
      )
      expect(queued?.preview?.kind).toBeTruthy()

      await safety.act(moderator, report.id, { kind: 'HIDE', note: 'Staff only: matches a known scam script' })
      const row = await hiddenRow[type](post.id)
      expect(row.status).toBe('ARCHIVED')
      expect(row.deletedAt).not.toBeNull()

      const inbox = await drainUntilDelivered(
        worker,
        () => notifications.list(owner, { limit: 50 }),
        page => page.items.some(item => item.type === 'content_hidden' && item.title.includes(titles[type]))
      )
      const told = inbox.items.find(item => item.type === 'content_hidden' && item.title.includes(titles[type]))
      expect(told?.title).toContain('was taken down')
      expect(told?.body).toContain('a possible scam')
      // The staff note never reaches the owner.
      expect(told?.body).not.toContain('known scam script')
    })
  }

  it('lets staff dismiss a report and keeps the post up', async () => {
    const post = await posts.GIVEAWAY()
    const report = await safety.createReport(reporter, { targetType: 'GIVEAWAY', targetId: post.id, reason: 'SPAM' })
    await expect(safety.act(moderator, report.id, { kind: 'DISMISS', note: 'Looks fine' })).resolves.toMatchObject({ status: 'DISMISSED' })
    const row = await prisma.giveaway.findUniqueOrThrow({ where: { id: post.id } })
    expect(row.status).toBe('PUBLISHED')
    expect(row.deletedAt).toBeNull()
    const dismissed = await safety.listQueue(moderator, 'DISMISSED')
    expect(dismissed.map(item => item.id)).toContain(report.id)
    const open = await safety.listQueue(moderator, 'OPEN')
    expect(open.map(item => item.id)).not.toContain(report.id)
  })

  it('refuses a report on a post nobody can see any more', async () => {
    const post = await posts.HOUSING()
    await prisma.housingListing.update({ where: { id: post.id }, data: { deletedAt: new Date() } })
    await expect(
      safety.createReport(reporter, { targetType: 'HOUSING', targetId: post.id, reason: 'SPAM' })
    ).rejects.toBeInstanceOf(NotFoundException)
  })

  it('suspends the owner of a reported job post', async () => {
    const other = await person('Other')
    const post = await prisma.jobListing.create({
      data: {
        ownerId: other,
        title: 'Courier',
        company: 'Quick Co',
        description: 'Cash jobs.',
        employmentType: 'Part-time',
        level: 'Entry',
        salary: '$20/hr',
        location: 'Uptown',
        remote: 'On-site'
      }
    })
    const report = await safety.createReport(reporter, { targetType: 'JOB', targetId: post.id, reason: 'SCAM' })
    await safety.act(moderator, report.id, { kind: 'SUSPEND_USER' })
    await expect(prisma.user.findUniqueOrThrow({ where: { id: other } })).resolves.toMatchObject({ status: 'SUSPENDED' })
  })
})
