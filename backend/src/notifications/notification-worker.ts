import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { audit } from '../common/logger'
import { PrismaService } from '../prisma/prisma.service'
import { publicWebOrigin } from '../auth/email-links'
import { unsubscribeHeaders, unsubscribeLinks } from './email-unsubscribe'
import { MessagingGateway } from '../messaging/messaging.gateway'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxRow, OutboxTable, drainOutbox, dueOutboxRows } from '../events/outbox-queue'

interface DomainEventRow extends OutboxRow {
  type: string
  payload: Prisma.JsonValue
  actorId: string | null
  dedupeKey: string | null
}

export interface NotificationIntent {
  userId: string
  type: string
  title: string
  body?: string
  link?: string
  /** Stable across redelivery, so a retry cannot duplicate a notification. */
  dedupe: string[]
}

/**
 * The email that goes with a notification. Plain text, the same words as the
 * notification, and a link back into the app. It never carries more than the
 * in-app notification does, so nothing private reaches an inbox that the
 * notification itself would not show.
 */
export function notificationEmail(to: string, intent: NotificationIntent) {
  const origin = publicWebOrigin()
  const lines = [intent.title, '']
  if (intent.body) lines.push(intent.body, '')
  if (intent.link) lines.push(`Open it in Neighborly: ${origin}${intent.link}`, '')
  lines.push(
    'Neighborly emails you only about updates that need you.',
    `To stop these emails: ${unsubscribeLinks(intent.userId).page}`,
    `Or choose which ones you get: ${origin}/notifications/preferences`
  )
  return {
    toEmail: to,
    subject: intent.title.slice(0, 200),
    body: lines.join('\n'),
    headers: unsubscribeHeaders(intent.userId)
  }
}

/** Plain wording for an exchange update, so nobody reads an enum name. */
function exchangeTitle(to: string, awaitingConfirmation: boolean, rescheduled = false): string {
  if (rescheduled) return 'The meetup for your exchange was changed'
  if (awaitingConfirmation) return 'Your neighbor marked the exchange complete. Confirm it to finish.'
  switch (to) {
    case 'SCHEDULED':
      return 'A meetup was scheduled for your exchange'
    case 'IN_PROGRESS':
      return 'Your exchange has started'
    case 'COMPLETED':
      return 'Your exchange is complete. Leave a review.'
    case 'CANCELLED':
      return 'Your exchange was cancelled'
    case 'DISPUTED':
      return 'A problem was reported with your exchange'
    case 'REFUNDED':
      return 'Staff closed your exchange as refunded'
    default:
      return 'Your exchange was updated'
  }
}

/** Offer types are shared with request offers, so one preference covers both. */
function listingOfferIntent(type: string, payload: Record<string, unknown>, eventId: string): NotificationIntent {
  const item = `"${payload.listingTitle ?? 'a listing'}"`
  const base = { userId: String(payload.recipientId ?? ''), link: `/listings/${payload.listingId}`, dedupe: [eventId] }
  switch (type) {
    case DOMAIN_EVENTS.listingOfferReceived:
      return { ...base, type: 'offer_received', title: `New offer on ${item}` }
    case DOMAIN_EVENTS.listingOfferCountered:
      return { ...base, type: 'offer_updated', title: `New price proposed for ${item}` }
    case DOMAIN_EVENTS.listingOfferAccepted:
      return {
        ...base,
        type: 'offer_accepted',
        title: `Your price for ${item} was accepted`,
        body: 'Open the conversation to arrange a time.',
        link: `/messages/${payload.conversationId}`
      }
    default:
      return {
        ...base,
        type: 'offer_rejected',
        title: payload.status === 'WITHDRAWN' ? `An offer on ${item} was withdrawn` : `Your offer on ${item} was declined`
      }
  }
}

function dollars(cents: unknown) {
  const amount = Number(cents) / 100
  if (amount === 0) return 'free'
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 })}`
}

/** Everyone an event names, apart from whoever caused it. */
function recipientsOf(payload: Record<string, unknown>, actorId?: string): string[] {
  const ids = Array.isArray(payload.recipientIds) ? payload.recipientIds.map(String) : []
  return [...new Set(ids)].filter(id => id && id !== actorId)
}

/** Which preference column governs which notification category. */
const PREFERENCE_BY_TYPE: Record<string, keyof PreferenceFlags> = {
  message: 'messages',
  price_drop: 'priceDrops',
  new_listing: 'newListings',
  offer_received: 'offers',
  offer_updated: 'offers',
  offer_accepted: 'offers',
  offer_rejected: 'offers',
  match_found: 'matches',
  saved_search_match: 'savedSearches',
  request_updated: 'requestUpdates',
  request_fulfilled: 'requestUpdates',
  transaction_updated: 'requestUpdates',
  job_applied: 'requestUpdates',
  quote_requested: 'requestUpdates',
  quote_answered: 'requestUpdates',
  // Borrowing reuses the request-update preference: a borrower who does not
  // want to hear about their requests does not want to hear about a loan
  // either, and inventing a new category would silently opt them in.
  borrow_requested: 'requestUpdates',
  borrow_approved: 'requestUpdates',
  borrow_declined: 'requestUpdates',
  borrow_cancelled: 'requestUpdates',
  borrow_pickup_scheduled: 'requestUpdates',
  borrow_handoff_confirmed: 'requestUpdates',
  borrow_return_requested: 'requestUpdates',
  borrow_returned: 'requestUpdates',
  borrow_completed: 'requestUpdates',
  borrow_overdue: 'requestUpdates',
  borrow_extension_requested: 'requestUpdates',
  borrow_extension_decided: 'requestUpdates',
  borrow_dispute_opened: 'requestUpdates',
  borrow_dispute_updated: 'requestUpdates',
  // Missions reuse the request-update preference for the same reason: a
  // neighbor who does not want activity updates opted out of all of them, and
  // a new category would silently opt them back in.
  mission_joined: 'requestUpdates',
  mission_published: 'requestUpdates',
  mission_updated: 'requestUpdates',
  mission_cancelled: 'requestUpdates',
  mission_completed: 'requestUpdates',
  mission_participant_approved: 'requestUpdates',
  mission_waitlist_promoted: 'requestUpdates',
  mission_reminder: 'requestUpdates',
  mission_attendance_confirmed: 'requestUpdates',
  mission_participation_verified: 'requestUpdates',
  badge_earned: 'requestUpdates',
  community_moderation_changed: 'requestUpdates',
  // Milestone 22. Giveaways, replies and reactions are about your own posts;
  // RSVPs and changes are about events you organize or go to.
  giveaway_claimed: 'community',
  giveaway_withdrawn: 'community',
  community_reply: 'community',
  community_reaction: 'community',
  event_rsvp: 'events',
  event_changed: 'events',
  event_cancelled: 'events'
}

/**
 * The few notifications worth an email as well: someone is waiting on you,
 * or a plan you made fell through. Everything else stays in the app, so a
 * busy listing does not turn into a busy inbox.
 */
export const EMAILED_TYPES = new Set([
  'content_hidden',
  'giveaway_claimed',
  'giveaway_withdrawn',
  'event_changed',
  'event_cancelled',
  'offer_received',
  'offer_accepted',
  'job_applied',
  'quote_requested',
  'borrow_requested',
  'borrow_approved',
  'borrow_overdue'
])

export interface PreferenceFlags {
  newListings: boolean
  priceDrops: boolean
  messages: boolean
  offers: boolean
  matches: boolean
  savedSearches: boolean
  requestUpdates: boolean
  events: boolean
  community: boolean
}

/**
 * Consumes the transactional outbox and materialises notifications.
 *
 * The design point is that this is a **poller over durable rows**, not an
 * in-process event emitter. A crash between the business commit and the
 * notification cannot lose the event, because the event row committed with
 * the business row. A crash while an event is being processed cannot lose it
 * either, because a claim is a lease that runs out (`events/outbox-queue.ts`).
 * Processing is at-least-once, and the unique
 * `dedupeKey` on `Notification` makes it idempotent, so a redelivery is a
 * no-op rather than a duplicate.
 */
@Injectable()
export class NotificationWorker implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationWorker.name)
  private running = false
  private stopping = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: MessagingGateway
  ) {}

  onModuleDestroy() {
    this.stopping = true
  }

  /**
   * Processes up to `limit` due events. Safe to call concurrently: claiming
   * uses a conditional update, so two workers cannot take the same row.
   */
  async drain(limit = 50): Promise<number> {
    if (this.running) return 0
    this.running = true
    try {
      return await drainOutbox<DomainEventRow>({
        table: this.table,
        limit,
        handle: row => this.process(row),
        onFailure: (row, attempts, error) =>
          this.logger.error(`event ${row.type} failed on attempt ${attempts}`, error as Error),
        shouldStop: () => this.stopping
      })
    } finally {
      this.running = false
    }
  }

  private readonly table: OutboxTable<DomainEventRow> = {
    findDue: (now, limit) =>
      this.prisma.domainEventOutbox.findMany({
        where: dueOutboxRows(now),
        orderBy: { createdAt: 'asc' },
        take: limit,
        select: {
          id: true,
          type: true,
          payload: true,
          actorId: true,
          dedupeKey: true,
          status: true,
          attempts: true,
          availableAt: true
        }
      }),
    updateMany: args => this.prisma.domainEventOutbox.updateMany(args)
  }

  private async process(row: {
    type: string
    payload: Prisma.JsonValue
    actorId: string | null
    dedupeKey: string | null
  }) {
    const intents = this.intentsFor(row)
    for (const intent of intents) {
      await this.notify(intent)
    }
  }

  /**
   * Maps a domain event to the notifications it should produce. Kept as one
   * pure function so the mapping can be unit-tested without a database.
   */
  intentsFor(row: {
    type: string
    payload: Prisma.JsonValue
    actorId: string | null
    dedupeKey?: string | null
  }): NotificationIntent[] {
    const payload = (row.payload ?? {}) as Record<string, unknown>
    const eventId = row.dedupeKey ?? row.type
    const actorId = row.actorId ?? undefined

    switch (row.type) {
      case DOMAIN_EVENTS.offerReceived:
        return [
          {
            userId: String(payload.requesterId ?? ''),
            type: 'offer_received',
            title: `New offer on "${payload.requestTitle ?? 'your request'}"`,
            body: 'Someone made you an offer.',
            link: `/requests/${payload.requestId}/offers`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.offerAccepted: {
        // Either side can accept the other's latest terms, so the news goes to
        // whoever did not press the button.
        const byOfferer = Boolean(actorId) && actorId === payload.offererId
        return [
          {
            userId: String((byOfferer ? payload.requesterId : payload.offererId) ?? ''),
            type: 'offer_accepted',
            title: byOfferer ? 'Your counteroffer was accepted' : 'Your offer was accepted',
            body: 'The conversation and transaction are ready.',
            link: payload.conversationId
              ? `/messages/${payload.conversationId}`
              : `/transactions/${payload.transactionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)
      }

      case DOMAIN_EVENTS.offerRejected:
        return [
          {
            userId: String(payload.offererId ?? ''),
            type: 'offer_rejected',
            title: 'Your offer was declined',
            link: `/requests/${payload.requestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.offerUpdated: {
        const countered = payload.status === 'COUNTERED'
        const recipient =
          countered && actorId === payload.requesterId ? payload.offererId : payload.requesterId
        return [
          {
            userId: String(recipient ?? ''),
            type: 'offer_updated',
            title: countered
              ? `New counteroffer on "${payload.requestTitle ?? 'a request'}"`
              : 'An offer you received was updated',
            link: `/requests/${payload.requestId}/offers`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)
      }

      case DOMAIN_EVENTS.requestFulfilled:
        return [
          {
            userId: String(payload.requesterId ?? ''),
            type: 'request_fulfilled',
            title: 'Your request was fulfilled',
            link: `/requests/${payload.requestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.requestStatusChanged:
      case DOMAIN_EVENTS.requestUpdated:
        return [
          {
            userId: String(payload.requesterId ?? ''),
            type: 'request_updated',
            title: `Your request is now ${String(payload.to ?? 'updated')}`,
            link: `/requests/${payload.requestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.requestReopened:
        return [
          {
            userId: String(payload.requesterId ?? ''),
            type: 'request_updated',
            title: `Your request "${payload.requestTitle ?? ''}" is open again`,
            body: 'The exchange was cancelled, so neighbors can send you offers again.',
            link: `/requests/${payload.requestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.listingPublished:
        return recipientsOf(payload, actorId).map(userId => ({
          userId,
          type: 'new_listing',
          title: `${payload.sellerName ?? 'A neighbor'} listed "${payload.listingTitle ?? 'something new'}"`,
          link: `/listings/${payload.listingId}`,
          dedupe: [eventId]
        }))

      case DOMAIN_EVENTS.listingPriceDropped:
        return recipientsOf(payload, actorId).map(userId => ({
          userId,
          type: 'price_drop',
          title: `Price drop on "${payload.listingTitle ?? 'something you saved'}"`,
          body: `Now ${dollars(payload.toCents)}, down from ${dollars(payload.fromCents)}.`,
          link: `/listings/${payload.listingId}`,
          dedupe: [eventId]
        }))

      case DOMAIN_EVENTS.listingOfferReceived:
      case DOMAIN_EVENTS.listingOfferCountered:
      case DOMAIN_EVENTS.listingOfferAccepted:
      case DOMAIN_EVENTS.listingOfferClosed:
        return [listingOfferIntent(row.type, payload, eventId)].filter(
          intent => intent.userId && intent.userId !== actorId
        )

      case DOMAIN_EVENTS.jobApplied:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'job_applied',
            title: `Someone applied to "${payload.jobTitle ?? 'your job'}"`,
            link: '/jobs/applicants',
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.serviceQuoteRequested:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'quote_requested',
            title: `New quote request for "${payload.serviceTitle ?? 'your service'}"`,
            link: '/services/quotes',
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.serviceQuoteAnswered:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'quote_answered',
            title: `Your quote request for "${payload.serviceTitle ?? 'a service'}" was ${
              payload.status === 'ACCEPTED' ? 'accepted' : 'declined'
            }`,
            link: '/services/quotes',
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.transactionStatusChanged:
        return (payload.participantIds as string[] | undefined ?? [])
          // Never notify someone about their own action.
          .filter(userId => userId && userId !== actorId)
          .map(userId => ({
            userId,
            type: 'transaction_updated',
            title: exchangeTitle(String(payload.to), payload.awaitingConfirmation === true, payload.rescheduled === true),
            // The exchange controls live in the conversation. The meeting
            // place is left out on purpose: events carry no locations.
            link: payload.conversationId
              ? `/messages/${payload.conversationId}`
              : `/transactions/${payload.transactionId}`,
            dedupe: [eventId, userId]
          }))

      // ---------------------------------------------------- borrowing
      //
      // Every borrow event names both parties, so the recipient is chosen by
      // role rather than by convention: the lender hears about requests and
      // approvals, the borrower hears about the rest, and neither is ever
      // told about their own action.
      case DOMAIN_EVENTS.borrowRequested:
        return [
          {
            userId: String(payload.lenderId ?? ''),
            type: 'borrow_requested',
            title: `New borrow request for "${payload.listingTitle ?? 'your item'}"`,
            body: 'A neighbor would like to borrow it.',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowApproved:
        return [
          {
            userId: String(payload.borrowerId ?? ''),
            type: 'borrow_approved',
            title: `Your borrow request was approved`,
            body: 'Arrange a pickup time with the lender.',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowDeclined:
        return [
          {
            userId: String(payload.borrowerId ?? ''),
            type: 'borrow_declined',
            title: 'Your borrow request was declined',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowCancelled:
        return [
          {
            userId: String(payload.borrowerId ?? ''),
            type: 'borrow_cancelled',
            title: 'A borrow request was cancelled',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          },
          {
            userId: String(payload.lenderId ?? ''),
            type: 'borrow_cancelled',
            title: 'A borrow request was cancelled',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId, 'lender']
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowPickupScheduled:
        return [
          {
            userId: String(payload.borrowerId ?? ''),
            type: 'borrow_pickup_scheduled',
            title: 'A pickup was scheduled',
            // No location note: an event is addressed to a recipient, and
            // the pickup point is only for the two participants.
            body: `Expected ${String(payload.scheduledAt ?? '').slice(0, 16).replace('T', ' ')}`,
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          },
          {
            userId: String(payload.lenderId ?? ''),
            type: 'borrow_pickup_scheduled',
            title: 'A pickup was scheduled',
            body: `Expected ${String(payload.scheduledAt ?? '').slice(0, 16).replace('T', ' ')}`,
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId, 'lender']
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowHandoffConfirmed:
        return [
          {
            userId: String(payload.borrowerId === actorId ? payload.lenderId : payload.borrowerId ?? ''),
            type: 'borrow_handoff_confirmed',
            title: 'The item was handed over',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowReturnRequested:
        return [
          {
            userId: String(payload.lenderId ?? ''),
            type: 'borrow_return_requested',
            title: 'The borrower says they are returning it',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowReturned:
        return [
          {
            userId: String(payload.borrowerId === actorId ? payload.lenderId : payload.borrowerId ?? ''),
            type: 'borrow_returned',
            title: 'The item was returned',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowCompleted:
        return [
          {
            userId: String(payload.borrowerId === actorId ? payload.lenderId : payload.borrowerId ?? ''),
            type: 'borrow_completed',
            title: 'A borrowing is complete',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowOverdue:
        // Both parties are told: the borrower needs the nudge, the lender
        // needs to know the item is out late.
        return [payload.borrowerId, payload.lenderId]
          .map((id, index) => ({
            userId: String(id ?? ''),
            type: 'borrow_overdue',
            title: 'A borrowed item is overdue',
            body: `It was due ${String(payload.endAt ?? '').slice(0, 10)}`,
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId, String(index)]
          }))
          .filter(intent => intent.userId)

      case DOMAIN_EVENTS.borrowExtensionRequested:
        return [
          {
            userId: String(payload.lenderId ?? ''),
            type: 'borrow_extension_requested',
            title: 'A borrower asked for more time',
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowExtensionDecided:
        return [
          {
            userId: String(payload.borrowerId ?? ''),
            type: 'borrow_extension_decided',
            title:
              String(payload.status) === 'APPROVED'
                ? 'Your extension was approved'
                : 'Your extension was declined',
            body: `New due date ${String(payload.requestedEndAt ?? '').slice(0, 10)}`,
            link: `/borrow/requests/${payload.borrowRequestId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.borrowDisputeOpened:
        return [payload.lenderId, payload.borrowerId]
          .filter(id => id && id !== actorId)
          .map((id, index) => ({
            userId: String(id),
            type: 'borrow_dispute_opened',
            title: 'A dispute was opened on this borrowing',
            body: String(payload.reason ?? '').toLowerCase().replace('_', ' '),
            link: `/borrow/disputes/${payload.disputeId}`,
            dedupe: [eventId, String(index)]
          }))

      case DOMAIN_EVENTS.borrowDisputeUpdated:
        return [payload.lenderId, payload.borrowerId]
          .filter(id => id && id !== actorId)
          .map((id, index) => ({
            userId: String(id),
            type: 'borrow_dispute_updated',
            title: `Dispute is now ${String(payload.status ?? '').toLowerCase().replace('_', ' ')}`,
            link: `/borrow/disputes/${payload.disputeId}`,
            dedupe: [eventId, String(index)]
          }))

      case DOMAIN_EVENTS.missionPublished:
        return [
          {
            userId: String(payload.organizerId ?? ''),
            type: 'mission_published',
            title: `"${String(payload.missionTitle ?? 'Your mission')}" is live`,
            body: 'Neighbors can find it now.',
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.missionJoined:
        // The organizer hears about the sign-up; the joiner already knows.
        return [
          {
            userId: String(payload.organizerId ?? ''),
            type: 'mission_joined',
            title: `Someone joined "${String(payload.missionTitle ?? 'your mission')}"`,
            body:
              payload.reason === 'waitlisted'
                ? 'They are on the waitlist.'
                : payload.reason === 'awaiting_approval'
                  ? 'Waiting for your approval.'
                  : 'They have a confirmed place.',
            link: `/missions/${payload.missionId}/manage`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.missionParticipantApproved:
        return [
          {
            userId: String(payload.participantId ?? ''),
            type: 'mission_participant_approved',
            title: `You have a place at "${String(payload.missionTitle ?? 'a mission')}"`,
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.missionWaitlistPromoted:
        return [
          {
            userId: String(payload.participantId ?? ''),
            type: 'mission_waitlist_promoted',
            title: `A place opened at "${String(payload.missionTitle ?? 'a mission')}"`,
            body: 'You moved off the waitlist.',
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.missionReminder:
        return [
          {
            userId: String(payload.participantId ?? ''),
            type: 'mission_reminder',
            title: `"${String(payload.missionTitle ?? 'A mission')}" is coming up`,
            body: 'It starts within a day.',
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.missionAttendanceConfirmed:
        return [
          {
            userId: String(payload.participantId ?? ''),
            type: 'mission_attendance_confirmed',
            title: `Your attendance was confirmed`,
            body: 'That is one step closer to verified participation.',
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.missionParticipationVerified:
        return [
          {
            userId: String(payload.participantId ?? ''),
            type: 'mission_participation_verified',
            title: `Your participation was verified`,
            body: 'It now counts toward your passport.',
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.missionCompleted:
        return (payload.participantIds as string[] | undefined ?? [])
          .filter(userId => userId && userId !== actorId)
          .map((userId, index) => ({
            userId,
            type: 'mission_completed',
            title: `"${String(payload.missionTitle ?? 'A mission')}" is complete`,
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId, String(index)]
          }))

      case DOMAIN_EVENTS.missionCancelled:
        return (payload.participantIds as string[] | undefined ?? [])
          .filter(userId => userId && userId !== actorId)
          .map((userId, index) => ({
            userId,
            type: 'mission_cancelled',
            title: `"${String(payload.missionTitle ?? 'A mission')}" was cancelled`,
            body: 'Nothing is expected of you.',
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId, String(index)]
          }))

      case DOMAIN_EVENTS.missionUpdated:
        // An edit is only worth interrupting someone about when it moves the
        // mission in time or place, so only the organizer is told. Everyone
        // else hears about it through the mission itself.
        return [
          {
            userId: String(payload.organizerId ?? ''),
            type: 'mission_updated',
            title: `"${String(payload.missionTitle ?? 'Your mission')}" was updated`,
            link: `/missions/${payload.missionId}/manage`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.communityBadgeEarned:
        return [
          {
            userId: String(payload.userId ?? ''),
            type: 'badge_earned',
            title: `You earned ${String(payload.label ?? 'a badge')}`,
            body: 'Verified activity, not points.',
            link: '/missions/contributions',
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId)

      case DOMAIN_EVENTS.communityModerationChanged:
        return (payload.participantIds as string[] | undefined ?? [])
          .filter(userId => userId && userId !== actorId)
          .map((userId, index) => ({
            userId,
            type: 'community_moderation_changed',
            title:
              payload.to === 'HIDDEN'
                ? `"${String(payload.missionTitle ?? 'A mission')}" was taken down`
                : `"${String(payload.missionTitle ?? 'A mission')}" is back up`,
            body: payload.reason ? String(payload.reason) : undefined,
            link: `/missions/${payload.missionId}`,
            dedupe: [eventId, String(index)]
          }))

      // ------------------------------------------------ community (M22)
      case DOMAIN_EVENTS.giveawayClaimed:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'giveaway_claimed',
            title: `${String(payload.actorName ?? 'A neighbor')} will take "${String(payload.item ?? 'your giveaway')}"`,
            body: 'Reply in the conversation to agree a pickup time.',
            link: payload.conversationId ? `/messages/${payload.conversationId}` : '/community?tab=giveaways',
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.giveawayWithdrawn:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'giveaway_withdrawn',
            title: `"${String(payload.item ?? 'A giveaway')}" is no longer available`,
            body: `${String(payload.actorName ?? 'The giver')} took it down, so there is nothing to pick up.`,
            link: '/community?tab=giveaways',
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.communityPostReplied:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'community_reply',
            title: `${String(payload.actorName ?? 'A neighbor')} replied to "${String(payload.postTitle ?? 'your post')}"`,
            link: `/community?post=${payload.postId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.communityPostReacted:
        return [
          {
            userId: String(payload.recipientId ?? ''),
            type: 'community_reaction',
            title: `${String(payload.actorName ?? 'A neighbor')} reacted to "${String(payload.postTitle ?? 'your post')}"`,
            link: `/community?post=${payload.postId}`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)

      case DOMAIN_EVENTS.communityEventRsvped:
        return recipientsOf(payload, actorId).map(userId => ({
          userId,
          type: 'event_rsvp',
          title: `${String(payload.actorName ?? 'A neighbor')} is going to "${String(payload.eventTitle ?? 'your event')}"`,
          link: `/community?event=${payload.eventId}`,
          dedupe: [eventId]
        }))

      case DOMAIN_EVENTS.communityEventChanged:
        return recipientsOf(payload, actorId).map(userId => ({
          userId,
          type: 'event_changed',
          title: `"${String(payload.eventTitle ?? 'An event you are going to')}" moved`,
          body: `It is now ${[payload.dateLabel, payload.timeLabel].filter(Boolean).join(' at ')}. Check you can still make it.`,
          link: `/community?event=${payload.eventId}`,
          dedupe: [eventId, userId]
        }))

      case DOMAIN_EVENTS.communityEventCancelled:
        return recipientsOf(payload, actorId).map(userId => ({
          userId,
          type: 'event_cancelled',
          title: `"${String(payload.eventTitle ?? 'An event you were going to')}" was cancelled`,
          body: `${String(payload.actorName ?? 'The organizer')} removed it, so there is nothing to attend.`,
          link: '/community?tab=events',
          dedupe: [eventId, userId]
        }))

      // ------------------------------------------------ moderation (M24)
      case DOMAIN_EVENTS.moderationContentHidden: {
        const label = String(payload.label ?? 'post')
        const title = payload.title ? `Your ${label} "${String(payload.title)}"` : `Your ${label}`
        return [
          {
            userId: String(payload.ownerId ?? ''),
            type: 'content_hidden',
            title: `${title} was taken down`,
            body: `Neighborly staff reviewed a report about it for ${String(payload.reason ?? 'breaking the community rules')} and removed it, so neighbors no longer see it.`,
            dedupe: [eventId]
          }
        ].filter(intent => intent.userId && intent.userId !== actorId)
      }

      case DOMAIN_EVENTS.matchFound:
        // Handled by the saved-search alert worker, which evaluates the
        // persisted criteria rather than a single precomputed match.
        return []

      default:
        return []
    }
  }

  /** Writes one notification unless the preference or a duplicate blocks it. */
  async notify(intent: NotificationIntent) {
    const preferenceColumn = PREFERENCE_BY_TYPE[intent.type]
    const preference = (await this.prisma.notificationPreference.findUnique({
      where: { userId: intent.userId },
      select: { ...(preferenceColumn ? { [preferenceColumn]: true } : {}), email: true } as never
    })) as Record<string, unknown> | null
    if (preferenceColumn && preference && preference[preferenceColumn] === false) {
      audit('notification.preference_suppressed', { userId: intent.userId, type: intent.type })
      return null
    }
    const wantsEmail = EMAILED_TYPES.has(intent.type) && preference?.email !== false

    const key = ['notification', intent.type, ...intent.dedupe, intent.userId].join(':')
    try {
      // The email is written in the same transaction as the notification, so
      // a redelivered event that hits the dedupe key cannot send a second one,
      // and a crash cannot leave a notification whose email was never queued.
      const { row, emailed } = await this.prisma.$transaction(async tx => {
        const created = await tx.notification.create({
          data: {
            userId: intent.userId,
            type: intent.type,
            title: intent.title.slice(0, 200),
            body: intent.body?.slice(0, 500),
            link: intent.link,
            dedupeKey: key
          }
        })
        if (!wantsEmail) return { row: created, emailed: false }
        const user = await tx.user.findFirst({
          where: { id: intent.userId, status: 'ACTIVE', deletedAt: null, emailVerifiedAt: { not: null } },
          select: { email: true }
        })
        if (!user) return { row: created, emailed: false }
        await tx.emailOutbox.create({ data: notificationEmail(user.email, intent) })
        return { row: created, emailed: true }
      })
      audit('notification.created', { userId: intent.userId, type: intent.type, emailed })
      // Realtime push is best effort: the row is already durable, so a
      // disconnected client still sees it on its next fetch.
      this.realtime.publishNotification(intent.userId, row)
      return row
    } catch (error) {
      if (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002') {
        // Already delivered. This is the idempotency guarantee, not a fault.
        audit('notification.deduplicated', { userId: intent.userId, type: intent.type })
        return null
      }
      throw error
    }
  }
}
