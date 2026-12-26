import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { OfferStatus } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { RequestLifecycleService } from './request-lifecycle.service'
import { RequestsService } from './requests.service'
import { OutboxWriter } from '../events/outbox-writer'

const outboxProvider = {
  provide: OutboxWriter,
  useValue: { record: jest.fn().mockResolvedValue(undefined) }
}

type StoredOffer = {
  id: string
  requestId: string
  offererId: string
  amountCents: number | null
  status: OfferStatus
  request: { id: string; requesterId: string }
}

describe('RequestsService accept path', () => {
  const requesterId = 'requester-1'
  const offererId = 'offerer-1'
  const requestId = 'request-1'
  const offerId = 'offer-1'

  function createStore(status: OfferStatus) {
    const state: {
      offers: StoredOffer[]
      conversations: Array<{ id: string; participantIds: string[] }>
      transactions: Array<{ id: string; offerId: string; conversationId: string; status: string; participantIds: string[]; roles: string[] }>
      milestones: Array<{ transactionId: string; toStatus: string; fromStatus?: string }>
      /** Requests the acceptance path now closes as FULFILLED. */
      requests: Array<{ id: string; status: string; fulfilledAt: Date | null }>
      statusEvents: Array<{ requestId: string; toStatus: string }>
      /** Oldest first. */
      counters: Array<{ fromUserId: string; amountCents: number | null }>
    } = {
      offers: [{ id: offerId, requestId, offererId, amountCents: 6000, status, request: { id: requestId, requesterId } }],
      conversations: [],
      transactions: [],
      milestones: [],
      requests: [{ id: requestId, status: 'PUBLISHED', fulfilledAt: null }],
      statusEvents: [],
      counters: []
    }
    let sequence = 0
    const nextId = (prefix: string) => `${prefix}-${++sequence}`
    const client = {
      // Acceptance closes the request it fulfilled, in the same transaction.
      needRequest: {
        updateMany: async ({ where, data }: { where: { id: string; status: string }; data: { status: string; fulfilledAt: Date } }) => {
          const row = state.requests.find(item => item.id === where.id && item.status === where.status)
          if (!row) return { count: 0 }
          row.status = data.status
          row.fulfilledAt = data.fulfilledAt
          return { count: 1 }
        }
      },
      requestStatusEvent: {
        create: async ({ data }: { data: { requestId: string; toStatus: string } }) => {
          state.statusEvents.push({ requestId: data.requestId, toStatus: data.toStatus })
          return data
        }
      },
      requestOffer: {
        findUnique: async ({ where }: { where: { id: string } }) => state.offers.find(offer => offer.id === where.id) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: Partial<Pick<StoredOffer, 'status' | 'amountCents'>> }) => {
          const offer = state.offers.find(row => row.id === where.id)
          if (!offer) return null
          Object.assign(offer, data)
          return offer
        },
        updateMany: async ({
          where,
          data
        }: {
          where: { id: string; status?: { in: OfferStatus[] } }
          data: { status: OfferStatus }
        }) => {
          const offer = state.offers.find(
            row => row.id === where.id && (where.status?.in ?? []).includes(row.status)
          )
          if (!offer) return { count: 0 }
          offer.status = data.status
          return { count: 1 }
        },
        findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
          const offer = state.offers.find(row => row.id === where.id)
          if (!offer) throw new Error('Record not found')
          return offer
        }
      },
      counterOffer: {
        findFirst: async ({ where }: { where: { fromUserId?: string } }) =>
          [...state.counters].reverse().find(row => !where.fromUserId || row.fromUserId === where.fromUserId) ?? null,
        create: async ({ data }: { data: { fromUserId: string; amountCents: number | null } }) => {
          state.counters.push({ fromUserId: data.fromUserId, amountCents: data.amountCents })
          return { id: nextId('counter'), ...data }
        }
      },
      conversation: {
        create: async ({ data }: { data: { participants: { create: Array<{ userId: string }> } } }) => {
          const conversation = { id: nextId('conversation'), participantIds: data.participants.create.map(row => row.userId) }
          state.conversations.push(conversation)
          return conversation
        }
      },
      transaction: {
        create: async ({
          data
        }: {
          data: {
            offerId: string
            conversationId: string
            status: string
            participants: { create: Array<{ userId: string; role: string }> }
          }
        }) => {
          const transaction = {
            id: nextId('transaction'),
            offerId: data.offerId,
            conversationId: data.conversationId,
            status: data.status,
            participantIds: data.participants.create.map(row => row.userId),
            roles: data.participants.create.map(row => row.role)
          }
          state.transactions.push(transaction)
          return transaction
        }
      },
      transactionMilestone: {
        create: async ({ data }: { data: { transactionId: string; toStatus: string; fromStatus?: string } }) => {
          state.milestones.push(data)
          return data
        }
      }
    }
    return {
      requestOffer: client.requestOffer,
      blockedUser: { findFirst: async () => null },
      user: { findUnique: async () => ({ status: 'ACTIVE', deletedAt: null }) },
      // A failed transaction leaves the offer as it was, as the database would.
      $transaction: async (work: (tx: typeof client) => Promise<unknown>) => {
        const before = state.offers.map(row => ({ ...row }))
        try {
          return await work(client)
        } catch (error) {
          state.offers = before
          throw error
        }
      },
      state
    }
  }

  async function serviceFor(prisma: ReturnType<typeof createStore>) {
    const moduleRef = await Test.createTestingModule({
      providers: [RequestsService, outboxProvider, { provide: PrismaService, useValue: prisma }]
    }).compile()
    return moduleRef.get(RequestsService)
  }

  it('creates one conversation, one transaction, and the first milestone when the requester accepts', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    const result = await service.acceptOffer(requesterId, offerId, requestId)

    expect(prisma.state.offers[0].status).toBe(OfferStatus.ACCEPTED)
    expect(prisma.state.conversations).toHaveLength(1)
    expect(prisma.state.transactions).toHaveLength(1)
    expect(prisma.state.milestones).toHaveLength(1)
    expect(prisma.state.conversations[0].participantIds).toEqual([requesterId, offererId])
    expect(prisma.state.transactions[0]).toMatchObject({
      offerId,
      conversationId: prisma.state.conversations[0].id,
      status: 'ACCEPTED',
      participantIds: [requesterId, offererId],
      roles: ['REQUESTER', 'OFFERER']
    })
    expect(prisma.state.milestones[0]).toEqual({
      transactionId: prisma.state.transactions[0].id,
      toStatus: 'ACCEPTED'
    })
    expect(result.conversation.id).toBe(prisma.state.conversations[0].id)
    expect(result.transaction.conversationId).toBe(result.conversation.id)
    expect(result.transaction.offerId).toBe(offerId)
  })

  it('accepts a countered offer', async () => {
    const prisma = createStore(OfferStatus.COUNTERED)
    const service = await serviceFor(prisma)

    await service.acceptOffer(requesterId, offerId)

    expect(prisma.state.offers[0].status).toBe(OfferStatus.ACCEPTED)
    expect(prisma.state.transactions).toHaveLength(1)
  })

  it('lets the offerer accept the counteroffer they received, at its amount', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    await service.counterOffer(requesterId, offerId, { amountCents: 5000, message: 'Would you take $50?' })
    await service.acceptOffer(offererId, offerId, requestId, 5000)

    expect(prisma.state.offers[0]).toMatchObject({ status: OfferStatus.ACCEPTED, amountCents: 5000 })
    expect(prisma.state.transactions).toHaveLength(1)
  })

  it('never lets someone accept their own counteroffer for the other person', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    // The offerer raised the price. Nobody agreed to it, so they cannot accept.
    await service.counterOffer(offererId, offerId, { amountCents: 9000, message: 'I need $90.' })
    await expect(service.acceptOffer(offererId, offerId, requestId)).rejects.toBeInstanceOf(ForbiddenException)

    // The requester countered low, then accepted: they get the offerer's terms.
    await service.counterOffer(requesterId, offerId, { amountCents: 1000, message: 'How about $10?' })
    await service.acceptOffer(requesterId, offerId, requestId)
    expect(prisma.state.offers[0].amountCents).toBe(9000)
  })

  it('refuses an acceptance made against an amount that has since changed', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    await service.counterOffer(offererId, offerId, { amountCents: 9000, message: 'I need $90.' })

    await expect(service.acceptOffer(requesterId, offerId, requestId, 6000)).rejects.toBeInstanceOf(ConflictException)
    expect(prisma.state.transactions).toHaveLength(0)
  })

  it('keeps the amount on the table when a counteroffer leaves it out', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    await service.counterOffer(offererId, offerId, { amountCents: 7000, message: 'I need $70.' })
    await service.counterOffer(offererId, offerId, { message: 'I can also deliver it.' })

    expect(prisma.state.counters.map(row => row.amountCents)).toEqual([7000, 7000])
  })

  it('rejects acceptance of a new offer from anyone other than the requester', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    await expect(service.acceptOffer(offererId, offerId)).rejects.toBeInstanceOf(ForbiddenException)
    expect(prisma.state.conversations).toHaveLength(0)
    expect(prisma.state.transactions).toHaveLength(0)
    expect(prisma.state.offers[0].status).toBe(OfferStatus.PENDING)
  })

  it.each([OfferStatus.ACCEPTED, OfferStatus.REJECTED, OfferStatus.WITHDRAWN, OfferStatus.EXPIRED])(
    'rejects an illegal accept transition from %s',
    async status => {
      const prisma = createStore(status)
      const service = await serviceFor(prisma)

      await expect(service.acceptOffer(requesterId, offerId)).rejects.toBeInstanceOf(BadRequestException)
      await expect(service.acceptOffer(requesterId, offerId)).rejects.toThrow('Offer is no longer acceptable')
      expect(prisma.state.conversations).toHaveLength(0)
      expect(prisma.state.transactions).toHaveLength(0)
      expect(prisma.state.milestones).toHaveLength(0)
      expect(prisma.state.offers[0].status).toBe(status)
    }
  )

  it('rejects an offer without opening a conversation', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    const updated = await service.rejectOffer(requesterId, offerId, requestId)

    expect(updated.status).toBe(OfferStatus.REJECTED)
    expect(prisma.state.conversations).toHaveLength(0)
    expect(prisma.state.transactions).toHaveLength(0)
  })

  it.each([OfferStatus.ACCEPTED, OfferStatus.REJECTED, OfferStatus.WITHDRAWN, OfferStatus.EXPIRED])(
    'rejects an illegal reject transition from %s',
    async status => {
      const prisma = createStore(status)
      const service = await serviceFor(prisma)

      await expect(service.rejectOffer(requesterId, offerId)).rejects.toThrow('Offer is no longer rejectable')
      expect(prisma.state.offers[0].status).toBe(status)
    }
  )

  it('does not accept an offer that belongs to a different request', async () => {
    const prisma = createStore(OfferStatus.PENDING)
    const service = await serviceFor(prisma)

    await expect(service.acceptOffer(requesterId, offerId, 'other-request')).rejects.toBeInstanceOf(NotFoundException)
    expect(prisma.state.transactions).toHaveLength(0)
  })
})

describe('RequestsService public reads', () => {
  const publicRequester = {
    select: {
      id: true,
      profile: {
        select: {
          displayName: true,
          firstName: true,
          neighborhood: true,
          city: true
        }
      }
    }
  }

  it('strips private profile fields from the public request list', async () => {
    const findMany = jest.fn().mockResolvedValue([])
    const moduleRef = await Test.createTestingModule({
      providers: [RequestsService, outboxProvider, { provide: PrismaService, useValue: { needRequest: { findMany } } }]
    }).compile()
    const service = moduleRef.get(RequestsService)

    await service.list()

    const query = findMany.mock.calls[0][0]
    expect(query.select.requester).toEqual(publicRequester)
    expect(query.select.offers.select).toEqual({ id: true, status: true })
    const serialized = JSON.stringify(query)
    expect(serialized).not.toContain('passwordHash')
    expect(serialized).not.toContain('email')
    expect(serialized).not.toContain('latitude')
    expect(serialized).not.toContain('longitude')
    expect(serialized).not.toContain('phoneVerified')
  })

  it('keeps offers out of the public projection so one provider cannot price-shop', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'request-1', offers: [] })
    const moduleRef = await Test.createTestingModule({
      providers: [RequestLifecycleService, outboxProvider, { provide: PrismaService, useValue: { needRequest: { findFirst } } }]
    }).compile()
    const service = moduleRef.get(RequestLifecycleService)

    await service.get('request-1')

    const query = findFirst.mock.calls[0][0]
    // A paused or fulfilled request is still public history; only drafts and
    // cancelled ones are hidden.
    expect(query.where).toEqual({
      id: 'request-1',
      status: { notIn: ['DRAFT', 'CANCELLED'] },
      deletedAt: null,
      requester: { status: 'ACTIVE', deletedAt: null }
    })
    expect(query.select.requester).toEqual(publicRequester)
    // Offers moved to GET /requests/:id/offers, which is authenticated and
    // party-scoped. Embedding them here would expose every competitor's
    // price to any reader.
    expect(query.select.offers).toBeUndefined()
    expect(JSON.stringify(query)).not.toContain('passwordHash')
  })

  it('returns 404 when the request is a draft or missing', async () => {
    const findFirst = jest.fn().mockResolvedValue(null)
    const moduleRef = await Test.createTestingModule({
      providers: [RequestLifecycleService, outboxProvider, { provide: PrismaService, useValue: { needRequest: { findFirst } } }]
    }).compile()
    const service = moduleRef.get(RequestLifecycleService)

    await expect(service.get('missing')).rejects.toBeInstanceOf(NotFoundException)
  })
})
