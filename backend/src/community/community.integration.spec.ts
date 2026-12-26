import { randomUUID } from 'node:crypto'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { CommunityService } from './community.service'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma } from '../common/testing/integration-fixtures'

const PASSWORD_HASH = '$argon2id$stub'

describe('Community against real PostgreSQL', () => {
  let prisma: PrismaService
  let service: CommunityService
  let author: string
  let other: string

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    service = new CommunityService(prisma)
    author = await makeUser('post-author')
    other = await makeUser('post-other')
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
})
