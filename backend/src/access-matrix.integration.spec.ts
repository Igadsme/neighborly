import type { INestApplication } from '@nestjs/common'
import { resetRateLimitsForTests } from './common/rate-limit'
import { NotificationDispatcher } from './notifications/notifications.module'
import { clearApplicationTables } from './common/testing/integration-global-setup'
import { AccessWorld, createAccessWorld, inDays, Persona } from './common/testing/access-world'
import { bearer, bootRealApi, TEST_PNG } from './common/testing/real-app'
import { createTestPrisma } from './common/testing/integration-fixtures'
import type { PrismaService } from './prisma/prisma.service'

/**
 * Every endpoint, as a stranger, an unverified member, an unrelated member,
 * the people involved, and a moderator.
 *
 * This boots the real application on a real database and reads the list of
 * routes from the running router, so an endpoint that is added without being
 * classified here fails the suite. "Refused" is not only a status code: the
 * whole database is compared before and after, so a request that answers 403
 * after writing something fails too.
 */
import { unsubscribeToken } from './notifications/email-unsubscribe'

type Access =
  /** Anyone, signed in or not. */
  | 'public'
  /** Anyone signed in, for themselves. */
  | 'member'
  /** As member, but only with a confirmed email address. */
  | 'verified'
  /** Only the people the row belongs to. */
  | 'involved'
  /** As involved, but only with a confirmed email address. */
  | 'involved-verified'
  /** Only staff. */
  | 'staff'
  /** Uses the sign-in cookie, not the token. */
  | 'cookie'

type Case = {
  access: Access
  path?: (w: AccessWorld) => string
  body?: (w: AccessWorld) => unknown
  /** Who the endpoint works for. Defaults to the owner, or a moderator for staff routes. */
  as?: Persona
  /** Moves the rows into the state in which the action is allowed. */
  prepare?: (w: AccessWorld) => Promise<unknown>
  /** What the allowed person gets, when it is not a 2xx. */
  allowed?: number[]
  /** What an unrelated person gets. 403 or 404 unless the endpoint says otherwise. */
  refused?: number[]
  /** A list that is filtered per person answers 200 with nothing in it. */
  outsiderSeesNothing?: boolean
  /** Uploads one small file. */
  upload?: boolean
}

let app: INestApplication
let prisma: PrismaService
let baseUrl = ''

const borrowState = (status: string, extra: object = {}) => (w: AccessWorld) =>
  prisma.borrowRequest.update({ where: { id: w.borrow.id }, data: { status: status as never, ...extra } })
const checkedOut = borrowState('CHECKED_OUT', { startAt: inDays(-1), checkedOutAt: inDays(-1) })
const missionState = (data: object) => (w: AccessWorld) => prisma.neighborhoodMission.update({ where: { id: w.mission.id }, data })
const participantState = (status: string, extra: object = {}) => (w: AccessWorld) =>
  prisma.missionParticipant.update({ where: { id: w.participant.id }, data: { status: status as never, ...extra } })
const attended = (status: string, verifiedAt: Date | null = null) => (w: AccessWorld) =>
  participantState(status, { attendanceMarkedAt: new Date(), attendanceMarkedById: w.owner.id, verifiedAt })(w)
const requestState = (status: string) => (w: AccessWorld) =>
  prisma.needRequest.update({ where: { id: w.request.id }, data: { status: status as never } })
const listingState = (data: object) => (w: AccessWorld) => prisma.listing.update({ where: { id: w.listing.id }, data })
const noDispute = (w: AccessWorld) => prisma.borrowDispute.deleteMany({ where: { borrowRequestId: w.borrow.id } })

const listing = (suffix = '') => (w: AccessWorld) => `/listings/${w.listing.id}${suffix}`
const item = (suffix = '') => (w: AccessWorld) => `/borrow/items/${w.listing.id}${suffix}`
const borrowing = (suffix = '') => (w: AccessWorld) => `/borrow/requests/${w.borrow.id}${suffix}`
const need = (suffix = '') => (w: AccessWorld) => `/requests/${w.request.id}${suffix}`
const mission = (suffix = '') => (w: AccessWorld) => `/missions/${w.mission.id}${suffix}`
const participant = (suffix: string) => (w: AccessWorld) => `/missions/${w.mission.id}/participants/${w.participant.id}${suffix}`

const newListing = (w: AccessWorld) => ({ categoryId: w.category.id, title: 'A new thing', description: 'A thing for the matrix.', priceCents: 100 })
const reason = () => ({ reason: 'A reason long enough' })
const text = (key: string) => () => ({ [key]: 'Changed by the matrix' })

const cases: Record<string, Case> = {
  // Health and reference data
  'GET /health': { access: 'public' },
  'GET /ready': { access: 'public' },
  'GET /categories': { access: 'public' },
  'GET /search': { access: 'public', path: () => '/search?q=bike' },
  'GET /neighborhoods': { access: 'public' },
  'GET /media/:kind/:ownerId/:file': { access: 'public', path: w => `/media/${w.image.objectKey}` },

  // Sign-in
  'POST /auth/register': {
    access: 'public',
    body: w => ({ email: `new-${w.category.slug}@example.com`, password: 'CorrectHorse42x', firstName: 'New', lastName: 'Person' })
  },
  'GET /auth/signup-config': { access: 'public' },
  'POST /auth/login': { access: 'public', body: () => ({ email: 'nobody@example.com', password: 'wrong' }), allowed: [401] },
  'POST /auth/verify-email': { access: 'public', body: () => ({ token: 'not-a-real-token-not-a-real-token' }), allowed: [400] },
  'POST /auth/forgot-password': { access: 'public', body: () => ({ email: 'nobody@example.com' }) },
  'POST /auth/reset-password': {
    access: 'public',
    body: () => ({ token: 'not-a-real-token-not-a-real-token', password: 'CorrectHorse42x' }),
    allowed: [400]
  },
  'POST /auth/refresh': { access: 'cookie' },
  'POST /auth/logout': { access: 'cookie' },
  'POST /auth/logout-all': { access: 'member' },
  'GET /auth/sessions': { access: 'member' },
  'DELETE /auth/sessions/:id': { access: 'involved', path: w => `/auth/sessions/${w.session.id}`, refused: [400] },
  'POST /auth/resend-verification': { access: 'member', as: 'unverified', body: () => ({}) },
  'POST /auth/change-password': {
    access: 'member',
    body: () => ({ currentPassword: 'wrong-password', password: 'CorrectHorse42x' }),
    allowed: [401]
  },

  // Listings
  'GET /listings': { access: 'public' },
  'GET /listings/neighborhoods': { access: 'public' },
  'GET /listings/storage-status': { access: 'public' },
  'GET /listings/:id': { access: 'public', path: listing() },
  'GET /listings/favorites': { access: 'member' },
  'GET /listings/saved-searches': { access: 'member' },
  'POST /listings/saved-searches': { access: 'member', body: () => ({ query: 'drill' }) },
  'PATCH /listings/saved-searches/:id': { access: 'involved', path: w => `/listings/saved-searches/${w.savedSearch.id}`, body: text('query') },
  'DELETE /listings/saved-searches/:id': { access: 'involved', path: w => `/listings/saved-searches/${w.savedSearch.id}` },
  'GET /listings/mine': { access: 'member' },
  'GET /listings/:id/manage': { access: 'involved', path: listing('/manage') },
  'POST /listings': { access: 'verified', body: newListing },
  'POST /listings/drafts': { access: 'member', body: w => ({ categoryId: w.category.id }) },
  'POST /listings/:id/publish': { access: 'involved-verified', path: w => `/listings/${w.draft.id}/publish` },
  'POST /listings/:id/pause': { access: 'involved', path: listing('/pause') },
  'POST /listings/:id/sold': { access: 'involved', path: listing('/sold') },
  'POST /listings/:id/restore': {
    access: 'involved-verified',
    path: listing('/restore'),
    prepare: listingState({ status: 'ARCHIVED', deletedAt: new Date() })
  },
  'PATCH /listings/:id': { access: 'involved', path: listing(), body: text('title') },
  'DELETE /listings/:id': { access: 'involved', path: listing() },
  'DELETE /listings/:id/permanent': { access: 'involved', path: w => `/listings/${w.draft.id}/permanent` },
  'POST /listings/:id/favorite': { access: 'member', path: listing('/favorite') },
  'POST /listings/:id/images': { access: 'involved-verified', path: listing('/images'), upload: true },
  'POST /listings/:id/images/attach': { access: 'involved', path: listing('/images/attach'), body: w => ({ imageIds: [w.image.id] }) },
  'POST /listings/:id/images/reorder': { access: 'involved', path: listing('/images/reorder'), body: w => ({ imageIds: [w.image.id] }) },
  'DELETE /listings/:id/images/:imageId': { access: 'involved', path: w => `/listings/${w.listing.id}/images/${w.image.id}` },

  // Offers on listings
  'GET /listing-offers': { access: 'member' },
  'GET /listings/:id/offers': { access: 'involved', path: listing('/offers'), outsiderSeesNothing: true },
  'POST /listings/:id/offers': { access: 'verified', as: 'outsider', path: listing('/offers'), body: () => ({ amountCents: 4500 }), prepare: listingState({ borrowable: false }) },
  'POST /listing-offers/:id/counter': {
    access: 'involved-verified',
    path: w => `/listing-offers/${w.listingOffer.id}/counter`,
    body: () => ({ amountCents: 4500 })
  },
  'POST /listing-offers/:id/accept': {
    access: 'involved-verified',
    path: w => `/listing-offers/${w.listingOffer.id}/accept`,
    body: () => ({ amountCents: 4000 })
  },
  'POST /listing-offers/:id/close': { access: 'involved', path: w => `/listing-offers/${w.listingOffer.id}/close` },

  // Requests and their offers
  'GET /requests': { access: 'public' },
  'GET /requests/:id': { access: 'public', path: need() },
  'GET /requests/offers': { access: 'member' },
  'GET /requests/mine': { access: 'member' },
  'GET /requests/:id/offers': { access: 'involved', path: need('/offers'), outsiderSeesNothing: true },
  'GET /requests/:id/status-history': { access: 'involved', path: need('/status-history') },
  'GET /requests/:id/matches': { access: 'involved', path: need('/matches') },
  'POST /requests': {
    access: 'verified',
    body: w => ({ categoryId: w.category.id, title: 'Need a thing', description: 'A thing for the matrix.', mode: 'BUY' })
  },
  'POST /requests/drafts': { access: 'member', body: w => ({ categoryId: w.category.id }) },
  'PATCH /requests/:id': { access: 'involved', path: need(), body: text('title') },
  'POST /requests/:id/photo': { access: 'involved-verified', path: need('/photo'), upload: true },
  'DELETE /requests/:id/photo': { access: 'involved', path: need('/photo') },
  'POST /requests/:id/status': { access: 'involved-verified', path: need('/status'), body: () => ({ status: 'PAUSED' }) },
  'POST /requests/:id/publish': { access: 'involved-verified', path: need('/publish'), prepare: requestState('DRAFT') },
  'POST /requests/:id/pause': { access: 'involved', path: need('/pause') },
  'POST /requests/:id/resume': { access: 'involved-verified', path: need('/resume'), prepare: requestState('PAUSED') },
  'POST /requests/:id/fulfill': { access: 'involved', path: need('/fulfill') },
  'POST /requests/:id/cancel': { access: 'involved', path: need('/cancel') },
  'POST /requests/:id/offers': { access: 'verified', as: 'outsider', path: need('/offers'), body: () => ({ message: 'I have one', amountCents: 100 }) },
  'GET /requests/offers/:offerId': { access: 'involved', path: w => `/requests/offers/${w.requestOffer.id}` },
  'PATCH /requests/offers/:offerId': {
    access: 'involved-verified',
    as: 'counterpart',
    path: w => `/requests/offers/${w.requestOffer.id}`,
    body: text('message')
  },
  'POST /requests/offers/:offerId/withdraw': { access: 'involved', as: 'counterpart', path: w => `/requests/offers/${w.requestOffer.id}/withdraw` },
  'POST /requests/offers/:offerId/counter': {
    access: 'involved-verified',
    path: w => `/requests/offers/${w.requestOffer.id}/counter`,
    body: () => ({ message: 'How about less?', amountCents: 1500 })
  },
  'POST /requests/:id/offers/:offerId/accept': {
    access: 'involved-verified',
    path: w => `/requests/${w.request.id}/offers/${w.requestOffer.id}/accept`,
    body: () => ({ expectedAmountCents: 2000 })
  },
  'POST /requests/:id/offers/:offerId/reject': { access: 'involved', path: w => `/requests/${w.request.id}/offers/${w.requestOffer.id}/reject` },

  // Messages and exchanges
  'GET /conversations': { access: 'member' },
  'POST /conversations': { access: 'verified', as: 'outsider', body: w => ({ participantId: w.owner.id, body: 'Hello there' }) },
  'GET /conversations/:id/messages': { access: 'involved', path: w => `/conversations/${w.conversation.id}/messages` },
  'GET /conversations/:id/messages/more': { access: 'involved', path: w => `/conversations/${w.conversation.id}/messages/more` },
  'POST /conversations/:id/messages': {
    access: 'involved-verified',
    path: w => `/conversations/${w.conversation.id}/messages`,
    body: () => ({ body: 'Hello again' })
  },
  'GET /conversations/unread': { access: 'member' },
  'PATCH /conversations/:id/read': { access: 'involved', path: w => `/conversations/${w.conversation.id}/read` },
  'GET /transactions': { access: 'member' },
  'GET /transactions/disputes': { access: 'staff' },
  'PATCH /transactions/:id/status': {
    access: 'involved',
    path: w => `/transactions/${w.transaction.id}/status`,
    body: () => ({ status: 'SCHEDULED', startsAt: inDays(2).toISOString() })
  },
  'PATCH /transactions/:id/appointment': {
    access: 'involved',
    path: w => `/transactions/${w.transaction.id}/appointment`,
    body: () => ({ startsAt: inDays(3).toISOString() }),
    prepare: w =>
      prisma.transaction.update({
        where: { id: w.transaction.id },
        data: { status: 'SCHEDULED', appointments: { create: { startsAt: inDays(2) } } }
      })
  },

  // Borrowing
  'GET /borrow/items': { access: 'public' },
  'GET /borrow/items/:listingId': { access: 'public', path: item() },
  'GET /borrow/items/:listingId/availability': { access: 'public', path: item('/availability') },
  'GET /borrow/items/mine': { access: 'member' },
  'POST /borrow/items': { access: 'verified', body: w => ({ ...newListing(w), priceCents: undefined, usageInstructions: 'Be careful' }) },
  'PATCH /borrow/items/:listingId': { access: 'involved', path: item(), body: text('title') },
  'POST /borrow/items/:listingId/publish': { access: 'involved-verified', path: item('/publish'), prepare: listingState({ status: 'DRAFT' }) },
  'POST /borrow/items/:listingId/unpublish': { access: 'involved', path: item('/unpublish') },
  'POST /borrow/items/:listingId/archive': { access: 'involved', path: item('/archive') },
  'POST /borrow/items/:listingId/availability': {
    access: 'involved',
    path: item('/availability'),
    body: () => ({ kind: 'UNAVAILABLE', startsAt: inDays(30).toISOString(), endsAt: inDays(31).toISOString() })
  },
  'DELETE /borrow/items/:listingId/availability/:windowId': {
    access: 'involved',
    path: w => `/borrow/items/${w.listing.id}/availability/${w.window.id}`
  },
  'GET /borrow/requests': { access: 'member' },
  'GET /borrow/requests/:requestId': { access: 'involved', path: borrowing() },
  'POST /borrow/items/:listingId/requests': {
    access: 'verified',
    as: 'outsider',
    path: item('/requests'),
    body: () => ({ startAt: inDays(10).toISOString(), endAt: inDays(12).toISOString() })
  },
  'PATCH /borrow/requests/:requestId': { access: 'involved', as: 'counterpart', path: borrowing(), body: text('message') },
  'POST /borrow/requests/:requestId/approve': { access: 'involved', path: borrowing('/approve'), body: () => ({}) },
  'POST /borrow/requests/:requestId/decline': { access: 'involved', path: borrowing('/decline'), body: () => ({}) },
  'POST /borrow/requests/:requestId/cancel': { access: 'involved', as: 'counterpart', path: borrowing('/cancel') },
  'POST /borrow/requests/:requestId/pickup': {
    access: 'involved',
    path: borrowing('/pickup'),
    body: () => ({ scheduledAt: inDays(2).toISOString() }),
    prepare: borrowState('APPROVED')
  },
  'POST /borrow/requests/:requestId/pickup/confirm': {
    access: 'involved',
    path: borrowing('/pickup/confirm'),
    body: () => ({}),
    prepare: borrowState('APPROVED')
  },
  'POST /borrow/requests/:requestId/pickup/cancel': {
    access: 'involved',
    path: borrowing('/pickup/cancel'),
    prepare: async w => {
      await borrowState('PICKUP_SCHEDULED')(w)
      await prisma.borrowHandoff.create({ data: { borrowRequestId: w.borrow.id, kind: 'PICKUP', scheduledAt: inDays(2) } })
    }
  },
  'POST /borrow/requests/:requestId/return': {
    access: 'involved',
    as: 'counterpart',
    path: borrowing('/return'),
    body: () => ({}),
    prepare: checkedOut
  },
  'POST /borrow/requests/:requestId/return/confirm': { access: 'involved', path: borrowing('/return/confirm'), body: () => ({}), prepare: checkedOut },
  'POST /borrow/requests/:requestId/complete': { access: 'involved', path: borrowing('/complete'), prepare: borrowState('RETURNED') },
  'POST /borrow/requests/:requestId/condition': {
    access: 'involved',
    path: borrowing('/condition'),
    body: () => ({ phase: 'BEFORE', condition: 'good' })
  },
  'POST /borrow/requests/:requestId/extensions': {
    access: 'involved',
    as: 'counterpart',
    path: borrowing('/extensions'),
    body: () => ({ requestedEndAt: inDays(6).toISOString() }),
    prepare: async w => {
      await prisma.borrowExtension.deleteMany({ where: { borrowRequestId: w.borrow.id } })
      await checkedOut(w)
    }
  },
  'POST /borrow/extensions/:extensionId/approve': {
    access: 'involved',
    path: w => `/borrow/extensions/${w.extension.id}/approve`,
    body: () => ({}),
    prepare: checkedOut
  },
  'POST /borrow/extensions/:extensionId/reject': {
    access: 'involved',
    path: w => `/borrow/extensions/${w.extension.id}/reject`,
    body: () => ({}),
    prepare: checkedOut
  },
  'GET /borrow/disputes': { access: 'member' },
  'GET /borrow/disputes/staff': { access: 'staff' },
  'GET /borrow/disputes/:disputeId': { access: 'involved', path: w => `/borrow/disputes/${w.dispute.id}` },
  'POST /borrow/requests/:requestId/disputes': {
    access: 'involved',
    path: borrowing('/disputes'),
    body: () => ({ reason: 'DAMAGE', summary: 'It came back scratched' }),
    prepare: async w => {
      await noDispute(w)
      await checkedOut(w)
    }
  },
  'POST /borrow/disputes/:disputeId/review': {
    access: 'staff',
    path: w => `/borrow/disputes/${w.dispute.id}/review`,
    body: () => ({ status: 'UNDER_REVIEW' }),
    prepare: borrowState('DISPUTED')
  },
  'GET /borrow/disputes/:disputeId/evidence': { access: 'involved', path: w => `/borrow/disputes/${w.dispute.id}/evidence` },
  'POST /borrow/disputes/:disputeId/evidence': { access: 'involved', path: w => `/borrow/disputes/${w.dispute.id}/evidence`, upload: true },
  'GET /borrow/evidence/:evidenceId/file': { access: 'involved', path: w => `/borrow/evidence/${w.evidence.id}/file` },

  // Homes, jobs, services
  'GET /housing': { access: 'public' },
  'GET /housing/:id': { access: 'public', path: w => `/housing/${w.housing.id}` },
  'GET /housing/saved': { access: 'member' },
  'POST /housing/:id/save': { access: 'member', path: w => `/housing/${w.housing.id}/save` },
  'POST /housing': {
    access: 'verified',
    body: () => ({
      title: 'A flat', description: 'A flat for the matrix.', type: 'Apartment', listingType: 'rent', priceCents: 100, beds: 1, baths: 1, neighborhood: 'Decatur'
    })
  },
  'PATCH /housing/:id': { access: 'involved', path: w => `/housing/${w.housing.id}`, body: text('title') },
  'DELETE /housing/:id': { access: 'involved', path: w => `/housing/${w.housing.id}` },
  'POST /housing/:id/photos': { access: 'involved-verified', path: w => `/housing/${w.housing.id}/photos`, upload: true },
  'DELETE /housing/:id/photos/:imageId': {
    access: 'involved',
    // The photo takes the home's id, so each world has its own.
    prepare: w => prisma.housingImage.create({ data: { id: w.housing.id, housingId: w.housing.id, objectKey: 'photo-matrix' } }),
    path: w => `/housing/${w.housing.id}/photos/${w.housing.id}`
  },
  'GET /jobs': { access: 'public' },
  'GET /jobs/:id': { access: 'public', path: w => `/jobs/${w.job.id}` },
  'GET /jobs/saved': { access: 'member' },
  'GET /jobs/applications': { access: 'member' },
  'GET /jobs/mine': { access: 'member' },
  'GET /jobs/:id/applications': { access: 'involved', path: w => `/jobs/${w.job.id}/applications` },
  'POST /jobs': {
    access: 'verified',
    body: () => ({
      title: 'A job', company: 'Matrix', description: 'A job for the matrix.', type: 'Part-time', level: 'Entry', salary: '$20', location: 'Decatur', remote: 'On-site'
    })
  },
  'POST /jobs/:id/apply': { access: 'verified', as: 'outsider', path: w => `/jobs/${w.job.id}/apply`, body: () => ({ message: 'Hello' }) },
  'POST /jobs/:id/save': { access: 'member', path: w => `/jobs/${w.job.id}/save` },
  'PATCH /jobs/:id': { access: 'involved', path: w => `/jobs/${w.job.id}`, body: text('title') },
  'DELETE /jobs/:id': { access: 'involved', path: w => `/jobs/${w.job.id}` },
  'GET /services': { access: 'public' },
  'GET /services/category-counts': { access: 'public' },
  'GET /services/:id': { access: 'public', path: w => `/services/${w.service.id}` },
  'GET /services/quotes/mine': { access: 'member' },
  'GET /services/mine': { access: 'member' },
  'GET /services/saved': { access: 'member' },
  'POST /services/:id/save': { access: 'member', path: w => `/services/${w.service.id}/save` },
  'GET /services/:id/quotes': { access: 'involved', path: w => `/services/${w.service.id}/quotes` },
  'POST /services': {
    access: 'verified',
    body: () => ({
      title: 'A service', businessName: 'Matrix', description: 'A service for the matrix.', category: 'Cleaning', startingPriceCents: 100, location: 'Decatur', availability: 'Weekdays'
    })
  },
  'POST /services/quotes/:id/accept': { access: 'involved-verified', path: w => `/services/quotes/${w.quote.id}/accept`, body: () => ({ priceCents: 100 }) },
  'POST /services/quotes/:id/decline': { access: 'involved', path: w => `/services/quotes/${w.quote.id}/decline` },
  'POST /services/:id/quotes': { access: 'verified', as: 'outsider', path: w => `/services/${w.service.id}/quotes`, body: () => ({ notes: 'Two rooms' }) },
  'PATCH /services/:id': { access: 'involved', path: w => `/services/${w.service.id}`, body: text('title') },
  'POST /services/:id/photo': { access: 'involved-verified', path: w => `/services/${w.service.id}/photo`, upload: true },
  'DELETE /services/:id/photo': { access: 'involved', path: w => `/services/${w.service.id}/photo` },
  'DELETE /services/:id': { access: 'involved', path: w => `/services/${w.service.id}` },

  // Community
  'GET /community/summary': { access: 'public' },
  'GET /community/posts': { access: 'public' },
  'GET /community/posts/:id': { access: 'public', path: w => `/community/posts/${w.post.id}` },
  'GET /community/posts/:id/comments': { access: 'public', path: w => `/community/posts/${w.post.id}/comments` },
  'GET /community/reactions/mine': { access: 'member' },
  'POST /community/posts': {
    access: 'verified',
    body: () => ({ type: 'discussion', title: 'A post', body: 'A post for the matrix.', neighborhood: 'Decatur' })
  },
  'PATCH /community/posts/:id': { access: 'involved', path: w => `/community/posts/${w.post.id}`, body: text('title') },
  'DELETE /community/posts/:id': { access: 'involved', path: w => `/community/posts/${w.post.id}` },
  'POST /community/posts/:id/reactions': { access: 'verified', path: w => `/community/posts/${w.post.id}/reactions`, body: () => ({ emoji: '👍' }) },
  'POST /community/posts/:id/comments': { access: 'verified', path: w => `/community/posts/${w.post.id}/comments`, body: () => ({ body: 'Nice' }) },
  'GET /community/events': { access: 'public' },
  'GET /community/events/:id': { access: 'public', path: w => `/community/events/${w.event.id}` },
  'GET /community/events/attending': { access: 'member' },
  'POST /community/events': {
    access: 'verified',
    body: () => ({ title: 'An event', neighborhood: 'Decatur', dateLabel: 'Sat', timeLabel: '10 AM', startsAt: inDays(5).toISOString() })
  },
  'PATCH /community/events/:id': { access: 'involved', path: w => `/community/events/${w.event.id}`, body: text('title') },
  'DELETE /community/events/:id': { access: 'involved', path: w => `/community/events/${w.event.id}` },
  'POST /community/events/:id/rsvp': { access: 'verified', as: 'outsider', path: w => `/community/events/${w.event.id}/rsvp` },
  'GET /community/lost-found': { access: 'public' },
  'GET /community/lost-found/:id': { access: 'public', path: w => `/community/lost-found/${w.lostFound.id}` },
  'POST /community/lost-found': { access: 'verified', body: () => ({ type: 'lost', item: 'Matrix hat', neighborhood: 'Decatur' }) },
  'PATCH /community/lost-found/:id': { access: 'involved', path: w => `/community/lost-found/${w.lostFound.id}`, body: text('item') },
  'DELETE /community/lost-found/:id': { access: 'involved', path: w => `/community/lost-found/${w.lostFound.id}` },
  'GET /community/giveaways': { access: 'public' },
  'GET /community/giveaways/mine': { access: 'member' },
  'GET /community/giveaways/claimed': { access: 'member' },
  'GET /community/giveaways/:id': { access: 'public', path: w => `/community/giveaways/${w.giveaway.id}` },
  'POST /community/giveaways': { access: 'verified', body: () => ({ item: 'Matrix chair', neighborhood: 'Decatur' }) },
  'PATCH /community/giveaways/:id': { access: 'involved', path: w => `/community/giveaways/${w.giveaway.id}`, body: text('item') },
  'DELETE /community/giveaways/:id': { access: 'involved', path: w => `/community/giveaways/${w.giveaway.id}` },
  'POST /community/giveaways/:id/claim': { access: 'verified', as: 'outsider', path: w => `/community/giveaways/${w.giveaway.id}/claim` },

  // Missions
  'GET /missions': { access: 'public' },
  'GET /missions/badges': { access: 'public' },
  'GET /missions/:missionId': { access: 'public', path: mission() },
  'GET /missions/contributions': { access: 'member' },
  'GET /missions/organizer': { access: 'member' },
  'GET /missions/joined': { access: 'member' },
  'GET /missions/staff/queue': { access: 'staff' },
  'POST /missions': {
    access: 'verified',
    body: () => ({
      title: 'A mission', description: 'A mission for the access matrix.', category: 'CLEANUP', capacity: 5,
      startAt: inDays(3).toISOString(), endAt: inDays(4).toISOString()
    })
  },
  'PATCH /missions/:missionId': { access: 'involved', path: mission(), body: text('title') },
  'POST /missions/:missionId/status': { access: 'involved-verified', path: mission('/status'), body: () => ({ status: 'CANCELLED' }) },
  'POST /missions/:missionId/join': { access: 'verified', as: 'outsider', path: mission('/join') },
  'POST /missions/:missionId/leave': { access: 'involved', as: 'counterpart', path: mission('/leave') },
  'POST /missions/:missionId/check-in': {
    access: 'involved',
    as: 'counterpart',
    path: mission('/check-in'),
    prepare: missionState({ startAt: new Date(Date.now() - 60_000) })
  },
  'GET /missions/:missionId/participants': { access: 'involved', path: mission('/participants') },
  'POST /missions/:missionId/participants/:participantId/approve': {
    access: 'involved',
    path: participant('/approve'),
    prepare: async w => {
      await participantState('WAITLISTED')(w)
      await missionState({ confirmedCount: 0 })(w)
    }
  },
  'POST /missions/:missionId/participants/:participantId/attendance': {
    access: 'involved',
    path: participant('/attendance'),
    prepare: participantState('CHECKED_IN')
  },
  'POST /missions/:missionId/participants/:participantId/attendance-staff': {
    access: 'staff',
    path: participant('/attendance-staff'),
    prepare: participantState('CHECKED_IN')
  },
  'POST /missions/:missionId/complete': { access: 'involved', path: mission('/complete'), prepare: attended('ATTENDED') },
  'POST /missions/:missionId/complete-staff': { access: 'staff', path: mission('/complete-staff'), prepare: attended('ATTENDED') },
  'POST /missions/:missionId/participants/:participantId/revoke': {
    access: 'involved',
    path: participant('/revoke'),
    body: reason,
    prepare: attended('VERIFIED', new Date())
  },
  'POST /missions/:missionId/participants/:participantId/revoke-staff': {
    access: 'staff',
    path: participant('/revoke-staff'),
    body: reason,
    prepare: attended('VERIFIED', new Date())
  },
  'POST /missions/:missionId/report': { access: 'member', as: 'outsider', path: mission('/report'), body: () => ({ reportReason: 'PRIVATE_LOCATION' }) },
  'POST /missions/staff/:missionId/moderate': { access: 'staff', path: w => `/missions/staff/${w.mission.id}/moderate`, body: () => ({ action: 'hide' }) },
  'POST /missions/staff/:missionId/staff-verification': {
    access: 'staff',
    path: w => `/missions/staff/${w.mission.id}/staff-verification`,
    body: () => ({ required: true })
  },
  'POST /missions/staff/reminders/run': { access: 'staff' },

  // Notifications
  'GET /notifications': { access: 'member' },
  'GET /notifications/unread-count': { access: 'member' },
  'PATCH /notifications/:id/read': { access: 'involved', path: w => `/notifications/${w.notification.id}/read` },
  'PATCH /notifications/read-all': { access: 'member' },
  'GET /notifications/preferences': { access: 'member' },
  'PATCH /notifications/preferences': { access: 'member', body: () => ({ messages: false }) },
  'GET /notifications/saved-search-alerts': { access: 'member' },
  'PATCH /notifications/saved-search-alerts/:id/read': { access: 'involved', path: w => `/notifications/saved-search-alerts/${w.alert.id}/read` },

  // Passport and reviews
  'GET /passport/members/:userId': { access: 'public', path: w => `/passport/members/${w.owner.id}` },
  'GET /passport/leaderboard': { access: 'public' },
  'GET /passport/privacy': { access: 'member' },
  'PATCH /passport/privacy': { access: 'member', body: () => ({ showCity: false }) },
  'GET /passport/me': { access: 'member' },
  'PATCH /passport/me': { access: 'member', body: () => ({ bio: 'Hello' }) },
  'GET /passport/me/audit': { access: 'member' },
  'GET /passport/me/verifications': { access: 'member' },
  'POST /passport/verifications': { access: 'member', body: () => ({ method: 'VERIFIED_ACTIVITY', statement: 'Please check' }) },
  'GET /passport/me/appeals': { access: 'member' },
  'POST /passport/appeals': {
    access: 'involved',
    body: w => ({ subjectType: 'VERIFICATION', subjectId: w.verification.id, reason: 'Please look at this again' }),
    prepare: w => prisma.verificationRecord.update({ where: { id: w.verification.id }, data: { status: 'REJECTED' } })
  },
  'GET /passport/staff/verifications': { access: 'staff' },

  // Private beta invites (milestone 19)
  'GET /staff/invites': { access: 'staff' },
  'POST /staff/invites': { access: 'staff', body: () => ({ label: 'Matrix invite', maxUses: 2 }) },
  'POST /staff/invites/:id/revoke': {
    access: 'staff',
    path: w => `/staff/invites/${w.category.id}/revoke`,
    prepare: w => prisma.betaInvite.create({ data: { id: w.category.id, codeHash: `matrix-${w.category.id}`, label: 'Matrix' } })
  },

  // Email links that work without signing in (milestone 18)
  'POST /email/unsubscribe': {
    access: 'public',
    path: w => `/email/unsubscribe?u=${w.owner.id}&t=${unsubscribeToken(w.owner.id)}`
  },
  'POST /passport/staff/verifications/:recordId': {
    access: 'staff',
    path: w => `/passport/staff/verifications/${w.verification.id}`,
    body: () => ({ status: 'APPROVED' })
  },
  'GET /passport/staff/reviews': { access: 'staff' },
  'POST /passport/staff/reviews/:reviewId/hide': { access: 'staff', path: w => `/passport/staff/reviews/${w.review.id}/hide`, body: reason },
  'POST /passport/staff/reviews/:reviewId/restore': {
    access: 'staff',
    path: w => `/passport/staff/reviews/${w.review.id}/restore`,
    body: reason,
    prepare: w => prisma.review.update({ where: { id: w.review.id }, data: { status: 'HIDDEN', hiddenAt: new Date() } })
  },
  'GET /passport/staff/appeals': { access: 'staff' },
  'POST /passport/staff/appeals/:appealId': {
    access: 'staff',
    path: w => `/passport/staff/appeals/${w.appeal.id}`,
    body: () => ({ status: 'RESOLVED', resolution: 'Looked at again' })
  },
  'POST /passport/staff/reviews/publish-due': { access: 'staff' },
  'GET /reviews/subjects/:subjectId': { access: 'public', path: w => `/reviews/subjects/${w.owner.id}` },
  'GET /reviews/mine': { access: 'member' },
  'GET /reviews/reviewable': { access: 'member' },
  'GET /reviews/:reviewId': {
    access: 'involved',
    as: 'counterpart',
    path: w => `/reviews/${w.review.id}`,
    prepare: w => prisma.review.update({ where: { id: w.review.id }, data: { status: 'PENDING', publishedAt: null } })
  },
  'POST /reviews': {
    access: 'involved-verified',
    body: w => ({ transactionId: w.transaction.id, subjectId: w.counterpart.id, rating: 5, body: 'Kind and on time, thanks.' }),
    prepare: w => prisma.transaction.update({ where: { id: w.transaction.id }, data: { status: 'COMPLETED' } })
  },
  'PATCH /reviews/:reviewId': { access: 'involved', as: 'counterpart', path: w => `/reviews/${w.review.id}`, body: () => ({ rating: 5 }) },
  'POST /reviews/:reviewId/report': { access: 'member', as: 'outsider', path: w => `/reviews/${w.review.id}/report`, body: () => ({ reason: 'SPAM' }) },

  // Safety and moderation
  'POST /safety/reports': { access: 'member', as: 'outsider', body: w => ({ targetType: 'LISTING', targetId: w.listing.id, reason: 'SCAM' }) },
  'GET /safety/reports': { access: 'member' },
  'GET /safety/blocks': { access: 'member' },
  'POST /safety/blocks': { access: 'member', as: 'outsider', body: w => ({ userId: w.owner.id }) },
  'DELETE /safety/blocks/:userId': {
    access: 'member',
    path: w => `/safety/blocks/${w.outsider.id}`,
    prepare: w => prisma.blockedUser.create({ data: { blockerId: w.owner.id, blockedId: w.outsider.id } })
  },
  'GET /moderation/reports': { access: 'staff' },
  'GET /moderation/reports/:id': { access: 'staff', path: w => `/moderation/reports/${w.report.id}` },
  'POST /moderation/reports/:id/actions': { access: 'staff', path: w => `/moderation/reports/${w.report.id}/actions`, body: () => ({ kind: 'HIDE' }) },

  // People and accounts
  'GET /users/:id/profile': { access: 'public', path: w => `/users/${w.owner.id}/profile` },
  'GET /users/:id/reviews': { access: 'public', path: w => `/users/${w.owner.id}/reviews` },
  'GET /users/me': { access: 'member' },
  'GET /users/me/following': { access: 'member' },
  'GET /users/me/suggested-neighbors': { access: 'member' },
  'POST /users/:id/follow': { access: 'member', path: w => `/users/${w.counterpart.id}/follow` },
  'DELETE /users/:id/follow': { access: 'member', path: w => `/users/${w.counterpart.id}/follow` },
  'PATCH /users/me/onboarding': { access: 'member', body: () => ({ neighborhood: 'Decatur' }) },
  'GET /users/me/status': { access: 'member' },
  'PATCH /users/me/profile': { access: 'member', body: () => ({ bio: 'Hello' }) },
  'POST /users/me/avatar': { access: 'member', upload: true },
  'DELETE /users/me/avatar': { access: 'member' },
  'PATCH /users/me/privacy': { access: 'member', body: () => ({ messages: false }) },
  'POST /users/me/email': { access: 'member', body: () => ({ email: 'new-address@example.com', currentPassword: 'wrong' }), allowed: [401] },
  'DELETE /users/me/email/pending': { access: 'member' },
  'GET /users/me/sessions': { access: 'member' },
  'DELETE /users/me/sessions/:id': { access: 'involved', path: w => `/users/me/sessions/${w.session.id}`, refused: [400] },
  'POST /users/me/sessions/revoke-all': { access: 'member' },
  'DELETE /users/me': { access: 'member', body: () => ({ password: 'wrong', confirm: 'DELETE' }), allowed: [401] }
}

const entries = Object.entries(cases)
const ofAccess = (...kinds: Access[]) => entries.filter(([, entry]) => kinds.includes(entry.access))
const needsToken = ofAccess('member', 'verified', 'involved', 'involved-verified', 'staff')

function mountedRoutes(): string[] {
  type Layer = { route?: { path: string; methods: Record<string, boolean> } }
  const router = (app.getHttpAdapter().getInstance() as { router: { stack: Layer[] } }).router
  return router.stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).map(method => `${method.toUpperCase()} ${route.path.replace(/^\/api\/v1/, '')}`) : []
  )
}

/** One fingerprint of every row in the database. */
async function fingerprint(): Promise<string[]> {
  const tables = await prisma.$queryRaw<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'spatial_ref_sys') ORDER BY 1`
  const parts = tables.map(
    ({ name }) => `SELECT '${name}' AS name, md5(coalesce(string_agg(md5(t::text), '' ORDER BY md5(t::text)), '')) AS hash FROM "${name}" t`
  )
  const rows = await prisma.$queryRawUnsafe<{ name: string; hash: string }[]>(parts.join(' UNION ALL ') + ' ORDER BY 1')
  return rows.map(row => `${row.name}:${row.hash}`)
}

async function send(route: string, entry: Case, world: AccessWorld, as?: Persona) {
  resetRateLimitsForTests()
  const [method, template] = route.split(' ')
  const headers: Record<string, string> = {}
  if (as) headers.authorization = await bearer(app, world[as])
  let body: string | FormData | undefined
  if (entry.upload) {
    body = new FormData()
    body.set('file', new Blob([TEST_PNG], { type: 'image/png' }), 'photo.png')
  } else if (entry.body) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(entry.body(world))
  }
  const response = await fetch(`${baseUrl}/api/v1${entry.path?.(world) ?? template}`, { method, headers, body })
  return { status: response.status, text: await response.text() }
}

const leaks = (world: AccessWorld, text: string) => world.secrets.filter(secret => text.includes(secret))

describe('who can use each endpoint', () => {
  const clear = () => clearApplicationTables(process.env.NEIGHBORLY_TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? '')

  beforeAll(async () => {
    // The API sweeps its queues once as it starts. With nothing left from an
    // earlier spec to work on, that is over before the first comparison.
    await clear()
    ;({ app, baseUrl } = await bootRealApi())
    await app.get(NotificationDispatcher).tick()
    prisma = createTestPrisma()
    await prisma.$connect()
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await prisma?.$disconnect()
    // Hundreds of open disputes and appeals would fill the first page of every
    // staff queue that later specs look at.
    await clear()
  }, 30_000)

  it('covers every route the application serves, and no others', () => {
    expect(mountedRoutes().sort()).toEqual(Object.keys(cases).sort())
  })

  describe('a stranger', () => {
    it.each(needsToken)('is refused by %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const before = await fingerprint()
      const { status, text } = await send(route, entry, world)
      expect({ status, leaks: leaks(world, text) }).toEqual({ status: 401, leaks: [] })
      expect(await fingerprint()).toEqual(before)
    })

    it.each(ofAccess('public'))('can use %s and learns nothing private', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const { status, text } = await send(route, entry, world)
      expect(entry.allowed ?? [200, 201, 202, 204]).toContain(status)
      expect(leaks(world, text)).toEqual([])
    })

    it.each(ofAccess('cookie'))('cannot use %s without the sign-in cookie', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      const { status } = await send(route, entry, world)
      expect([401, 403]).toContain(status)
    })
  })

  describe('a member who has not confirmed their email', () => {
    it.each(ofAccess('verified', 'involved-verified'))('is refused by %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      // The person the endpoint would otherwise work for, minus the confirmation.
      const persona = entry.as ?? 'owner'
      await prisma.user.update({ where: { id: world[persona].id }, data: { emailVerifiedAt: null } })
      const before = await fingerprint()
      const { status, text } = await send(route, entry, world, persona)
      expect({ status, code: JSON.parse(text).code }).toEqual({ status: 403, code: 'EMAIL_NOT_VERIFIED' })
      expect(await fingerprint()).toEqual(before)
    })
  })

  describe('an unrelated member', () => {
    it.each(ofAccess('involved', 'involved-verified', 'staff'))('is refused by %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const before = await fingerprint()
      const { status, text } = await send(route, entry, world, 'outsider')
      expect(entry.outsiderSeesNothing ? [200] : (entry.refused ?? [403, 404])).toContain(status)
      expect(leaks(world, text)).toEqual([])
      expect(await fingerprint()).toEqual(before)
    })

    it.each(ofAccess('public', 'member').filter(([route]) => route.startsWith('GET ')))('gets nothing private from %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const { status, text } = await send(route, entry, world, 'outsider')
      expect(status).toBe(200)
      expect(leaks(world, text)).toEqual([])
    })
  })

  describe('the person it is for', () => {
    it.each(needsToken)('can use %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const { status, text } = await send(route, entry, world, entry.as ?? (entry.access === 'staff' ? 'moderator' : 'owner'))
      if (!(entry.allowed ?? [200, 201, 202, 204]).includes(status)) throw new Error(`${route} answered ${status}: ${text.slice(0, 300)}`)
    })
  })

  describe('the owner', () => {
    it.each(ofAccess('staff'))('has no staff powers through %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const before = await fingerprint()
      const { status } = await send(route, entry, world, 'owner')
      expect(status).toBe(403)
      expect(await fingerprint()).toEqual(before)
    })
  })

  describe('a moderator', () => {
    // Staff read disputes to decide them, and can attach what they were sent. Everything else stays private to the people in it.
    const staffMayAlso = [
      'GET /borrow/disputes/:disputeId',
      'GET /borrow/disputes/:disputeId/evidence',
      'POST /borrow/disputes/:disputeId/evidence',
      'GET /borrow/evidence/:evidenceId/file',
      'GET /missions/:missionId/participants',
      'GET /reviews/:reviewId'
    ]
    it.each(ofAccess('involved', 'involved-verified').filter(([route]) => !staffMayAlso.includes(route)))(
      'does not get the owner\'s powers through %s',
      async (route, entry) => {
        const world = await createAccessWorld(prisma)
        await entry.prepare?.(world)
        const before = await fingerprint()
        const { status, text } = await send(route, entry, world, 'moderator')
        expect(entry.outsiderSeesNothing ? [200] : (entry.refused ?? [403, 404])).toContain(status)
        expect(leaks(world, text)).toEqual([])
        expect(await fingerprint()).toEqual(before)
      }
    )
  })

  describe('a suspended member', () => {
    it.each(needsToken)('is refused by %s', async (route, entry) => {
      const world = await createAccessWorld(prisma)
      await entry.prepare?.(world)
      const persona = entry.as ?? (entry.access === 'staff' ? 'moderator' : 'owner')
      await prisma.user.update({ where: { id: world[persona].id }, data: { status: 'SUSPENDED' } })
      const { status } = await send(route, entry, world, persona)
      expect(status).toBe(401)
    })
  })
})
