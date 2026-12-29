import { NotificationWorker } from './notification-worker'

// Unsubscribe links in notification emails are signed with a key derived from it.
process.env.JWT_SECRET ||= 'unit-test-jwt-secret-32-characters-min'

/**
 * The event-to-notification mapping is pure, so it is tested without a
 * database. What matters is that a member is never notified about their own
 * action and that a redelivered event maps to the same dedupe key.
 */
describe('NotificationWorker.intentsFor', () => {
  const worker = new NotificationWorker({} as never, {} as never)
  const actorId = '11111111-1111-4111-8111-111111111111'
  const otherId = '22222222-2222-4222-8222-222222222222'

  function intent(type: string, payload: Record<string, unknown>, dedupe = ['e1']) {
    return worker.intentsFor({
      type,
      payload: payload as never,
      actorId,
      dedupeKey: `evt:${dedupe.join(':')}`
    })
  }

  it('notifies the requester about a new offer, not the offerer', () => {
    const rows = intent('offer.received', {
      requestId: 'r1',
      requestTitle: 'Oak chair',
      requesterId: otherId,
      offererId: actorId
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(otherId)
    expect(rows[0].type).toBe('offer_received')
  })

  it('notifies the offerer about an acceptance', () => {
    const rows = intent('offer.accepted', {
      offerId: 'o1',
      requestId: 'r1',
      requesterId: actorId,
      offererId: otherId,
      transactionId: 't1',
      conversationId: 'c1'
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(otherId)
    // The conversation is where the exchange controls are.
    expect(rows[0].link).toBe('/messages/c1')
  })

  it('tells the requester when the offerer accepts their counteroffer', () => {
    const rows = intent('offer.accepted', { requestId: 'r1', requesterId: otherId, offererId: actorId, conversationId: 'c1' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ userId: otherId, title: 'Your counteroffer was accepted' })
  })

  it('sends a counteroffer to the person who did not make it', () => {
    const offer = { requestId: 'r1', requestTitle: 'Oak chair', status: 'COUNTERED' }
    for (const parties of [
      { requesterId: actorId, offererId: otherId },
      { requesterId: otherId, offererId: actorId }
    ]) {
      const rows = intent('offer.updated', { ...offer, ...parties })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ userId: otherId, title: 'New counteroffer on "Oak chair"' })
    }
  })

  it('notifies the offerer about a rejection', () => {
    const rows = intent('offer.rejected', {
      offerId: 'o1',
      requestId: 'r1',
      requesterId: actorId,
      offererId: otherId
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(otherId)
  })

  it('suppresses a self-notification on a request update', () => {
    const rows = intent('request.updated', { requestId: 'r1', requesterId: actorId })
    // The actor caused it; notifying them would be noise.
    expect(rows).toHaveLength(0)
  })

  it('notifies about someone else request update', () => {
    const rows = intent('request.updated', { requestId: 'r1', requesterId: otherId, to: 'PAUSED' })
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(otherId)
  })

  it('notifies every participant except the actor on a transaction change', () => {
    const third = '33333333-3333-4333-8333-333333333333'
    const rows = intent('transaction.status_changed', {
      transactionId: 't1',
      from: 'ACCEPTED',
      to: 'COMPLETED',
      participantIds: [actorId, otherId, third]
    })
    expect(rows.map(row => row.userId).sort()).toEqual([otherId, third].sort())
    // Each recipient gets their own dedupe key, so one member's notification
    // never suppresses another's.
    expect(rows[0].dedupe).not.toEqual(rows[1].dedupe)
  })

  it('produces the same dedupe key for the same event twice', () => {
    const payload = { offerId: 'o1', requestId: 'r1', requesterId: otherId, offererId: actorId }
    const first = intent('offer.received', payload, ['same'])
    const second = intent('offer.received', payload, ['same'])
    expect(first[0].dedupe).toEqual(second[0].dedupe)
  })

  it('produces a different dedupe key for different events', () => {
    const payload = { offerId: 'o1', requestId: 'r1', requesterId: otherId, offererId: actorId }
    const first = intent('offer.received', payload, ['a'])
    const second = intent('offer.received', payload, ['b'])
    expect(first[0].dedupe).not.toEqual(second[0].dedupe)
  })

  it('drops an event with no recipient rather than writing an orphan', () => {
    const rows = intent('offer.received', { requestId: 'r1', requesterId: '', offererId: actorId })
    expect(rows).toHaveLength(0)
  })

  it('leaves match events to the saved-search worker', () => {
    const rows = intent('match.found', { requestId: 'r1', requesterId: otherId, listingId: 'l1' })
    expect(rows).toHaveLength(0)
  })

  it('ignores an unknown event type', () => {
    expect(worker.intentsFor({ type: 'nope', payload: {} as never, actorId })).toHaveLength(0)
  })
})

describe('NotificationWorker exchange intents', () => {
  const worker = new NotificationWorker({} as never, {} as never)
  const exchange = (to: string, extra: Record<string, unknown> = {}) =>
    worker.intentsFor({
      type: 'transaction.status_changed',
      payload: {
        transactionId: 'tx-1',
        conversationId: 'conv-1',
        from: 'ACCEPTED',
        to,
        participantIds: ['actor', 'other'],
        ...extra
      } as never,
      actorId: 'actor',
      dedupeKey: `evt:${to}`
    })

  it.each(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED', 'REFUNDED'])(
    'tells only the other person about %s, in plain words, and opens the conversation',
    to => {
      const rows = exchange(to)
      expect(rows.map(row => row.userId)).toEqual(['other'])
      expect(rows[0].title).not.toContain(to)
      expect(rows[0].link).toBe('/messages/conv-1')
    }
  )

  it('asks the other person to confirm after a one-sided completion', () => {
    expect(exchange('COMPLETED', { awaitingConfirmation: true })[0].title).toMatch(/confirm it to finish/i)
  })

  it('falls back to the exchange link when there is no conversation', () => {
    expect(exchange('SCHEDULED', { conversationId: null })[0].link).toBe('/transactions/tx-1')
  })
})

describe('NotificationWorker borrow intents', () => {
  const worker = new NotificationWorker({} as never, {} as never)
  const lender = '11111111-1111-4111-8111-111111111111'
  const borrower = '22222222-2222-4222-8222-222222222222'
  const requestId = 'req-1'

  function borrow(type: string, payload: Record<string, unknown>, actor?: string | null) {
    return worker.intentsFor({
      type,
      payload: payload as never,
      actorId: actor ?? null,
      dedupeKey: `evt:${type}`
    })
  }

  const base = {
    borrowRequestId: requestId,
    listingId: 'listing-1',
    lenderId: lender,
    borrowerId: borrower
  }

  it('notifies the lender about a new request and never the offerer', () => {
    const rows = borrow('borrow.requested', { ...base, listingTitle: 'Cordless drill' }, borrower)
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(lender)
    expect(rows[0].link).toContain(requestId)
  })

  it('does not notify the requester about their own request', () => {
    expect(borrow('borrow.requested', base, lender)).toHaveLength(0)
  })

  it('notifies the borrower about an approval', () => {
    const rows = borrow('borrow.approved', { ...base, from: 'REQUESTED', to: 'APPROVED' }, lender)
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(borrower)
  })

  it('notifies the borrower about a decline', () => {
    const rows = borrow('borrow.declined', base, lender)
    expect(rows.map(row => row.userId)).toEqual([borrower])
  })

  it('tells the borrower a pickup was scheduled, without the meeting point', () => {
    const rows = borrow(
      'borrow.pickup_scheduled',
      { ...base, scheduledAt: '2026-10-10T09:00:00.000Z' },
      lender
    )
    // Whoever scheduled it already knows; the other party is the one who
    // needs telling.
    expect(rows.map(row => row.userId)).toEqual([borrower])
    // The payload carries the time and nothing about where.
    expect(JSON.stringify(rows)).not.toContain('location')
    expect(rows.every(row => (row.link ?? '').includes(requestId))).toBe(true)
  })

  it('notifies the lender when the borrower schedules a pickup', () => {
    const rows = borrow(
      'borrow.pickup_scheduled',
      { ...base, scheduledAt: '2026-10-10T09:00:00.000Z' },
      borrower
    )
    expect(rows.map(row => row.userId)).toEqual([lender])
  })

  it('tells both parties about an overdue item', () => {
    const rows = borrow('borrow.overdue', { ...base, endAt: '2026-10-10T09:00:00.000Z', daysOverdue: 2 }, null)
    expect(rows.map(row => row.userId).sort()).toEqual([borrower, lender].sort())
    // Each recipient gets a distinct dedupe key, so one notification cannot
    // suppress the other.
    expect(rows[0].dedupe).not.toEqual(rows[1].dedupe)
  })

  it('notifies the lender about an extension request and the borrower about the decision', () => {
    const asked = borrow(
      'borrow.extension_requested',
      { ...base, extensionId: 'e1', status: 'REQUESTED', requestedEndAt: '2026-10-20T09:00:00.000Z' },
      borrower
    )
    expect(asked.map(row => row.userId)).toEqual([lender])

    const decided = borrow(
      'borrow.extension_decided',
      { ...base, extensionId: 'e1', status: 'APPROVED', requestedEndAt: '2026-10-20T09:00:00.000Z' },
      lender
    )
    expect(decided.map(row => row.userId)).toEqual([borrower])
    expect(decided[0].title).toMatch(/approved/i)
  })

  it('tells the other party about a dispute, not the opener', () => {
    const rows = borrow('borrow.dispute_opened', { ...base, disputeId: 'd1', reason: 'DAMAGE', status: 'OPEN' }, lender)
    expect(rows.map(row => row.userId)).toEqual([borrower])
    expect(rows[0].link).toContain('d1')
  })

  it('notifies a handoff to the party that did not confirm', () => {
    const rows = borrow('borrow.handoff_confirmed', { ...base, kind: 'PICKUP' }, borrower)
    expect(rows.map(row => row.userId)).toEqual([lender])
  })

  it('links every borrow notification to a real route', () => {
    const rows = [
      ...borrow('borrow.approved', base, lender),
      ...borrow('borrow.decline' as 'borrow.declined', base, lender),
      ...borrow('borrow.extension_requested', { ...base, extensionId: 'e1', status: 'REQUESTED', requestedEndAt: 'x' }, borrower)
    ]
    for (const row of rows) {
      expect(row.link).toMatch(/^\/borrow\//)
    }
  })
})

describe('NotificationWorker mission intents', () => {
  const worker = new NotificationWorker({} as never, {} as never)
  const organizer = '33333333-3333-4333-8333-333333333333'
  const participant = '44444444-4444-4444-8444-444444444444'
  const missionId = 'mission-1'

  function mission(type: string, payload: Record<string, unknown>, actor?: string | null) {
    return worker.intentsFor({
      type,
      payload: payload as never,
      actorId: actor ?? null,
      dedupeKey: `evt:${type}`
    })
  }

  const base = {
    missionId,
    missionTitle: 'Riverside cleanup',
    organizerId: organizer
  }

  it('tells the organizer when someone joins', () => {
    const rows = mission('mission.joined', { ...base, participantId: participant }, participant)
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(organizer)
    expect(rows[0].type).toBe('mission_joined')
    // The joiner is not told about their own join.
    expect(rows.some(row => row.userId === participant)).toBe(false)
  })

  it('says plainly whether the joiner got a place or the waitlist', () => {
    expect(mission('mission.joined', { ...base, participantId: participant }, participant)[0].body).toMatch(
      /confirmed place/i
    )
    expect(
      mission('mission.joined', { ...base, participantId: participant, reason: 'waitlisted' }, participant)[0].body
    ).toMatch(/waitlist/i)
    expect(
      mission('mission.joined', { ...base, participantId: participant, reason: 'awaiting_approval' }, participant)[0]
        .body
    ).toMatch(/approval/i)
  })

  it('addresses participant-scoped events to that participant alone', () => {
    for (const type of [
      'mission.participant_approved',
      'mission.waitlist_promoted',
      'mission.reminder',
      'mission.attendance_confirmed',
      'mission.participation_verified'
    ]) {
      const rows = mission(type, { ...base, participantId: participant })
      expect(rows).toHaveLength(1)
      expect(rows[0].userId).toBe(participant)
    }
  })

  it('fans a completion out to every confirmed participant except the actor', () => {
    const rows = mission('mission.completed', { ...base, participantIds: [participant, organizer] }, organizer)
    expect(rows.map(row => row.userId)).toEqual([participant])
  })

  it('fans a cancellation out without implying anything is expected', () => {
    const rows = mission('mission.cancelled', { ...base, participantIds: [participant] }, organizer)
    expect(rows).toHaveLength(1)
    expect(rows[0].body).toMatch(/nothing is expected/i)
  })

  it('addresses a badge to the member who earned it', () => {
    const rows = mission('community.badge_earned', { userId: participant, code: 'FIRST_HELPER', label: 'First verified helper' })
    expect(rows).toHaveLength(1)
    expect(rows[0].userId).toBe(participant)
    expect(rows[0].title).toContain('First verified helper')
    // The copy makes the distinction from points explicit.
    expect(rows[0].body).toMatch(/not points/i)
  })

  it('reports a moderation change to everyone affected, with the reason', () => {
    const rows = mission('community.moderation_changed', {
      ...base,
      participantIds: [participant],
      to: 'HIDDEN',
      reason: 'Reported as spam'
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].body).toBe('Reported as spam')
  })

  it('tells the organizer about their own edit but not the participants', () => {
    const rows = mission('mission.updated', base, organizer)
    expect(rows).toHaveLength(0)
    expect(mission('mission.updated', base, participant).map(row => row.userId)).toEqual([organizer])
  })

  it('gives every mission notification a distinct dedupe key', () => {
    const rows = [
      ...mission('mission.joined', { ...base, participantId: participant }, participant),
      ...mission('mission.participant_approved', { ...base, participantId: participant })
    ]
    expect(rows[0].dedupe[0]).not.toBe(rows[1].dedupe[0])
  })

  it('links every mission notification to a real route', () => {
    const rows = [
      ...mission('mission.joined', { ...base, participantId: participant }, participant),
      ...mission('mission.participant_approved', { ...base, participantId: participant }),
      ...mission('mission.reminder', { ...base, participantId: participant }),
      ...mission('mission.completed', { ...base, participantIds: [participant] }, organizer),
      ...mission('community.badge_earned', { userId: participant, code: 'FIRST_HELPER', label: 'First verified helper' })
    ]
    for (const row of rows) {
      expect(row.link).toMatch(/^\/(missions|borrow)/)
    }
  })
})

// Milestone 22: the community tells both people what happened.
describe('NotificationWorker community notifications', () => {
  const worker = new NotificationWorker({} as never, {} as never)
  const actorId = '11111111-1111-4111-8111-111111111111'
  const giverId = '22222222-2222-4222-8222-222222222222'
  const goingId = '33333333-3333-4333-8333-333333333333'

  function intent(type: string, payload: Record<string, unknown>) {
    return worker.intentsFor({ type, payload: payload as never, actorId, dedupeKey: `evt:${type}` })
  }

  it('tells the giver who is taking a giveaway and where to reply', () => {
    const rows = intent('giveaway.claimed', {
      giveawayId: 'g1',
      item: 'Potted plants',
      recipientId: giverId,
      actorName: 'Bo',
      conversationId: 'c1'
    })
    expect(rows).toEqual([
      expect.objectContaining({
        userId: giverId,
        type: 'giveaway_claimed',
        title: 'Bo will take "Potted plants"',
        body: 'Reply in the conversation to agree a pickup time.',
        link: '/messages/c1'
      })
    ])
  })

  it('tells the person taking a giveaway when it is taken down', () => {
    const rows = intent('giveaway.withdrawn', { item: 'Potted plants', recipientId: giverId, actorName: 'Sana' })
    expect(rows[0]).toMatchObject({ userId: giverId, type: 'giveaway_withdrawn', title: '"Potted plants" is no longer available' })
  })

  it('tells a post author about replies and reactions, never about their own', () => {
    const reply = intent('community_post.replied', { postId: 'p1', postTitle: 'Markets', recipientId: giverId, actorName: 'Bo' })
    expect(reply[0]).toMatchObject({ userId: giverId, type: 'community_reply', title: 'Bo replied to "Markets"', link: '/community?post=p1' })
    const reacted = intent('community_post.reacted', { postId: 'p1', postTitle: 'Markets', recipientId: giverId, actorName: 'Bo' })
    expect(reacted[0]).toMatchObject({ userId: giverId, type: 'community_reaction' })
    expect(intent('community_post.replied', { postId: 'p1', recipientId: actorId })).toEqual([])
  })

  it('tells the organizer about an RSVP, and everyone going about a change or a cancellation', () => {
    const rsvp = intent('community_event.rsvped', { eventId: 'e1', eventTitle: 'Cleanup', recipientIds: [giverId], actorName: 'Bo' })
    expect(rsvp[0]).toMatchObject({ userId: giverId, type: 'event_rsvp', title: 'Bo is going to "Cleanup"' })

    const changed = intent('community_event.changed', {
      eventId: 'e1',
      eventTitle: 'Cleanup',
      recipientIds: [giverId, goingId, actorId],
      dateLabel: 'Sun Jan 10',
      timeLabel: '10:00 AM'
    })
    expect(changed.map(row => row.userId)).toEqual([giverId, goingId])
    expect(changed[0].body).toBe('It is now Sun Jan 10 at 10:00 AM. Check you can still make it.')

    const cancelled = intent('community_event.cancelled', { eventId: 'e1', eventTitle: 'Cleanup', recipientIds: [goingId], actorName: 'Sana' })
    expect(cancelled[0]).toMatchObject({
      userId: goingId,
      type: 'event_cancelled',
      title: '"Cleanup" was cancelled',
      body: 'Sana removed it, so there is nothing to attend.'
    })
  })
})

describe('NotificationWorker.notify email', () => {
  const userId = '44444444-4444-4444-8444-444444444444'

  function workerWith(preference: Record<string, unknown> | null, user: { email: string } | null) {
    const tx = {
      notification: { create: jest.fn(async ({ data }: { data: object }) => ({ id: 'n1', ...data })) },
      user: { findFirst: jest.fn(async () => user) },
      emailOutbox: { create: jest.fn(async () => ({})) }
    }
    const prisma = {
      notificationPreference: { findUnique: jest.fn(async () => preference) },
      $transaction: jest.fn(async (work: (client: typeof tx) => unknown) => work(tx))
    }
    const realtime = { publishNotification: jest.fn() }
    return { worker: new NotificationWorker(prisma as never, realtime as never), tx }
  }

  const claimed = {
    userId,
    type: 'giveaway_claimed',
    title: 'Bo will take "Potted plants"',
    body: 'Reply in the conversation to agree a pickup time.',
    link: '/messages/c1',
    dedupe: ['evt']
  }

  it('queues an email for a notification that needs the member, with a link back', async () => {
    const { worker, tx } = workerWith(null, { email: 'giver@example.com' })
    await worker.notify(claimed)
    expect(tx.emailOutbox.create).toHaveBeenCalledTimes(1)
    const { data } = (tx.emailOutbox.create.mock.calls[0] as unknown as [{ data: { toEmail: string; subject: string; body: string } }])[0]
    expect(data.toEmail).toBe('giver@example.com')
    expect(data.subject).toBe('Bo will take "Potted plants"')
    expect(data.body).toContain('Reply in the conversation to agree a pickup time.')
    expect(data.body).toContain('/messages/c1')
    expect(data.body).toContain('/notifications/preferences')
    expect(data.body).toMatch(/\/unsubscribe\?u=[^&]+&t=/)
  })

  it('adds one-click unsubscribe headers that mailbox providers show as an Unsubscribe button', async () => {
    const { worker, tx } = workerWith(null, { email: 'giver@example.com' })
    await worker.notify(claimed)
    const { data } = (tx.emailOutbox.create.mock.calls[0] as unknown as [{ data: { headers: Record<string, string> } }])[0]
    expect(data.headers['List-Unsubscribe']).toMatch(/^<https?:\/\/.+\/email\/unsubscribe\?u=.+&t=.+>$/)
    expect(data.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('does not email when the member turned email off, has no verified address, or for everyday updates', async () => {
    const off = workerWith({ community: true, email: false }, { email: 'giver@example.com' })
    await off.worker.notify(claimed)
    expect(off.tx.notification.create).toHaveBeenCalled()
    expect(off.tx.emailOutbox.create).not.toHaveBeenCalled()

    const unverified = workerWith(null, null)
    await unverified.worker.notify(claimed)
    expect(unverified.tx.emailOutbox.create).not.toHaveBeenCalled()

    const everyday = workerWith(null, { email: 'giver@example.com' })
    await everyday.worker.notify({ ...claimed, type: 'community_reaction' })
    expect(everyday.tx.notification.create).toHaveBeenCalled()
    expect(everyday.tx.emailOutbox.create).not.toHaveBeenCalled()
  })

  it('sends nothing at all when the member turned the category off', async () => {
    const { worker, tx } = workerWith({ community: false, email: true }, { email: 'giver@example.com' })
    expect(await worker.notify(claimed)).toBeNull()
    expect(tx.notification.create).not.toHaveBeenCalled()
    expect(tx.emailOutbox.create).not.toHaveBeenCalled()
  })
})
