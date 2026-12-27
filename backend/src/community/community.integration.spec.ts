import { randomUUID } from 'node:crypto'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { CommunityService } from './community.service'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma } from '../common/testing/integration-fixtures'
import { OutboxWriter } from '../events/outbox-writer'
import { MessagingGateway } from '../messaging/messaging.gateway'
import { MessagingService } from '../messaging/messaging.service'
import { NotificationWorker } from '../notifications/notification-worker'

const PASSWORD_HASH = '$argon2id$stub'

describe('Community against real PostgreSQL', () => {
  let prisma: PrismaService
  let service: CommunityService
  let author: string
  let other: string
  let worker: NotificationWorker
  let messaging: MessagingService

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    const realtime = {
      publishMessage: async () => undefined,
      publishUnreadCounts: async () => undefined,
      publishNotification: async () => undefined
    } as unknown as MessagingGateway
    messaging = new MessagingService(prisma, realtime)
    worker = new NotificationWorker(prisma, realtime)
    service = new CommunityService(prisma, new OutboxWriter(prisma), messaging)
    author = await makeUser('post-author')
    other = await makeUser('post-other')
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function makeUser(prefix: string) {
    const id = randomUUID()
    await prisma.user.create({
      data: { id, email: `${prefix}-${id}@example.com`, passwordHash: PASSWORD_HASH, emailVerifiedAt: new Date() }
    })
    await prisma.profile.create({ data: { userId: id, firstName: 'Test', lastName: 'User' } })
    return id
  }

  const input = {
    type: 'discussion' as const,
    title: 'BeltLine cleanup Saturday',
    body: 'Meet at the south lot and bring gloves if you have them.',
    neighborhood: 'Inman Park',
    city: 'Atlanta'
  }

  it('creates a post and returns it from the public read', async () => {
    const created = await service.createPost(author, input)
    const loaded = await service.getPost(created.id)
    expect(loaded.title).toBe(input.title)
    expect(loaded.body).toBe(input.body)
  })

  it('rejects an update from someone who did not write the post', async () => {
    const created = await service.createPost(author, { ...input, title: 'Author only thread' })
    await expect(service.updatePost(other, created.id, { title: 'Taken over' })).rejects.toBeInstanceOf(ForbiddenException)
    expect((await service.getPost(created.id)).title).toBe('Author only thread')
  })

  describe('events', () => {
    const event = { title: 'Porch concert', description: 'Bring a chair and a neighbor.', neighborhood: 'Inman Park', dateLabel: 'Sat, Jan 9', timeLabel: '4:00 PM' }
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
    const listed = async () => {
      const rows = await service.listEvents({ limit: 48, offset: 0 })
      return rows.map(row => row.id)
    }

    it('lists the soonest first and drops one that is over', async () => {
      const later = await service.createEvent(author, { ...event, startsAt: inDays(5) } as never)
      const sooner = await service.createEvent(author, { ...event, startsAt: inDays(2) } as never)
      const over = await service.createEvent(author, { ...event, startsAt: inDays(1) } as never)
      await prisma.communityEvent.update({ where: { id: over.id }, data: { startsAt: new Date(inDays(-2)) } })
      const ids = await listed()
      expect(ids.indexOf(sooner.id)).toBeGreaterThanOrEqual(0)
      expect(ids.indexOf(sooner.id)).toBeLessThan(ids.indexOf(later.id))
      expect(ids).not.toContain(over.id)
    })

    it('refuses a start time in the past', async () => {
      await expect(service.createEvent(author, { ...event, startsAt: inDays(-1) } as never)).rejects.toBeInstanceOf(BadRequestException)
    })

    it('remembers who is going', async () => {
      const created = await service.createEvent(author, { ...event, startsAt: inDays(3) } as never)
      await service.toggleRsvp(other, created.id)
      expect(await service.listAttending(other)).toContain(created.id)
      expect(await service.listAttending(author)).not.toContain(created.id)
      await service.toggleRsvp(other, created.id)
      expect(await service.listAttending(other)).not.toContain(created.id)
    })
  })

  // Milestone 22: both people know what happened, and what to do next.
  describe('telling people what happened', () => {
    async function settle() {
      while ((await worker.drain(200)) > 0) {
        // Drain until every event so far has become a notification.
      }
    }
    const inbox = (userId: string, type: string) =>
      prisma.notification.findMany({ where: { userId, type }, orderBy: { createdAt: 'asc' } })
    const emailsTo = async (userId: string) => {
      const { email } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })
      return prisma.emailOutbox.findMany({ where: { toEmail: email }, orderBy: { createdAt: 'asc' } })
    }

    it('a claimed giveaway opens a conversation, tells the giver who and where, and emails them', async () => {
      const giver = await makeUser('giver')
      const taker = await makeUser('taker')
      await prisma.profile.update({ where: { userId: taker }, data: { firstName: 'Bo' } })
      const giveaway = await service.createGiveaway(giver, { item: 'Box of canning jars', neighborhood: 'Inman Park' } as never)

      const result = await service.claimGiveaway(taker, giveaway.id)
      expect(result.conversationId).toEqual(expect.any(String))
      const [opening] = await prisma.message.findMany({ where: { conversationId: result.conversationId! } })
      expect(opening).toMatchObject({ senderId: taker, body: expect.stringContaining('Box of canning jars') })

      await settle()
      const [told] = await inbox(giver, 'giveaway_claimed')
      expect(told).toMatchObject({ title: 'Bo will take "Box of canning jars"', link: `/messages/${result.conversationId}` })
      const [email] = await emailsTo(giver)
      expect(email.subject).toBe('Bo will take "Box of canning jars"')
      expect(email.body).toContain(`/messages/${result.conversationId}`)

      // The giver sees who is taking it and where to reply; the public list does not.
      const [mine] = (await service.listMyGiveaways(giver)).filter(row => row.id === giveaway.id)
      expect(mine).toMatchObject({ claimed: true, claimedBy: { id: taker }, conversationId: result.conversationId })
      const listed = (await service.listGiveaways({ limit: 100, offset: 0 })).find(row => row.id === giveaway.id)
      expect(listed).not.toHaveProperty('claimedBy')
      const [claim] = (await service.listMyClaims(taker)).filter(row => row.id === giveaway.id)
      expect(claim.conversationId).toBe(result.conversationId)

      // Pressing the button again changes nothing and tells nobody twice.
      expect((await service.claimGiveaway(taker, giveaway.id)).conversationId).toBe(result.conversationId)
      await settle()
      expect(await inbox(giver, 'giveaway_claimed')).toHaveLength(1)

      // Taking it down tells the person who was coming for it.
      await service.archiveGiveaway(giver, giveaway.id)
      await settle()
      expect(await inbox(taker, 'giveaway_withdrawn')).toHaveLength(1)
    })

    it('replies and a first reaction reach the post author, and nothing reaches them about their own', async () => {
      const writer = await makeUser('writer')
      const reader = await makeUser('reader')
      const post = await service.createPost(writer, { ...input, title: 'Who has a ladder?' })
      await service.createComment(reader, post.id, { body: 'I do, come by.' })
      await service.createComment(writer, post.id, { body: 'Thank you!' })
      await service.react(reader, post.id, { emoji: '👍' } as never)
      await service.react(reader, post.id, { emoji: '👍' } as never)
      await service.react(reader, post.id, { emoji: '👍' } as never)
      await settle()
      expect(await inbox(writer, 'community_reply')).toHaveLength(1)
      expect(await inbox(writer, 'community_reaction')).toHaveLength(1)
      expect(await inbox(reader, 'community_reply')).toHaveLength(0)
    })

    it('an RSVP tells the organizer, and a move or a cancellation tells everyone going', async () => {
      const organizer = await makeUser('organizer')
      const going = await makeUser('going')
      const startsAt = new Date(Date.now() + 3 * 86_400_000).toISOString()
      const event = await service.createEvent(organizer, {
        title: 'Street tree planting',
        neighborhood: 'Inman Park',
        dateLabel: 'Sat, Jan 9',
        timeLabel: '9:00 AM',
        startsAt
      } as never)
      await service.toggleRsvp(going, event.id)
      await service.toggleRsvp(going, event.id)
      await service.toggleRsvp(going, event.id)
      await settle()
      expect(await inbox(organizer, 'event_rsvp')).toHaveLength(1)

      await service.updateEvent(organizer, event.id, { description: 'Bring gloves.' } as never)
      await settle()
      expect(await inbox(going, 'event_changed')).toHaveLength(0)
      await service.updateEvent(organizer, event.id, { timeLabel: '10:00 AM' } as never)
      await settle()
      const [moved] = await inbox(going, 'event_changed')
      expect(moved.body).toBe('It is now Sat, Jan 9 at 10:00 AM. Check you can still make it.')

      await service.archiveEvent(organizer, event.id)
      await settle()
      const [cancelled] = await inbox(going, 'event_cancelled')
      expect(cancelled.title).toBe('"Street tree planting" was cancelled')
      expect(await inbox(organizer, 'event_cancelled')).toHaveLength(0)
      expect((await emailsTo(going)).map(mail => mail.subject)).toEqual([
        '"Street tree planting" moved',
        '"Street tree planting" was cancelled'
      ])
    })

    it('respects a member who turned email off', async () => {
      const organizer = await makeUser('quiet-organizer')
      const going = await makeUser('quiet-going')
      await prisma.notificationPreference.create({ data: { userId: going, email: false } })
      const event = await service.createEvent(organizer, {
        title: 'Book swap',
        neighborhood: 'Inman Park',
        dateLabel: 'Sun, Jan 10',
        timeLabel: '2:00 PM',
        startsAt: new Date(Date.now() + 4 * 86_400_000).toISOString()
      } as never)
      await service.toggleRsvp(going, event.id)
      await service.archiveEvent(organizer, event.id)
      await settle()
      expect(await inbox(going, 'event_cancelled')).toHaveLength(1)
      expect(await emailsTo(going)).toHaveLength(0)
    })
  })
})
