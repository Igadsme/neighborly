import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, TransactionStatus } from '@prisma/client'
import { publicUserSelect } from '../common/public-user.select'
import { sanitizeOptional, sanitizeText } from '../common/text'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { TransitionTransactionDto } from './dto'
import { assertTransactionTransition } from './transaction-state'

type Tx = Prisma.TransactionClient

type Exchange = Prisma.TransactionGetPayload<{ include: { participants: true } }>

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
    return rows.map(({ reviews, ...row }) => ({
      ...row,
      offer: row.offerId ? (offerById.get(row.offerId) ?? null) : null,
      reviewedByMe: reviews.length > 0
    }))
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
    this.assertDetailsFit(input)

    // Idempotent: re-requesting the current status returns the
    // current state instead of writing a duplicate milestone.
    if (transaction.status === input.status) return transaction

    assertTransactionTransition(transaction.status, input.status)

    if (transaction.status === TransactionStatus.DISPUTED) {
      await this.assertStaff(userId)
      return this.writeStatus(userId, transaction, input)
    }

    if (transaction.status === TransactionStatus.IN_PROGRESS && input.status === TransactionStatus.COMPLETED) {
      return this.confirmCompletion(userId, transaction)
    }

    return this.writeStatus(userId, transaction, input)
  }

  /** Details sent with the wrong status are refused rather than dropped. */
  private assertDetailsFit(input: TransitionTransactionDto) {
    const scheduling = input.status === TransactionStatus.SCHEDULED
    if (!scheduling && (input.startsAt !== undefined || input.locationNote !== undefined)) {
      throw new BadRequestException('A meetup time or place can only be set when scheduling')
    }
    if (input.locationNote !== undefined && input.startsAt === undefined) {
      throw new BadRequestException('Choose a meetup time as well as a place')
    }
    if (input.startsAt !== undefined && new Date(input.startsAt).getTime() <= Date.now()) {
      throw new BadRequestException('Choose a meetup time in the future')
    }
    if (input.note !== undefined && input.status !== TransactionStatus.DISPUTED) {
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
          toStatus: TransactionStatus.COMPLETED
        }
      })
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
        data: { transactionId, fromStatus: from, toStatus: to }
      })
      if (input.startsAt !== undefined) {
        await tx.appointment.create({
          data: {
            transactionId,
            startsAt: new Date(input.startsAt),
            locationNote: sanitizeOptional(input.locationNote, 300) || null
          }
        })
      }
      if (to === TransactionStatus.DISPUTED) await this.reportDispute(tx, userId, transaction, input.note)
      await this.recordChange(tx, userId, transaction, to)
      return tx.transaction.findUniqueOrThrow({ where: { id: transactionId } })
    })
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
