/**
 * Scoped reset for synthetic pilot fixtures.
 *
 * Only accounts whose email matches PILOT_EMAIL_PATTERN are ever considered.
 * Seed, audit, docker-gate, security-smoke and real accounts are out of scope
 * by construction. The default run is a dry-run that prints what would be
 * removed; `--execute` performs the deletion in one database transaction.
 *
 * Run from backend/:
 *   pnpm prisma:reset-pilot            # dry-run
 *   pnpm prisma:reset-pilot --execute  # delete matching pilot data
 */
import { PrismaClient } from '@prisma/client'

/**
 * Reserved pilot namespace. Keep this narrow: everything outside it is
 * treated as non-pilot data and is never touched.
 */
export const PILOT_EMAIL_PATTERN = /^pilot\.[a-z0-9][a-z0-9._-]{0,63}@(?:neighborly\.test|example\.com)$/i

export function isPilotEmail(email: string): boolean {
  return PILOT_EMAIL_PATTERN.test(email.trim().toLowerCase())
}

export function assertPilotEmails(emails: string[]): void {
  for (const email of emails) {
    if (!isPilotEmail(email)) {
      throw new Error(`Refusing to reset non-pilot account: ${email}`)
    }
  }
}

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]

type Step = {
  name: string
  where: () => unknown
  count: (db: Tx) => Promise<number>
  remove: (db: Tx) => Promise<{ count: number }>
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)]
}

function idsOf(rows: Array<{ id: string }>): string[] {
  return unique(rows.map(row => row.id))
}

async function buildSteps(db: Tx, emails: string[], userIds: string[]): Promise<Step[]> {
  // Everything is derived from the pilot accounts before the first delete.
  const listingIds = idsOf(await db.listing.findMany({ where: { sellerId: { in: userIds } }, select: { id: true } }))
  const requestIds = idsOf(await db.needRequest.findMany({ where: { requesterId: { in: userIds } }, select: { id: true } }))
  const offerIds = idsOf(await db.requestOffer.findMany({
    where: {
      OR: [
        { offererId: { in: userIds } },
        { requestId: { in: requestIds } },
        { items: { some: { listingId: { in: listingIds } } } },
      ],
    },
    select: { id: true },
  }))

  const conversationIds = unique((await db.conversationParticipant.findMany({
    where: { userId: { in: userIds } },
    select: { conversationId: true },
  })).map(row => row.conversationId))

  const transactionIds = unique([
    ...idsOf(await db.transaction.findMany({
      where: { participants: { some: { userId: { in: userIds } } } },
      select: { id: true },
    })),
    ...idsOf(await db.transaction.findMany({
      where: { OR: [{ offerId: { in: offerIds } }, { conversationId: { in: conversationIds } }] },
      select: { id: true },
    })),
  ])

  const reviewIds = idsOf(await db.review.findMany({
    where: {
      OR: [
        { authorId: { in: userIds } },
        { subjectId: { in: userIds } },
        { transactionId: { in: transactionIds } },
      ],
    },
    select: { id: true },
  }))

  const messageIds = idsOf(await db.message.findMany({
    where: { OR: [{ senderId: { in: userIds } }, { conversationId: { in: conversationIds } }] },
    select: { id: true },
  }))

  const housingIds = idsOf(await db.housingListing.findMany({ where: { ownerId: { in: userIds } }, select: { id: true } }))
  const jobIds = idsOf(await db.jobListing.findMany({ where: { ownerId: { in: userIds } }, select: { id: true } }))
  const serviceIds = idsOf(await db.serviceListing.findMany({ where: { ownerId: { in: userIds } }, select: { id: true } }))
  const postIds = idsOf(await db.communityPost.findMany({ where: { authorId: { in: userIds } }, select: { id: true } }))
  const eventIds = idsOf(await db.communityEvent.findMany({ where: { organizerId: { in: userIds } }, select: { id: true } }))
  const lostFoundIds = idsOf(await db.lostFoundItem.findMany({ where: { authorId: { in: userIds } }, select: { id: true } }))
  const giveawayIds = idsOf(await db.giveaway.findMany({ where: { authorId: { in: userIds } }, select: { id: true } }))

  const missionIds = idsOf(await db.neighborhoodMission.findMany({
    where: { organizerId: { in: userIds } },
    select: { id: true },
  }))
  const missionParticipantIds = idsOf(await db.missionParticipant.findMany({
    where: { OR: [{ missionId: { in: missionIds } }, { userId: { in: userIds } }] },
    select: { id: true },
  }))

  const borrowRequestIds = idsOf(await db.borrowRequest.findMany({
    where: {
      OR: [
        { lenderId: { in: userIds } },
        { borrowerId: { in: userIds } },
        { listingId: { in: listingIds } },
      ],
    },
    select: { id: true },
  }))
  const conditionReportIds = idsOf(await db.borrowConditionReport.findMany({
    where: { OR: [{ borrowRequestId: { in: borrowRequestIds } }, { reportedById: { in: userIds } }] },
    select: { id: true },
  }))
  const disputeIds = idsOf(await db.borrowDispute.findMany({
    where: { OR: [{ borrowRequestId: { in: borrowRequestIds } }, { openedById: { in: userIds } }] },
    select: { id: true },
  }))

  const reportTargetIds = unique([
    ...userIds,
    ...listingIds,
    ...requestIds,
    ...messageIds,
    ...postIds,
    ...reviewIds,
    ...missionIds,
    ...missionParticipantIds,
  ])
  const reportIds = idsOf(await db.report.findMany({
    where: { OR: [{ reporterId: { in: userIds } }, { targetId: { in: reportTargetIds } }] },
    select: { id: true },
  }))

  const steps: Step[] = []

  // Borrowing: evidence, condition reports and handoffs reference requests
  // without cascading, so they go first in dependency order.
  const evidenceWhere = {
    OR: [
      { uploadedById: { in: userIds } },
      { listingId: { in: listingIds } },
      { disputeId: { in: disputeIds } },
      { conditionReportId: { in: conditionReportIds } },
    ],
  }
  steps.push({
    name: 'BorrowDisputeEvidence',
    where: () => evidenceWhere,
    count: db => db.borrowDisputeEvidence.count({ where: evidenceWhere }),
    remove: db => db.borrowDisputeEvidence.deleteMany({ where: evidenceWhere }),
  })
  const disputeEventWhere = { disputeId: { in: disputeIds } }
  steps.push({
    name: 'BorrowDisputeEvent',
    where: () => disputeEventWhere,
    count: db => db.borrowDisputeEvent.count({ where: disputeEventWhere }),
    remove: db => db.borrowDisputeEvent.deleteMany({ where: disputeEventWhere }),
  })
  const disputeWhere = { id: { in: disputeIds } }
  steps.push({
    name: 'BorrowDispute',
    where: () => disputeWhere,
    count: db => db.borrowDispute.count({ where: disputeWhere }),
    remove: db => db.borrowDispute.deleteMany({ where: disputeWhere }),
  })
  const conditionReportWhere = { id: { in: conditionReportIds } }
  steps.push({
    name: 'BorrowConditionReport',
    where: () => conditionReportWhere,
    count: db => db.borrowConditionReport.count({ where: conditionReportWhere }),
    remove: db => db.borrowConditionReport.deleteMany({ where: conditionReportWhere }),
  })
  const borrowRequestWhere = { borrowRequestId: { in: borrowRequestIds } }
  for (const [delegate, name] of [
    ['borrowHandoff', 'BorrowHandoff'],
    ['borrowExtension', 'BorrowExtension'],
    ['borrowStatusEvent', 'BorrowStatusEvent'],
  ] as const) {
    steps.push({
      name,
      where: () => borrowRequestWhere,
      count: db => (db[delegate] as { count: (args: unknown) => Promise<number> }).count({ where: borrowRequestWhere }),
      remove: db => (db[delegate] as { deleteMany: (args: unknown) => Promise<{ count: number }> }).deleteMany({ where: borrowRequestWhere }),
    })
  }
  const reservationWhere = {
    OR: [{ borrowRequestId: { in: borrowRequestIds } }, { listingId: { in: listingIds } }],
  }
  steps.push({
    name: 'BorrowReservation',
    where: () => reservationWhere,
    count: db => db.borrowReservation.count({ where: reservationWhere }),
    remove: db => db.borrowReservation.deleteMany({ where: reservationWhere }),
  })
  const availabilityWhere = { listingId: { in: listingIds } }
  steps.push({
    name: 'BorrowAvailabilityWindow',
    where: () => availabilityWhere,
    count: db => db.borrowAvailabilityWindow.count({ where: availabilityWhere }),
    remove: db => db.borrowAvailabilityWindow.deleteMany({ where: availabilityWhere }),
  })
  const borrowRequestIdWhere = { id: { in: borrowRequestIds } }
  steps.push({
    name: 'BorrowRequest',
    where: () => borrowRequestIdWhere,
    count: db => db.borrowRequest.count({ where: borrowRequestIdWhere }),
    remove: db => db.borrowRequest.deleteMany({ where: borrowRequestIdWhere }),
  })

  // Requests, offers and matching.
  const counterOfferWhere = { OR: [{ offerId: { in: offerIds } }, { fromUserId: { in: userIds } }] }
  steps.push({
    name: 'CounterOffer',
    where: () => counterOfferWhere,
    count: db => db.counterOffer.count({ where: counterOfferWhere }),
    remove: db => db.counterOffer.deleteMany({ where: counterOfferWhere }),
  })
  const offerItemWhere = { OR: [{ offerId: { in: offerIds } }, { listingId: { in: listingIds } }] }
  steps.push({
    name: 'OfferItem',
    where: () => offerItemWhere,
    count: db => db.offerItem.count({ where: offerItemWhere }),
    remove: db => db.offerItem.deleteMany({ where: offerItemWhere }),
  })
  const offerWhere = { id: { in: offerIds } }
  steps.push({
    name: 'RequestOffer',
    where: () => offerWhere,
    count: db => db.requestOffer.count({ where: offerWhere }),
    remove: db => db.requestOffer.deleteMany({ where: offerWhere }),
  })
  const listingOfferWhere = { OR: [{ buyerId: { in: userIds } }, { listingId: { in: listingIds } }] }
  const revisionWhere = { offer: listingOfferWhere }
  steps.push({
    name: 'ListingOfferRevision',
    where: () => revisionWhere,
    count: db => db.listingOfferRevision.count({ where: revisionWhere }),
    remove: db => db.listingOfferRevision.deleteMany({ where: revisionWhere }),
  })
  steps.push({
    name: 'ListingOffer',
    where: () => listingOfferWhere,
    count: db => db.listingOffer.count({ where: listingOfferWhere }),
    remove: db => db.listingOffer.deleteMany({ where: listingOfferWhere }),
  })
  const matchWhere = { OR: [{ requestId: { in: requestIds } }, { listingId: { in: listingIds } }] }
  steps.push({
    name: 'RequestMatch',
    where: () => matchWhere,
    count: db => db.requestMatch.count({ where: matchWhere }),
    remove: db => db.requestMatch.deleteMany({ where: matchWhere }),
  })
  const requestEventWhere = { requestId: { in: requestIds } }
  steps.push({
    name: 'RequestStatusEvent',
    where: () => requestEventWhere,
    count: db => db.requestStatusEvent.count({ where: requestEventWhere }),
    remove: db => db.requestStatusEvent.deleteMany({ where: requestEventWhere }),
  })
  const requestWhere = { id: { in: requestIds } }
  steps.push({
    name: 'NeedRequest',
    where: () => requestWhere,
    count: db => db.needRequest.count({ where: requestWhere }),
    remove: db => db.needRequest.deleteMany({ where: requestWhere }),
  })

  // Transactions, reviews, conversations and messages.
  const appointmentWhere = { transactionId: { in: transactionIds } }
  steps.push({
    name: 'Appointment',
    where: () => appointmentWhere,
    count: db => db.appointment.count({ where: appointmentWhere }),
    remove: db => db.appointment.deleteMany({ where: appointmentWhere }),
  })
  const milestoneWhere = { transactionId: { in: transactionIds } }
  steps.push({
    name: 'TransactionMilestone',
    where: () => milestoneWhere,
    count: db => db.transactionMilestone.count({ where: milestoneWhere }),
    remove: db => db.transactionMilestone.deleteMany({ where: milestoneWhere }),
  })
  const reviewWhere = { id: { in: reviewIds } }
  steps.push({
    name: 'Review',
    where: () => reviewWhere,
    count: db => db.review.count({ where: reviewWhere }),
    remove: db => db.review.deleteMany({ where: reviewWhere }),
  })
  const txParticipantWhere = { OR: [{ transactionId: { in: transactionIds } }, { userId: { in: userIds } }] }
  steps.push({
    name: 'TransactionParticipant',
    where: () => txParticipantWhere,
    count: db => db.transactionParticipant.count({ where: txParticipantWhere }),
    remove: db => db.transactionParticipant.deleteMany({ where: txParticipantWhere }),
  })
  const transactionWhere = { id: { in: transactionIds } }
  steps.push({
    name: 'Transaction',
    where: () => transactionWhere,
    count: db => db.transaction.count({ where: transactionWhere }),
    remove: db => db.transaction.deleteMany({ where: transactionWhere }),
  })
  const messageWhere = { OR: [{ senderId: { in: userIds } }, { conversationId: { in: conversationIds } }] }
  steps.push({
    name: 'Message',
    where: () => messageWhere,
    count: db => db.message.count({ where: messageWhere }),
    remove: db => db.message.deleteMany({ where: messageWhere }),
  })
  const convParticipantWhere = { OR: [{ conversationId: { in: conversationIds } }, { userId: { in: userIds } }] }
  steps.push({
    name: 'ConversationParticipant',
    where: () => convParticipantWhere,
    count: db => db.conversationParticipant.count({ where: convParticipantWhere }),
    remove: db => db.conversationParticipant.deleteMany({ where: convParticipantWhere }),
  })
  const conversationWhere = { id: { in: conversationIds } }
  steps.push({
    name: 'Conversation',
    where: () => conversationWhere,
    count: db => db.conversation.count({ where: conversationWhere }),
    remove: db => db.conversation.deleteMany({ where: conversationWhere }),
  })

  // Missions and badges.
  const badgeWhere = { OR: [{ userId: { in: userIds } }, { missionId: { in: missionParticipantIds } }] }
  steps.push({
    name: 'MemberBadge',
    where: () => badgeWhere,
    count: db => db.memberBadge.count({ where: badgeWhere }),
    remove: db => db.memberBadge.deleteMany({ where: badgeWhere }),
  })
  const missionModerationWhere = { missionId: { in: missionIds } }
  steps.push({
    name: 'MissionModerationEvent',
    where: () => missionModerationWhere,
    count: db => db.missionModerationEvent.count({ where: missionModerationWhere }),
    remove: db => db.missionModerationEvent.deleteMany({ where: missionModerationWhere }),
  })
  const missionStatusWhere = { missionId: { in: missionIds } }
  steps.push({
    name: 'MissionStatusEvent',
    where: () => missionStatusWhere,
    count: db => db.missionStatusEvent.count({ where: missionStatusWhere }),
    remove: db => db.missionStatusEvent.deleteMany({ where: missionStatusWhere }),
  })
  const participantWhere = { OR: [{ missionId: { in: missionIds } }, { userId: { in: userIds } }] }
  steps.push({
    name: 'MissionParticipant',
    where: () => participantWhere,
    count: db => db.missionParticipant.count({ where: participantWhere }),
    remove: db => db.missionParticipant.deleteMany({ where: participantWhere }),
  })
  const missionWhere = { id: { in: missionIds } }
  steps.push({
    name: 'NeighborhoodMission',
    where: () => missionWhere,
    count: db => db.neighborhoodMission.count({ where: missionWhere }),
    remove: db => db.neighborhoodMission.deleteMany({ where: missionWhere }),
  })

  // Trust, moderation and reports.
  const moderationActionWhere = { OR: [{ actorId: { in: userIds } }, { reportId: { in: reportIds } }] }
  steps.push({
    name: 'ModerationAction',
    where: () => moderationActionWhere,
    count: db => db.moderationAction.count({ where: moderationActionWhere }),
    remove: db => db.moderationAction.deleteMany({ where: moderationActionWhere }),
  })
  const reportWhere = { id: { in: reportIds } }
  steps.push({
    name: 'Report',
    where: () => reportWhere,
    count: db => db.report.count({ where: reportWhere }),
    remove: db => db.report.deleteMany({ where: reportWhere }),
  })
  const verificationWhere = { userId: { in: userIds } }
  steps.push({
    name: 'VerificationRecord',
    where: () => verificationWhere,
    count: db => db.verificationRecord.count({ where: verificationWhere }),
    remove: db => db.verificationRecord.deleteMany({ where: verificationWhere }),
  })
  const trustAuditWhere = { userId: { in: userIds } }
  steps.push({
    name: 'TrustAuditEvent',
    where: () => trustAuditWhere,
    count: db => db.trustAuditEvent.count({ where: trustAuditWhere }),
    remove: db => db.trustAuditEvent.deleteMany({ where: trustAuditWhere }),
  })
  const appealWhere = { userId: { in: userIds } }
  steps.push({
    name: 'ModerationAppeal',
    where: () => appealWhere,
    count: db => db.moderationAppeal.count({ where: appealWhere }),
    remove: db => db.moderationAppeal.deleteMany({ where: appealWhere }),
  })

  // Community and vertical listings.
  const reactionWhere = { OR: [{ userId: { in: userIds } }, { postId: { in: postIds } }] }
  steps.push({
    name: 'CommunityReaction',
    where: () => reactionWhere,
    count: db => db.communityReaction.count({ where: reactionWhere }),
    remove: db => db.communityReaction.deleteMany({ where: reactionWhere }),
  })
  const commentWhere = { OR: [{ authorId: { in: userIds } }, { postId: { in: postIds } }] }
  steps.push({
    name: 'CommunityComment',
    where: () => commentWhere,
    count: db => db.communityComment.count({ where: commentWhere }),
    remove: db => db.communityComment.deleteMany({ where: commentWhere }),
  })
  const postWhere = { id: { in: postIds } }
  steps.push({
    name: 'CommunityPost',
    where: () => postWhere,
    count: db => db.communityPost.count({ where: postWhere }),
    remove: db => db.communityPost.deleteMany({ where: postWhere }),
  })
  const rsvpWhere = { OR: [{ userId: { in: userIds } }, { eventId: { in: eventIds } }] }
  steps.push({
    name: 'CommunityEventRsvp',
    where: () => rsvpWhere,
    count: db => db.communityEventRsvp.count({ where: rsvpWhere }),
    remove: db => db.communityEventRsvp.deleteMany({ where: rsvpWhere }),
  })
  const eventWhere = { id: { in: eventIds } }
  steps.push({
    name: 'CommunityEvent',
    where: () => eventWhere,
    count: db => db.communityEvent.count({ where: eventWhere }),
    remove: db => db.communityEvent.deleteMany({ where: eventWhere }),
  })
  const lostFoundWhere = { id: { in: lostFoundIds } }
  steps.push({
    name: 'LostFoundItem',
    where: () => lostFoundWhere,
    count: db => db.lostFoundItem.count({ where: lostFoundWhere }),
    remove: db => db.lostFoundItem.deleteMany({ where: lostFoundWhere }),
  })
  // A non-pilot giveaway claimed by a pilot account is released, not deleted.
  const giveawayReleaseWhere = { claimedById: { in: userIds }, authorId: { notIn: userIds } }
  steps.push({
    name: 'Giveaway claim released',
    where: () => giveawayReleaseWhere,
    count: db => db.giveaway.count({ where: giveawayReleaseWhere }),
    remove: db => db.giveaway.updateMany({ where: giveawayReleaseWhere, data: { claimed: false, claimedById: null } }),
  })
  const giveawayWhere = { id: { in: giveawayIds } }
  steps.push({
    name: 'Giveaway',
    where: () => giveawayWhere,
    count: db => db.giveaway.count({ where: giveawayWhere }),
    remove: db => db.giveaway.deleteMany({ where: giveawayWhere }),
  })

  const housingImageWhere = { housingId: { in: housingIds } }
  steps.push({
    name: 'HousingImage',
    where: () => housingImageWhere,
    count: db => db.housingImage.count({ where: housingImageWhere }),
    remove: db => db.housingImage.deleteMany({ where: housingImageWhere }),
  })
  const housingSaveWhere = { OR: [{ userId: { in: userIds } }, { housingId: { in: housingIds } }] }
  steps.push({
    name: 'HousingSave',
    where: () => housingSaveWhere,
    count: db => db.housingSave.count({ where: housingSaveWhere }),
    remove: db => db.housingSave.deleteMany({ where: housingSaveWhere }),
  })
  const housingWhere = { id: { in: housingIds } }
  steps.push({
    name: 'HousingListing',
    where: () => housingWhere,
    count: db => db.housingListing.count({ where: housingWhere }),
    remove: db => db.housingListing.deleteMany({ where: housingWhere }),
  })
  const jobApplicationWhere = { OR: [{ applicantId: { in: userIds } }, { jobId: { in: jobIds } }] }
  steps.push({
    name: 'JobApplication',
    where: () => jobApplicationWhere,
    count: db => db.jobApplication.count({ where: jobApplicationWhere }),
    remove: db => db.jobApplication.deleteMany({ where: jobApplicationWhere }),
  })
  const jobSaveWhere = { OR: [{ userId: { in: userIds } }, { jobId: { in: jobIds } }] }
  steps.push({
    name: 'JobSave',
    where: () => jobSaveWhere,
    count: db => db.jobSave.count({ where: jobSaveWhere }),
    remove: db => db.jobSave.deleteMany({ where: jobSaveWhere }),
  })
  const jobWhere = { id: { in: jobIds } }
  steps.push({
    name: 'JobListing',
    where: () => jobWhere,
    count: db => db.jobListing.count({ where: jobWhere }),
    remove: db => db.jobListing.deleteMany({ where: jobWhere }),
  })
  const serviceQuoteWhere = { OR: [{ requesterId: { in: userIds } }, { serviceId: { in: serviceIds } }] }
  steps.push({
    name: 'ServiceQuote',
    where: () => serviceQuoteWhere,
    count: db => db.serviceQuote.count({ where: serviceQuoteWhere }),
    remove: db => db.serviceQuote.deleteMany({ where: serviceQuoteWhere }),
  })
  const serviceSaveWhere = { OR: [{ userId: { in: userIds } }, { serviceId: { in: serviceIds } }] }
  steps.push({
    name: 'ServiceSave',
    where: () => serviceSaveWhere,
    count: db => db.serviceSave.count({ where: serviceSaveWhere }),
    remove: db => db.serviceSave.deleteMany({ where: serviceSaveWhere }),
  })
  const serviceWhere = { id: { in: serviceIds } }
  steps.push({
    name: 'ServiceListing',
    where: () => serviceWhere,
    count: db => db.serviceListing.count({ where: serviceWhere }),
    remove: db => db.serviceListing.deleteMany({ where: serviceWhere }),
  })

  // Marketplace listings and their child rows.
  const imageWhere = { listingId: { in: listingIds } }
  steps.push({
    name: 'ListingImage',
    where: () => imageWhere,
    count: db => db.listingImage.count({ where: imageWhere }),
    remove: db => db.listingImage.deleteMany({ where: imageWhere }),
  })
  const priceWhere = { listingId: { in: listingIds } }
  steps.push({
    name: 'PriceHistory',
    where: () => priceWhere,
    count: db => db.priceHistory.count({ where: priceWhere }),
    remove: db => db.priceHistory.deleteMany({ where: priceWhere }),
  })
  const favoriteWhere = { OR: [{ userId: { in: userIds } }, { listingId: { in: listingIds } }] }
  steps.push({
    name: 'Favorite',
    where: () => favoriteWhere,
    count: db => db.favorite.count({ where: favoriteWhere }),
    remove: db => db.favorite.deleteMany({ where: favoriteWhere }),
  })
  const savedAlertWhere = { OR: [{ userId: { in: userIds } }, { listingId: { in: listingIds } }] }
  steps.push({
    name: 'SavedSearchAlert',
    where: () => savedAlertWhere,
    count: db => db.savedSearchAlert.count({ where: savedAlertWhere }),
    remove: db => db.savedSearchAlert.deleteMany({ where: savedAlertWhere }),
  })
  const listingWhere = { id: { in: listingIds } }
  steps.push({
    name: 'Listing',
    where: () => listingWhere,
    count: db => db.listing.count({ where: listingWhere }),
    remove: db => db.listing.deleteMany({ where: listingWhere }),
  })

  // Personal account state and authentication rows.
  const neighborFollowWhere = { OR: [{ followerId: { in: userIds } }, { followedId: { in: userIds } }] }
  steps.push({
    name: 'NeighborFollow',
    where: () => neighborFollowWhere,
    count: db => db.neighborFollow.count({ where: neighborFollowWhere }),
    remove: db => db.neighborFollow.deleteMany({ where: neighborFollowWhere }),
  })
  for (const [delegate, name] of [
    ['savedSearch', 'SavedSearch'],
    ['notification', 'Notification'],
    ['userPreference', 'UserPreference'],
    ['notificationPreference', 'NotificationPreference'],
    ['passportPrivacySettings', 'PassportPrivacySettings'],
    ['profile', 'Profile'],
    ['staffRoleAssignment', 'StaffRoleAssignment'],
    ['refreshSession', 'RefreshSession'],
    ['emailVerificationToken', 'EmailVerificationToken'],
    ['passwordResetToken', 'PasswordResetToken'],
  ] as const) {
    const where = { userId: { in: userIds } }
    steps.push({
      name,
      where: () => where,
      count: db => (db[delegate] as { count: (args: unknown) => Promise<number> }).count({ where }),
      remove: db => (db[delegate] as { deleteMany: (args: unknown) => Promise<{ count: number }> }).deleteMany({ where }),
    })
  }
  const blocksWhere = { OR: [{ blockerId: { in: userIds } }, { blockedId: { in: userIds } }] }
  steps.push({
    name: 'BlockedUser',
    where: () => blocksWhere,
    count: db => db.blockedUser.count({ where: blocksWhere }),
    remove: db => db.blockedUser.deleteMany({ where: blocksWhere }),
  })
  const outboxWhere = { actorId: { in: userIds } }
  steps.push({
    name: 'DomainEventOutbox',
    where: () => outboxWhere,
    count: db => db.domainEventOutbox.count({ where: outboxWhere }),
    remove: db => db.domainEventOutbox.deleteMany({ where: outboxWhere }),
  })
  const emailOutboxWhere = { toEmail: { in: emails } }
  steps.push({
    name: 'EmailOutbox',
    where: () => emailOutboxWhere,
    count: db => db.emailOutbox.count({ where: emailOutboxWhere }),
    remove: db => db.emailOutbox.deleteMany({ where: emailOutboxWhere }),
  })

  const userWhere = { id: { in: userIds }, email: { in: emails } }
  steps.push({
    name: 'User',
    where: () => userWhere,
    count: db => db.user.count({ where: userWhere }),
    remove: db => db.user.deleteMany({ where: userWhere }),
  })

  return steps
}

async function main() {
  const args = process.argv.slice(2)
  const execute = args.includes('--execute')
  const unknown = args.filter(arg => arg !== '--execute')
  if (unknown.length > 0) {
    console.error(`Unknown argument(s): ${unknown.join(', ')}`)
    console.error('Usage: pnpm prisma:reset-pilot [--execute]')
    process.exitCode = 2
    return
  }

  const prisma = new PrismaClient()
  try {
    const outcome = await prisma.$transaction(async tx => {
      const candidates = await tx.user.findMany({
        where: { email: { startsWith: 'pilot.', mode: 'insensitive' } },
        select: { id: true, email: true },
      })
      const users = candidates.filter(user => isPilotEmail(user.email))
      assertPilotEmails(users.map(user => user.email))

      if (users.length === 0) {
        return { users, rows: [] as Array<{ name: string; count: number }>, executed: false }
      }

      const emails = users.map(user => user.email.toLowerCase())
      const steps = await buildSteps(tx, emails, users.map(user => user.id))
      const rows: Array<{ name: string; count: number }> = []
      for (const step of steps) {
        if (execute) {
          const result = await step.remove(tx)
          rows.push({ name: step.name, count: result.count })
        } else {
          rows.push({ name: step.name, count: await step.count(tx) })
        }
      }
      return { users, rows, executed: execute }
    }, { timeout: 120_000, maxWait: 10_000 })

    const total = outcome.rows.reduce((sum, row) => sum + row.count, 0)
    console.log(`Pilot scope: ${PILOT_EMAIL_PATTERN}`)
    console.log(`Matched pilot accounts: ${outcome.users.length}`)
    for (const user of outcome.users) console.log(`  - ${user.email} (${user.id})`)
    if (outcome.rows.length === 0) {
      console.log('Nothing to reset.')
      return
    }
    console.log(outcome.executed ? 'Deleting in one transaction:' : 'Dry-run (no changes). Rows that would be deleted:')
    for (const row of outcome.rows) {
      if (row.count > 0) console.log(`  ${row.name.padEnd(28)} ${row.count}`)
    }
    console.log(`${outcome.executed ? 'Deleted' : 'Would delete'} ${total} row(s).`)
    if (!outcome.executed) {
      console.log('Re-run with --execute to apply. Take a backup first; this cannot be undone.')
    }
  } finally {
    await prisma.$disconnect()
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.stack ?? error.message : error)
    process.exitCode = 1
  })
}
