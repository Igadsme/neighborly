import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { TransactionStatus } from '@prisma/client'
import { OutboxWriter } from '../events/outbox-writer'
import { TransactionsService } from './transactions.service'
import { PrismaService } from '../prisma/prisma.service'
import { createOfferFixture, createTestPrisma, INTEGRATION_IDS } from '../common/testing/integration-fixtures'

describe('Transaction state transitions against real PostgreSQL', () => {
  let prisma: PrismaService
  let service: TransactionsService

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    service = new TransactionsService(prisma, new OutboxWriter(prisma))
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function createTransaction(status: TransactionStatus, id: string) {
    // Offer ids use the a6… range so they never collide with the
    // 60… range used by the offer-acceptance integration specs.
    const offer = await createOfferFixture(prisma, `a6000000-0000-4000-8000-${id.slice(24)}`)
    return prisma.transaction.create({
      data: {
        id,
        offerId: offer.id,
        status,
        participants: {
          create: [
            { userId: INTEGRATION_IDS.requester, role: 'REQUESTER' },
            { userId: INTEGRATION_IDS.offerer, role: 'OFFERER' }
          ]
        }
      },
      include: { participants: true }
    })
  }

  it('walks every legal transition along the happy path', async () => {
    const id = '80000000-0000-4000-8000-000000000001'
    await createTransaction(TransactionStatus.ACCEPTED, id)

    for (const next of [TransactionStatus.SCHEDULED, TransactionStatus.IN_PROGRESS]) {
      const updated = await service.transition(INTEGRATION_IDS.requester, id, { status: next })
      expect(updated.status).toBe(next)
    }
    const pending = await service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.COMPLETED })
    expect(pending.status).toBe(TransactionStatus.IN_PROGRESS)
    expect(pending).toMatchObject({ awaitingConfirmation: true, completionConfirmedBy: [INTEGRATION_IDS.requester] })
    const completed = await service.transition(INTEGRATION_IDS.offerer, id, { status: TransactionStatus.COMPLETED })
    expect(completed.status).toBe(TransactionStatus.COMPLETED)

    const milestones = await prisma.transactionMilestone.findMany({
      where: { transactionId: id },
      orderBy: { createdAt: 'asc' }
    })
    expect(milestones.map(row => row.toStatus)).toEqual([
      TransactionStatus.SCHEDULED,
      TransactionStatus.IN_PROGRESS,
      TransactionStatus.COMPLETED
    ])
  })

  it('rejects illegal transitions and leaves state unchanged', async () => {
    const id = '80000000-0000-4000-8000-000000000002'
    await createTransaction(TransactionStatus.ACCEPTED, id)

    await expect(
      service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.COMPLETED })
    ).rejects.toThrow('Invalid transaction transition: ACCEPTED -> COMPLETED')

    const reloaded = await prisma.transaction.findUniqueOrThrow({ where: { id } })
    expect(reloaded.status).toBe(TransactionStatus.ACCEPTED)
  })

  it('commits exactly one of two concurrent conflicting transitions', async () => {
    const id = '80000000-0000-4000-8000-000000000003'
    await createTransaction(TransactionStatus.ACCEPTED, id)

    const outcomes = await Promise.allSettled([
      service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.SCHEDULED }),
      service.transition(INTEGRATION_IDS.offerer, id, { status: TransactionStatus.CANCELLED })
    ])

    const fulfilled = outcomes.filter(outcome => outcome.status === 'fulfilled')
    const rejected = outcomes.filter(outcome => outcome.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException)

    const reloaded = await prisma.transaction.findUniqueOrThrow({ where: { id } })
    expect([TransactionStatus.SCHEDULED, TransactionStatus.CANCELLED]).toContain(reloaded.status)
    const milestones = await prisma.transactionMilestone.findMany({ where: { transactionId: id } })
    expect(milestones).toHaveLength(1)
  })

  it('rejects a stale transition after a newer state committed', async () => {
    const id = '80000000-0000-4000-8000-000000000004'
    await createTransaction(TransactionStatus.ACCEPTED, id)

    // A newer request moves the state forward first.
    const committed = await service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.SCHEDULED })
    expect(committed.status).toBe(TransactionStatus.SCHEDULED)

    // A client that read ACCEPTED before that commit must not be
    // able to overwrite SCHEDULED: the conditional update matches
    // zero rows and the newer state survives.
    const stale = await prisma.transaction.updateMany({
      where: { id, status: TransactionStatus.ACCEPTED },
      data: { status: TransactionStatus.IN_PROGRESS }
    })
    expect(stale.count).toBe(0)

    const reloaded = await prisma.transaction.findUniqueOrThrow({ where: { id } })
    expect(reloaded.status).toBe(TransactionStatus.SCHEDULED)
  })

  it('treats a duplicate completion request as idempotent', async () => {
    const id = '80000000-0000-4000-8000-000000000005'
    await createTransaction(TransactionStatus.COMPLETED, id)

    const again = await service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.COMPLETED })
    expect(again.status).toBe(TransactionStatus.COMPLETED)

    const milestones = await prisma.transactionMilestone.findMany({ where: { transactionId: id } })
    expect(milestones).toHaveLength(0)
  })

  it('opens the request again when the exchange it closed is cancelled', async () => {
    const id = '80000000-0000-4000-8000-0000000000c1'
    const { offerId } = await createTransaction(TransactionStatus.SCHEDULED, id)
    const requestId = INTEGRATION_IDS.request
    await prisma.requestOffer.update({ where: { id: offerId! }, data: { status: 'ACCEPTED' } })
    await prisma.needRequest.update({ where: { id: requestId }, data: { status: 'FULFILLED', fulfilledAt: new Date() } })

    await service.transition(INTEGRATION_IDS.offerer, id, { status: TransactionStatus.CANCELLED })

    const request = await prisma.needRequest.findUniqueOrThrow({ where: { id: requestId } })
    expect(request).toMatchObject({ status: 'PUBLISHED', fulfilledAt: null })
    // The cancelled offer no longer counts as accepted, so another one can be.
    expect((await prisma.requestOffer.findUniqueOrThrow({ where: { id: offerId! } })).status).toBe('WITHDRAWN')
    const history = await prisma.requestStatusEvent.findFirstOrThrow({ where: { requestId }, orderBy: { createdAt: 'desc' } })
    expect(history).toMatchObject({ fromStatus: 'FULFILLED', toStatus: 'PUBLISHED', note: 'The exchange was cancelled' })
    expect(
      await prisma.domainEventOutbox.count({
        where: { type: 'request.reopened', payload: { path: ['requestId'], equals: requestId } }
      })
    ).toBe(1)
  })

  it('leaves the request closed when its date has passed', async () => {
    const id = '80000000-0000-4000-8000-0000000000c2'
    await createTransaction(TransactionStatus.ACCEPTED, id)
    const where = { id: INTEGRATION_IDS.request }
    await prisma.needRequest.update({ where, data: { status: 'FULFILLED', deadline: new Date('2020-01-01') } })
    await service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.CANCELLED })
    expect((await prisma.needRequest.findUniqueOrThrow({ where })).status).toBe('FULFILLED')
    await prisma.needRequest.update({ where, data: { deadline: null } })
  })

  it('rejects transitions by non-participants', async () => {
    const id = '80000000-0000-4000-8000-000000000006'
    await createTransaction(TransactionStatus.ACCEPTED, id)

    await expect(
      service.transition(INTEGRATION_IDS.outsider, id, { status: TransactionStatus.SCHEDULED })
    ).rejects.toBeInstanceOf(ForbiddenException)

    const reloaded = await prisma.transaction.findUniqueOrThrow({ where: { id } })
    expect(reloaded.status).toBe(TransactionStatus.ACCEPTED)
  })

  it('reports 404 for unknown transactions', async () => {
    await expect(
      service.transition(INTEGRATION_IDS.requester, '90000000-0000-4000-8000-000000000001', { status: TransactionStatus.SCHEDULED })
    ).rejects.toThrow('Transaction not found')
  })
  it('completes when both people confirm at the same moment', async () => {
    // Repeated because the defect was a race: each side read the other as
    // unconfirmed, and the exchange stayed IN_PROGRESS for good.
    for (let round = 0; round < 10; round += 1) {
      const id = `80000000-0000-4000-8000-0000000001${String(round).padStart(2, '0')}`
      await createTransaction(TransactionStatus.IN_PROGRESS, id)
      await Promise.all([
        service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.COMPLETED }),
        service.transition(INTEGRATION_IDS.offerer, id, { status: TransactionStatus.COMPLETED })
      ])
      const reloaded = await prisma.transaction.findUniqueOrThrow({ where: { id }, include: { milestones: true } })
      expect(reloaded.status).toBe(TransactionStatus.COMPLETED)
      expect(reloaded.milestones).toHaveLength(1)
    }
  })

  it('accepts a repeated confirmation from the same person', async () => {
    const id = '80000000-0000-4000-8000-000000000007'
    await createTransaction(TransactionStatus.IN_PROGRESS, id)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const pending = await service.transition(INTEGRATION_IDS.requester, id, { status: TransactionStatus.COMPLETED })
      expect(pending).toMatchObject({ status: 'IN_PROGRESS', awaitingConfirmation: true })
    }
    const events = await prisma.domainEventOutbox.findMany({
      where: { type: 'transaction.status_changed', payload: { path: ['transactionId'], equals: id } }
    })
    expect(events).toHaveLength(1)
    expect(events[0].payload).toMatchObject({ awaitingConfirmation: true })
  })

  it('stores the meetup and shows it to both people, but keeps the place out of the event', async () => {
    const id = '80000000-0000-4000-8000-000000000008'
    await createTransaction(TransactionStatus.ACCEPTED, id)
    const startsAt = new Date(Date.now() + 86_400_000).toISOString()

    await service.transition(INTEGRATION_IDS.requester, id, {
      status: TransactionStatus.SCHEDULED,
      startsAt,
      locationNote: 'Library front steps'
    })

    for (const userId of [INTEGRATION_IDS.requester, INTEGRATION_IDS.offerer]) {
      const row = (await service.list(userId)).find(entry => entry.id === id)!
      expect(row.appointments).toHaveLength(1)
      expect(row.appointments[0].startsAt.toISOString()).toBe(startsAt)
      expect(row.appointments[0].locationNote).toBe('Library front steps')
      expect(row.offer?.request.title).toBeTruthy()
      expect(row.reviewedByMe).toBe(false)
      expect(JSON.stringify(row)).not.toContain('passwordHash')
      expect(JSON.stringify(row)).not.toContain('@')
    }
    expect((await service.list(INTEGRATION_IDS.outsider)).some(entry => entry.id === id)).toBe(false)

    const event = await prisma.domainEventOutbox.findFirstOrThrow({
      where: { type: 'transaction.status_changed', payload: { path: ['transactionId'], equals: id } }
    })
    expect(JSON.stringify(event.payload)).not.toContain('Library')
  })

  it('refuses meetup details that do not fit the change', async () => {
    const id = '80000000-0000-4000-8000-000000000009'
    await createTransaction(TransactionStatus.ACCEPTED, id)
    const past = new Date(Date.now() - 60_000).toISOString()
    const future = new Date(Date.now() + 60_000).toISOString()

    await expect(
      service.transition(INTEGRATION_IDS.requester, id, { status: 'SCHEDULED', startsAt: past })
    ).rejects.toThrow('in the future')
    await expect(
      service.transition(INTEGRATION_IDS.requester, id, { status: 'SCHEDULED', locationNote: 'Park' })
    ).rejects.toThrow('Choose a meetup time')
    await expect(
      service.transition(INTEGRATION_IDS.requester, id, { status: 'CANCELLED', startsAt: future })
    ).rejects.toThrow('only be set when scheduling')
    await expect(
      service.transition(INTEGRATION_IDS.requester, id, { status: 'CANCELLED', note: 'Changed my mind' })
    ).rejects.toThrow('only be sent when reporting')

    expect((await prisma.transaction.findUniqueOrThrow({ where: { id } })).status).toBe('ACCEPTED')
    expect(await prisma.appointment.count({ where: { transactionId: id } })).toBe(0)
  })

  it('puts each dispute in the staff report queue without losing an earlier one', async () => {
    const first = '80000000-0000-4000-8000-000000000010'
    const second = '80000000-0000-4000-8000-000000000011'
    await createTransaction(TransactionStatus.IN_PROGRESS, first)
    await createTransaction(TransactionStatus.SCHEDULED, second)
    const target = { reporterId: INTEGRATION_IDS.requester, targetType: 'USER' as const, targetId: INTEGRATION_IDS.offerer }

    await service.transition(INTEGRATION_IDS.requester, first, { status: 'DISPUTED', note: 'Item was broken' })
    await prisma.report.updateMany({ where: target, data: { status: 'RESOLVED' } })
    await service.transition(INTEGRATION_IDS.requester, second, { status: 'DISPUTED', note: 'Never showed up' })

    const reports = await prisma.report.findMany({ where: target })
    expect(reports).toHaveLength(1)
    expect(reports[0].status).toBe('OPEN')
    expect(reports[0].details).toContain(first)
    expect(reports[0].details).toContain('Item was broken')
    expect(reports[0].details).toContain(second)
    expect(reports[0].details).toContain('Never showed up')
  })
})
