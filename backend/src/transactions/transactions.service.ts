import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { OfferStatus, Prisma, TransactionStatus } from '@prisma/client'
import { publicUserSelect } from '../common/public-user.select'
import { sanitizeOptional, sanitizeText } from '../common/text'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { settleListing } from '../listings/listing-offers.service'
import { RescheduleDto, TransitionTransactionDto } from './dto'
import { assertTransactionTransition } from './transaction-state'

type Tx = Prisma.TransactionClient

type Exchange = Prisma.TransactionGetPayload<{ include: { participants: true } }>

const listingOfferSummary = {
  id: true,
  amountCents: true,
  listing: { select: { id: true, title: true } }
} satisfies Prisma.ListingOfferSelect

function assertFuture(startsAt: string) {
  if (new Date(startsAt).getTime() <= Date.now()) throw new BadRequestException('Choose a meetup time in the future')
}

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxWriter
  ) {}

  /**
   * The caller's exchanges, with what the exchange screen needs to describe
   * one: who the two people are, the offer behind it, and whether the caller
   * has already reviewed it.
   */
  async list(userId: string) {
    const rows = await this.prisma.transaction.findMany({
      where: { participants: { some: { userId } } },
      include: {
        participants: { include: { user: { select: publicUserSelect } } },
        milestones: { orderBy: { createdAt: 'asc' } },
        appointments: { orderBy: { createdAt: 'asc' } },
        listingOffer: { select: listingOfferSummary },
        reviews: { where: { authorId: userId }, select: { id: true } }
      },
      orderBy: { updatedAt: 'desc' }
    })
    const offerIds = rows.map(row => row.offerId).filter((id): id is string => id !== null)
    const offers = offerIds.length
      ? await this.prisma.requestOffer.findMany({
          where: { id: { in: offerIds } },
          select: {
            id: true,
            amountCents: true,
            message: true,
            status: true,
            offererId: true,
            request: { select: { id: true, title: true } }
          }
        })
      : []
    const offerById = new Map(offers.map(offer => [offer.id, offer]))
    return rows.map(({ reviews, milestones, ...row }) => ({
      ...row,
      // What was reported goes to staff only. Their answer goes to both people.
      milestones: milestones.map(({ note, actorId: _actorId, ...milestone }) =>
        milestone.fromStatus === TransactionStatus.DISPUTED ? { ...milestone, note } : milestone
      ),
      offer: row.offerId ? (offerById.get(row.offerId) ?? null) : null,
      reviewedByMe: reviews.length > 0
    }))
  }

  /** Exchanges staff have to decide, with both sides and what was reported. */
  async listDisputes(staffId: string) {
    await this.assertStaff(staffId)
    const rows = await this.prisma.transaction.findMany({
      where: { status: TransactionStatus.DISPUTED },
      include: {
        participants: { include: { user: { select: publicUserSelect } } },
        milestones: { orderBy: { createdAt: 'asc' } },
        appointments: { orderBy: { createdAt: 'desc' }, take: 1 },
        listingOffer: { select: listingOfferSummary }
      },
      orderBy: { updatedAt: 'asc' }
    })
    const requestOffers = await this.prisma.requestOffer.findMany({
      where: { id: { in: rows.flatMap(row => (row.offerId ? [row.offerId] : [])) } },
      select: { id: true, amountCents: true, request: { select: { title: true } } }
    })
    return rows.map(row => {
      const requestOffer = requestOffers.find(offer => offer.id === row.offerId)
      const opened = row.milestones.filter(milestone => milestone.toStatus === TransactionStatus.DISPUTED).at(-1)
      return {
        id: row.id,
        title: row.listingOffer?.listing.title ?? requestOffer?.request.title ?? 'Exchange',
        amountCents: row.listingOffer?.amountCents ?? requestOffer?.amountCents ?? null,
        source: row.listingOffer ? 'listing' : 'request',
        participants: row.participants.map(({ userId, role, user, completionConfirmedAt }) => ({
          userId,
          role: role.toLowerCase(),
          user,
          completionConfirmedAt
        })),
        appointment: row.appointments[0] ?? null,
        reportedById: opened?.actorId ?? null,
        reportedAt: opened?.createdAt ?? row.updatedAt,
        statusBefore: opened?.fromStatus ?? null,
        reason: opened?.note ?? null
      }
    })
  }

  /** Moves an agreed meetup. Earlier times are kept; the newest one counts. */
  async reschedule(userId: string, id: string, input: RescheduleDto) {
    const transaction = await this.prisma.transaction.findUnique({ where: { id }, include: { participants: true } })
    if (!transaction) throw new NotFoundException('Transaction not found')
    if (!transaction.participants.some(participant => participant.userId === userId)) throw new ForbiddenException()
    assertFuture(input.startsAt)
    return this.prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${id}::uuid FOR UPDATE`
      const current = await tx.transaction.findUniqueOrThrow({ where: { id }, select: { status: true } })
      if (current.status !== TransactionStatus.SCHEDULED) {
        throw new BadRequestException('Only a scheduled meetup can be changed')
      }
      const appointment = await tx.appointment.create({
        data: {
          transactionId: id,
          startsAt: new Date(input.startsAt),
          locationNote: sanitizeOptional(input.locationNote, 300) || null
        }
      })
      await this.outbox.record(
        DOMAIN_EVENTS.transactionStatusChanged,
        {
          transactionId: id,
          conversationId: transaction.conversationId,
          from: TransactionStatus.SCHEDULED,
          to: TransactionStatus.SCHEDULED,
          participantIds: transaction.participants.map(participant => participant.userId),
          rescheduled: true
        },
        { actorId: userId, dedupe: [id, 'RESCHEDULED', appointment.id] },
        tx
      )
      return appointment
    })
  }

  /**
   * Participants may walk the ordinary edges. Leaving `IN_PROGRESS` for
   * `COMPLETED` records this caller's confirmation and changes status only
   * when every participant has confirmed. Leaving `DISPUTED` is staff-only,
   * using the same staff-role gate as borrow dispute review.
   */
  async transition(userId: string, id: string, input: TransitionTransactionDto) {
    const transaction = await this.prisma.transaction.findUnique({ where: { id }, include: { participants: true } })
    if (!transaction) throw new NotFoundException('Transaction not found')

    const isParticipant = transaction.participants.some(participant => participant.userId === userId)
    if (!isParticipant) {
      const staffResolvingDispute =
        transaction.status === TransactionStatus.DISPUTED &&
        input.status !== transaction.status &&
        (await this.isStaff(userId))
      if (!staffResolvingDispute) throw new ForbiddenException()
    }
    this.assertDetailsFit(transaction.status, input)

    // Idempotent: re-requesting the current status returns the
    // current state instead of writing a duplicate milestone.
    if (transaction.status === input.status) return transaction

    assertTransactionTransition(transaction.status, input.status)

    if (transaction.status === TransactionStatus.DISPUTED) {
      await this.assertStaff(userId)
      if (isParticipant) throw new ForbiddenException('Another staff member has to close an exchange you are part of')
      return this.writeStatus(userId, transaction, input)
    }

    if (transaction.status === TransactionStatus.IN_PROGRESS && input.status === TransactionStatus.COMPLETED) {
      return this.confirmCompletion(userId, transaction)
    }

    return this.writeStatus(userId, transaction, input)
  }

  /** Details sent with the wrong status are refused rather than dropped. */
  private assertDetailsFit(from: TransactionStatus, input: TransitionTransactionDto) {
    const scheduling = input.status === TransactionStatus.SCHEDULED
    if (!scheduling && (input.startsAt !== undefined || input.locationNote !== undefined)) {
      throw new BadRequestException('A meetup time or place can only be set when scheduling')
    }
    if (input.locationNote !== undefined && input.startsAt === undefined) {
      throw new BadRequestException('Choose a meetup time as well as a place')
    }
    if (input.startsAt !== undefined) assertFuture(input.startsAt)
    if (input.note !== undefined && input.status !== TransactionStatus.DISPUTED && from !== TransactionStatus.DISPUTED) {
      throw new BadRequestException('A note can only be sent when reporting a problem')
    }
  }

  /**
   * One side of an explicit two-step confirm. The row stays `IN_PROGRESS`
   * until every participant has a confirmation timestamp, so a review cannot
   * be opened from a one-sided write.
   */
  private async confirmCompletion(userId: string, transaction: Exchange) {
    const transactionId = transaction.id
    return this.prisma.$transaction(async (tx: Tx) => {
      // Serialises the two confirmations. Without the lock, two people who
      // confirm at once each read the other as unconfirmed, and the exchange
      // stays IN_PROGRESS with nobody left to confirm it.
      await tx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId}::uuid FOR UPDATE`
      const locked = await tx.transaction.findUniqueOrThrow({
        where: { id: transactionId },
        include: { participants: true }
      })
      if (locked.status === TransactionStatus.COMPLETED) return locked
      if (locked.status !== TransactionStatus.IN_PROGRESS) {
        throw new BadRequestException(
          `Transaction state changed: expected ${TransactionStatus.IN_PROGRESS}, found ${locked.status}`
        )
      }

      const alreadyConfirmed = locked.participants.some(
        participant => participant.userId === userId && participant.completionConfirmedAt
      )
      if (!alreadyConfirmed) {
        await tx.transactionParticipant.update({
          where: { transactionId_userId: { transactionId, userId } },
          data: { completionConfirmedAt: new Date() }
        })
      }
      const participants = await tx.transactionParticipant.findMany({ where: { transactionId } })
      const completionConfirmedBy = participants
        .filter(participant => participant.completionConfirmedAt)
        .map(participant => participant.userId)
      const everyoneConfirmed = participants.length >= 2 && completionConfirmedBy.length === participants.length
      if (!everyoneConfirmed) {
        if (!alreadyConfirmed) {
          await this.recordChange(tx, userId, transaction, TransactionStatus.COMPLETED, true)
        }
        const current = await tx.transaction.findUniqueOrThrow({
          where: { id: transactionId },
          include: { participants: true }
        })
        return { ...current, awaitingConfirmation: true as const, completionConfirmedBy }
      }

      await tx.transaction.updateMany({
        where: { id: transactionId, status: TransactionStatus.IN_PROGRESS },
        data: { status: TransactionStatus.COMPLETED }
      })
      await tx.transactionMilestone.create({
        data: {
          transactionId,
          fromStatus: TransactionStatus.IN_PROGRESS,
          toStatus: TransactionStatus.COMPLETED,
          actorId: userId
        }
      })
      await settleListing(tx, transaction.listingOfferId, TransactionStatus.IN_PROGRESS, TransactionStatus.COMPLETED)
      await this.recordChange(tx, userId, transaction, TransactionStatus.COMPLETED)
      return tx.transaction.findUniqueOrThrow({ where: { id: transactionId } })
    })
  }

  private async writeStatus(userId: string, transaction: Exchange, input: TransitionTransactionDto) {
    const { id: transactionId, status: from } = transaction
    const to = input.status
    return this.prisma.$transaction(async (tx: Tx) => {
      // Conditional update keyed on the expected current status. A
      // concurrent transition that already committed makes this a
      // no-op, so stale requests can never overwrite a newer state.
      const claimed = await tx.transaction.updateMany({
        where: { id: transactionId, status: from },
        data: { status: to }
      })
      if (claimed.count === 0) {
        const fresh = await tx.transaction.findUnique({ where: { id: transactionId } })
        if (!fresh) throw new NotFoundException('Transaction not found')
        throw new BadRequestException(`Transaction state changed: expected ${from}, found ${fresh.status}`)
      }
      await tx.transactionMilestone.create({
        data: { transactionId, fromStatus: from, toStatus: to, actorId: userId, note: sanitizeOptional(input.note, 1500) || null }
      })
      await settleListing(tx, transaction.listingOfferId, from, to)
      await this.reopenRequest(tx, userId, transaction, to)
      if (input.startsAt !== undefined) {
        await tx.appointment.create({
          data: {
            transactionId,
            startsAt: new Date(input.startsAt),
            locationNote: sanitizeOptional(input.locationNote, 300) || null
          }
        })
      }
      if (from === TransactionStatus.DISPUTED) await this.closeDisputeReport(tx, userId, transaction, input.note)
      if (to === TransactionStatus.DISPUTED) await this.reportDispute(tx, userId, transaction, input.note)
      await this.recordChange(tx, userId, transaction, to)
      return tx.transaction.findUniqueOrThrow({ where: { id: transactionId } })
    })
  }

  /**
   * Accepting an offer closes the request, so cancelling that exchange has to
   * open it again or the person is left with a need nobody can answer. A
   * disputed exchange stays closed, as its listing does, and so does a request
   * whose date has passed.
   */
  private async reopenRequest(tx: Tx, userId: string, transaction: Exchange, to: TransactionStatus) {
    if (!transaction.offerId || to !== TransactionStatus.CANCELLED || transaction.status === TransactionStatus.DISPUTED) return
    const offer = await tx.requestOffer.findUnique({
      where: { id: transaction.offerId },
      select: { id: true, request: { select: { id: true, title: true, requesterId: true, deadline: true } } }
    })
    if (!offer) return
    await tx.requestOffer.updateMany({
      where: { id: offer.id, status: OfferStatus.ACCEPTED },
      data: { status: OfferStatus.WITHDRAWN }
    })
    const { request } = offer
    const now = new Date()
    if (request.deadline && request.deadline <= now) return
    const reopened = await tx.needRequest.updateMany({
      where: { id: request.id, status: 'FULFILLED', deletedAt: null },
      data: { status: 'PUBLISHED', statusChangedAt: now, fulfilledAt: null }
    })
    if (reopened.count === 0) return
    await tx.requestStatusEvent.create({
      data: {
        requestId: request.id,
        fromStatus: 'FULFILLED',
        toStatus: 'PUBLISHED',
        actorId: userId,
        note: 'The exchange was cancelled'
      }
    })
    await this.outbox.record(
      DOMAIN_EVENTS.requestReopened,
      { requestId: request.id, requestTitle: request.title, requesterId: request.requesterId },
      { actorId: userId, dedupe: [transaction.id] },
      tx
    )
  }

  /**
   * Puts a dispute in the staff report queue. Only staff can close a disputed
   * exchange, so without this nobody who could act would learn about it.
   */
  private async reportDispute(tx: Tx, reporterId: string, transaction: Exchange, note?: string) {
    const other = transaction.participants.find(participant => participant.userId !== reporterId)
    if (!other) return
    const reason = sanitizeText(note ?? '', 1500) || 'No details given.'
    const details = `Disputed exchange ${transaction.id}: ${reason}`
    const key = { reporterId, targetType: 'USER' as const, targetId: other.userId }
    // A member has one report per person, so a second dispute with the same
    // neighbor reopens that report and keeps what it already said.
    const existing = await tx.report.findUnique({
      where: { reporterId_targetType_targetId: key },
      select: { details: true }
    })
    await tx.report.upsert({
      where: { reporterId_targetType_targetId: key },
      create: { ...key, reason: 'OTHER', details, status: 'OPEN' },
      update: { status: 'OPEN', details: existing?.details ? `${details}\n\nEarlier report: ${existing.details}` : details }
    })
  }

  /**
   * Closes the report this dispute opened, so staff do not handle it twice. A
   * report that also carries an earlier complaint stays open for a person.
   */
  private async closeDisputeReport(tx: Tx, staffId: string, transaction: Exchange, note?: string) {
    const ids = transaction.participants.map(participant => participant.userId)
    const report = await tx.report.findFirst({
      where: {
        status: 'OPEN',
        targetType: 'USER',
        reporterId: { in: ids },
        targetId: { in: ids },
        details: { startsWith: `Disputed exchange ${transaction.id}:` },
        NOT: { details: { contains: 'Earlier report:' } }
      },
      select: { id: true }
    })
    if (!report) return
    await tx.report.update({ where: { id: report.id }, data: { status: 'RESOLVED' } })
    await tx.moderationAction.create({
      data: { reportId: report.id, actorId: staffId, kind: 'RESOLVE', note: sanitizeOptional(note, 1500) || null }
    })
  }

  /** Tells the other participant, in the same transaction as the change. */
  private async recordChange(
    tx: Tx,
    actorId: string,
    transaction: Exchange,
    to: TransactionStatus,
    awaitingConfirmation = false
  ) {
    await this.outbox.record(
      DOMAIN_EVENTS.transactionStatusChanged,
      {
        transactionId: transaction.id,
        conversationId: transaction.conversationId,
        from: transaction.status,
        to,
        participantIds: transaction.participants.map(participant => participant.userId),
        ...(awaitingConfirmation ? { awaitingConfirmation } : {})
      },
      // The state machine has no cycles, so each status is entered once.
      { actorId, dedupe: [transaction.id, awaitingConfirmation ? 'AWAITING_CONFIRMATION' : to] },
      tx
    )
  }

  /** Borrow's staff gate: any staff-role assignment, not a participant vote. */
  private async assertStaff(userId: string) {
    if (await this.isStaff(userId)) return
    throw new ForbiddenException('Only staff can take that action')
  }

  private async isStaff(userId: string) {
    const assignment = await this.prisma.staffRoleAssignment.findFirst({
      where: { userId },
      select: { id: true }
    })
    return assignment !== null
  }
}
