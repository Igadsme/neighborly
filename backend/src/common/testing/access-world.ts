import { randomUUID } from 'node:crypto'
import type { PrismaService } from '../../prisma/prisma.service'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
export const inDays = (days: number) => new Date(Date.now() + days * DAY)

export type Persona = 'owner' | 'counterpart' | 'outsider' | 'unverified' | 'moderator'
export type AccessWorld = Awaited<ReturnType<typeof createAccessWorld>>

/**
 * One complete set of related rows for the access matrix.
 *
 * `owner` posted everything. `counterpart` is the other side of each deal: the
 * buyer, borrower, applicant, or volunteer. `outsider` is a signed-in member
 * with no connection to any of it, `unverified` never confirmed their email,
 * and `moderator` has a staff role. Every call makes new people and rows, so
 * no case can depend on what an earlier one did.
 */
export async function createAccessWorld(prisma: PrismaService) {
  const tag = randomUUID().slice(0, 8)
  const person = async (name: string, verified = true) => {
    const user = await prisma.user.create({
      data: {
        email: `matrix-${name}-${tag}@example.com`,
        passwordHash: 'argon2-test',
        emailVerifiedAt: verified ? new Date() : null,
        profile: { create: { firstName: name, lastName: name === 'owner' || name === 'counterpart' ? `Private${tag}` : 'Member', neighborhood: 'Decatur', city: 'Atlanta', emailVerified: verified } }
      }
    })
    return { id: user.id, email: user.email }
  }
  const owner = await person('owner')
  const counterpart = await person('counterpart')
  const outsider = await person('outsider')
  const unverified = await person('unverified', false)
  const moderator = await person('moderator')
  await prisma.staffRoleAssignment.create({ data: { userId: moderator.id, role: 'MODERATOR' } })

  const category = await prisma.category.create({ data: { name: `Matrix ${tag}`, slug: `matrix-${tag}` } })
  const listing = await prisma.listing.create({
    data: {
      sellerId: owner.id,
      categoryId: category.id,
      title: `Matrix drill ${tag}`,
      description: 'A drill that is only used by the access matrix.',
      priceCents: 5000,
      status: 'PUBLISHED',
      neighborhood: 'Decatur',
      city: 'Atlanta',
      borrowable: true,
      maxBorrowDays: 30,
      minNoticeHours: 0,
      usageInstructions: 'Charge it before use.'
    }
  })
  const image = await prisma.listingImage.create({
    data: { listingId: listing.id, objectKey: `listings/${listing.id}/${randomUUID()}.jpg` }
  })
  const draft = await prisma.listing.create({
    data: { sellerId: owner.id, categoryId: category.id, title: 'Matrix draft', description: 'Not published yet, so nobody else sees it.' }
  })
  const listingOffer = await prisma.listingOffer.create({
    data: { listingId: listing.id, buyerId: counterpart.id, proposedById: counterpart.id, amountCents: 4000 }
  })

  const request = await prisma.needRequest.create({
    data: {
      requesterId: owner.id,
      categoryId: category.id,
      title: 'Matrix ladder wanted',
      description: 'Looking for a ladder for the access matrix.',
      mode: 'BUY',
      status: 'PUBLISHED'
    }
  })
  const requestOffer = await prisma.requestOffer.create({
    data: { requestId: request.id, offererId: counterpart.id, amountCents: 2000, message: 'I have one' }
  })

  const conversation = await prisma.conversation.create({
    data: { participants: { create: [{ userId: owner.id }, { userId: counterpart.id }] } }
  })
  const message = await prisma.message.create({
    data: { conversationId: conversation.id, senderId: counterpart.id, body: `secret-${tag}` }
  })
  const dealRequest = await prisma.needRequest.create({
    data: {
      requesterId: owner.id,
      categoryId: category.id,
      title: 'Matrix finished deal',
      description: 'A deal that both people have finished.',
      mode: 'BUY',
      status: 'FULFILLED'
    }
  })
  const dealOffer = await prisma.requestOffer.create({
    data: { requestId: dealRequest.id, offererId: counterpart.id, amountCents: 2000, message: 'Deal', status: 'ACCEPTED' }
  })
  const transaction = await prisma.transaction.create({
    data: {
      offerId: dealOffer.id,
      conversationId: conversation.id,
      status: 'ACCEPTED',
      participants: {
        create: [
          { userId: owner.id, role: 'REQUESTER' },
          { userId: counterpart.id, role: 'OFFERER' }
        ]
      }
    }
  })
  const review = await prisma.review.create({
    data: {
      transactionId: transaction.id,
      authorId: counterpart.id,
      subjectId: owner.id,
      rating: 4,
      body: 'Friendly and on time, thank you.',
      status: 'PUBLISHED',
      publishedAt: new Date(),
      editableUntil: inDays(1)
    }
  })

  const borrow = await prisma.borrowRequest.create({
    data: {
      listingId: listing.id,
      lenderId: owner.id,
      borrowerId: counterpart.id,
      startAt: inDays(2),
      endAt: inDays(4),
      originalEndAt: inDays(4)
    }
  })
  const window = await prisma.borrowAvailabilityWindow.create({
    data: { listingId: listing.id, kind: 'UNAVAILABLE', startsAt: inDays(60), endsAt: inDays(61) }
  })
  const extension = await prisma.borrowExtension.create({
    data: { borrowRequestId: borrow.id, requestedById: counterpart.id, requestedEndAt: inDays(6), previousEndAt: inDays(4) }
  })
  const dispute = await prisma.borrowDispute.create({
    data: { borrowRequestId: borrow.id, openedById: counterpart.id, reason: 'OTHER', summary: `dispute-${tag} private summary` }
  })
  const evidence = await prisma.borrowDisputeEvidence.create({
    data: {
      disputeId: dispute.id,
      listingId: listing.id,
      uploadedById: counterpart.id,
      objectKey: `evidence/${listing.id}/${randomUUID()}.jpg`,
      contentType: 'image/jpeg',
      sizeBytes: 4
    }
  })

  const housing = await prisma.housingListing.create({
    data: {
      ownerId: owner.id, title: 'Matrix flat', description: 'A flat used by the access matrix.', propertyType: 'Apartment',
      listingType: 'rent', priceCents: 100000, beds: 1, baths: 1, neighborhood: 'Decatur'
    }
  })
  const job = await prisma.jobListing.create({
    data: {
      ownerId: owner.id, title: 'Matrix job', company: 'Matrix', description: 'A job used by the access matrix.',
      employmentType: 'Part-time', level: 'Entry', salary: '$20/hr', location: 'Decatur', remote: 'On-site'
    }
  })
  const application = await prisma.jobApplication.create({
    data: { jobId: job.id, applicantId: counterpart.id, message: `application-${tag}` }
  })
  const service = await prisma.serviceListing.create({
    data: {
      ownerId: owner.id, title: 'Matrix cleaning', businessName: 'Matrix Co', description: 'A service used by the access matrix.',
      category: 'Cleaning', startingPriceCents: 5000, location: 'Decatur', availability: 'Weekdays'
    }
  })
  const quote = await prisma.serviceQuote.create({
    data: { serviceId: service.id, requesterId: counterpart.id, notes: 'Two rooms', address: `${tag} Private Street` }
  })

  const post = await prisma.communityPost.create({
    data: { authorId: owner.id, type: 'discussion', title: 'Matrix post', body: 'A post used by the access matrix.', neighborhood: 'Decatur' }
  })
  const event = await prisma.communityEvent.create({
    data: { organizerId: owner.id, title: 'Matrix event', dateLabel: 'Sat', timeLabel: '10 AM', startsAt: inDays(7), neighborhood: 'Decatur' }
  })
  const lostFound = await prisma.lostFoundItem.create({ data: { authorId: owner.id, kind: 'lost', item: 'Matrix keys', neighborhood: 'Decatur' } })
  const giveaway = await prisma.giveaway.create({ data: { authorId: owner.id, item: 'Matrix lamp', neighborhood: 'Decatur' } })

  const mission = await prisma.neighborhoodMission.create({
    data: {
      organizerId: owner.id, title: 'Matrix cleanup', description: 'A cleanup used by the access matrix only.', category: 'CLEANUP',
      status: 'PUBLISHED', publishedAt: new Date(), startAt: inDays(1), endAt: new Date(inDays(1).getTime() + 2 * HOUR),
      capacity: 5, confirmedCount: 1, meetingPoint: `gate-${tag} by the park`
    }
  })
  const participant = await prisma.missionParticipant.create({
    data: { missionId: mission.id, userId: counterpart.id, status: 'CONFIRMED', consentedAt: new Date() }
  })

  const savedSearch = await prisma.savedSearch.create({ data: { userId: owner.id, query: `search-${tag}`, filters: {} } })
  const alert = await prisma.savedSearchAlert.create({
    data: { savedSearchId: savedSearch.id, userId: owner.id, listingId: listing.id, dedupeKey: `matrix-alert-${tag}` }
  })
  const notification = await prisma.notification.create({
    data: { userId: owner.id, type: 'OFFER', title: `notice-${tag}`, dedupeKey: `matrix-notice-${tag}` }
  })
  const verification = await prisma.verificationRecord.create({
    data: { userId: owner.id, method: 'COMMUNITY_REFERENCE', statement: `statement-${tag}` }
  })
  const appeal = await prisma.moderationAppeal.create({
    data: { userId: owner.id, subjectType: 'REVIEW', subjectId: review.id, reason: `appeal-${tag} please look again` }
  })
  const report = await prisma.report.create({
    data: { reporterId: counterpart.id, targetType: 'LISTING', targetId: listing.id, reason: 'SPAM', details: `report-${tag}` }
  })
  const session = await prisma.refreshSession.create({
    data: { userId: owner.id, familyId: randomUUID(), tokenHash: `matrix-${tag}`, userAgent: `browser-${tag}`, expiresAt: inDays(7) }
  })

  return {
    owner, counterpart, outsider, unverified, moderator, category, listing, image, draft, listingOffer, request, requestOffer,
    dealRequest, dealOffer, conversation, message, transaction, review, borrow, window, extension, dispute, evidence, housing, job,
    application, service, quote, post, event, lostFound, giveaway, mission, participant, savedSearch, alert, notification,
    verification, appeal, report, session,
    /**
     * Text that only the people concerned (or staff) may ever receive. If any
     * of it is in a response to a stranger or an unrelated member, that
     * response leaks.
     */
    secrets: [
      owner.email, counterpart.email, `Private${tag}`, `secret-${tag}`, `dispute-${tag}`, `application-${tag}`, `${tag} Private Street`,
      `gate-${tag}`, `search-${tag}`, `notice-${tag}`, `statement-${tag}`, `appeal-${tag}`, `report-${tag}`, `browser-${tag}`,
      conversation.id, transaction.id, listingOffer.id, requestOffer.id, borrow.id, draft.id, 'argon2-test', 'passwordHash'
    ]
  }
}
