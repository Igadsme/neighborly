import { randomUUID } from 'node:crypto'
import { ForbiddenException } from '@nestjs/common'
import { JobsService } from './jobs.service'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma } from '../common/testing/integration-fixtures'

const PASSWORD_HASH = '$argon2id$stub'

describe('Jobs against real PostgreSQL', () => {
  let prisma: PrismaService
  let service: JobsService
  let owner: string
  let other: string

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    service = new JobsService(prisma, new OutboxWriter(prisma))
    owner = await makeUser('job-owner')
    other = await makeUser('job-other')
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
    title: 'Full-Stack Engineer',
    company: 'PeachTech Solutions',
    description: 'Build product features with a small Atlanta team.',
    type: 'Full-time' as const,
    level: 'Mid-Senior',
    salary: '$110k',
    location: 'Midtown Atlanta',
    remote: 'Hybrid' as const,
    latitude: 33.78,
    longitude: -84.38
  }

  it('creates a job and returns it from the public read', async () => {
    const created = await service.create(owner, input)
    const loaded = await service.get(created.id)
    expect(loaded.title).toBe(input.title)
    expect(loaded.company).toBe(input.company)
    expect(loaded).not.toHaveProperty('latitude')
    await service.archive(owner, created.id)
  })

  it('rejects an update from someone who does not own the job', async () => {
    const created = await service.create(owner, { ...input, title: 'Owner only role' })
    await expect(service.update(other, created.id, { title: 'Taken over' })).rejects.toBeInstanceOf(ForbiddenException)
    expect((await service.get(created.id)).title).toBe('Owner only role')
    await service.archive(owner, created.id)
  })

  it('shows the employer who applied, and nobody else', async () => {
    const job = await service.create(owner, { ...input, title: 'Barista' })
    await service.apply(other, job.id, { message: 'I live two blocks away.' } as never)
    const mine = (await service.listForEmployer(owner)).find(row => row.id === job.id)!
    expect(mine.applications).toHaveLength(1)
    expect(JSON.stringify(mine)).toContain('I live two blocks away.')
    expect(JSON.stringify(mine)).not.toContain('@example.com')
    const event = await prisma.domainEventOutbox.findFirst({ where: { type: 'job.applied', actorId: other } })
    expect(event?.payload).toMatchObject({ recipientId: owner, jobTitle: 'Barista' })
    expect(JSON.stringify(event?.payload)).not.toContain('two blocks away')
    expect((await service.listForEmployer(other)).some(row => row.id === job.id)).toBe(false)
  })

  it('finds a job by radius from the location it was posted with', async () => {
    const { latitude: _lat, longitude: _lng, ...typed } = input
    const job = await service.create(owner, { ...typed, title: 'Midtown barista' })
    const found = await service.list({ latitude: 33.78, longitude: -84.38, radiusMiles: 1, limit: 48, offset: 0 } as never)
    expect(found.map(item => item.id)).toContain(job.id)
  })

  // Milestone 22: a job past its "apply by" day stops taking applications.
  it('refuses applications after the apply-by day and says so on the job', async () => {
    const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
    const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
    const closed = await service.create(owner, { ...input, title: 'Closed role', deadline: yesterday } as never)
    const open = await service.create(owner, { ...input, title: 'Open role', deadline: nextWeek } as never)
    const rolling = await service.create(owner, { ...input, title: 'Rolling role', deadline: 'Rolling' } as never)

    expect(await service.get(closed.id)).toMatchObject({ applicationsOpen: false, applicationsCloseAt: expect.any(String) })
    expect(await service.get(open.id)).toMatchObject({ applicationsOpen: true })
    expect(await service.get(rolling.id)).toMatchObject({ applicationsOpen: true, applicationsCloseAt: null })

    await expect(service.apply(other, closed.id, {} as never)).rejects.toThrow('Applications for this job closed on')
    expect(await prisma.jobApplication.count({ where: { jobId: closed.id } })).toBe(0)
    await expect(service.apply(other, open.id, {} as never)).resolves.toMatchObject({ id: expect.any(String) })
    await expect(service.apply(other, rolling.id, {} as never)).resolves.toMatchObject({ id: expect.any(String) })
  })
})
