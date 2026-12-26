import type { INestApplication } from '@nestjs/common'
import { resetRateLimitsForTests } from './common/rate-limit'
import { AccessWorld, createAccessWorld, inDays, Persona } from './common/testing/access-world'
import { createTestPrisma } from './common/testing/integration-fixtures'
import { bearer, bootRealApi } from './common/testing/real-app'
import type { PrismaService } from './prisma/prisma.service'

/** One test for each defect the milestone 17 review confirmed, over real HTTP. */
describe('defects found by the milestone 17 review', () => {
  let app: INestApplication
  let prisma: PrismaService
  let baseUrl = ''
  let w: AccessWorld

  beforeAll(async () => {
    ;({ app, baseUrl } = await bootRealApi())
    prisma = createTestPrisma()
    await prisma.$connect()
  }, 60_000)

  afterAll(async () => {
    await app?.close()
    await prisma?.$disconnect()
  }, 30_000)

  beforeEach(async () => {
    w = await createAccessWorld(prisma)
  })

  async function call(as: Persona | null, method: string, path: string, body?: unknown) {
    resetRateLimitsForTests()
    const response = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers: {
        ...(as ? { authorization: await bearer(app, w[as]) } : {}),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    })
    const text = await response.text()
    return { status: response.status, text, json: response.headers.get('content-type')?.includes('json') && text ? JSON.parse(text) : null }
  }

  describe('a listing that a moderator took down', () => {
    beforeEach(async () => {
      expect((await call('moderator', 'POST', `/moderation/reports/${w.report.id}/actions`, { kind: 'HIDE' })).status).toBe(201)
    })

    it.each(['publish', 'restore'])('cannot be put back by its seller with %s', async action => {
      expect((await call('owner', 'POST', `/listings/${w.listing.id}/${action}`)).status).toBe(403)
      expect((await call(null, 'GET', `/listings/${w.listing.id}`)).status).toBe(404)
    })

    it('stops serving its photos to people who kept the link', async () => {
      expect((await call(null, 'GET', `/media/${w.image.objectKey}`)).status).toBe(404)
    })
  })

  describe('missions', () => {
    it.each(['DRAFT', 'ARCHIVED'] as const)('does not list a %s mission to other people', async status => {
      await prisma.neighborhoodMission.update({ where: { id: w.mission.id }, data: { status } })
      for (const persona of [null, 'outsider'] as const) {
        const { status: code, text } = await call(persona, 'GET', `/missions?status=${status}&organizerId=${w.owner.id}`)
        expect(code).toBe(200)
        expect(text).not.toContain(w.mission.id)
      }
    })

    it('records a report, once, where moderators can see it', async () => {
      const body = { reportReason: 'PRIVATE_LOCATION', details: 'It is someone’s home' }
      expect((await call('outsider', 'POST', `/missions/${w.mission.id}/report`, body)).status).toBeLessThan(300)
      expect(await prisma.report.count({ where: { targetType: 'MISSION', targetId: w.mission.id } })).toBe(1)
      expect((await call('moderator', 'GET', '/missions/staff/queue')).text).toContain(w.mission.id)
    })

    it('lets a moderator hide a mission and put it back as it was', async () => {
      const moderate = (action: string) => call('moderator', 'POST', `/missions/staff/${w.mission.id}/moderate`, { action })
      expect((await moderate('hide')).status).toBeLessThan(300)
      expect((await call(null, 'GET', `/missions/${w.mission.id}`)).status).toBe(404)
      expect((await call('owner', 'POST', `/missions/${w.mission.id}/status`, { status: 'PUBLISHED' })).status).toBe(400)
      expect((await moderate('restore')).status).toBeLessThan(300)
      expect((await prisma.neighborhoodMission.findUniqueOrThrow({ where: { id: w.mission.id } })).status).toBe('PUBLISHED')
    })

    it('keeps a confirmed contribution when the volunteer tries to leave', async () => {
      await prisma.missionParticipant.update({
        where: { id: w.participant.id },
        data: { status: 'VERIFIED', attendanceMarkedAt: new Date(), attendanceMarkedById: w.owner.id, verifiedAt: new Date() }
      })
      expect((await call('counterpart', 'POST', `/missions/${w.mission.id}/leave`)).status).toBe(409)
    })
  })

  describe('staff', () => {
    it('cannot approve their own verification', async () => {
      const own = await prisma.verificationRecord.create({ data: { userId: w.moderator.id, method: 'COMMUNITY_REFERENCE' } })
      expect((await call('moderator', 'POST', `/passport/staff/verifications/${own.id}`, { status: 'APPROVED' })).status).toBe(403)
    })

    it('cannot hide a review about themselves', async () => {
      const review = await prisma.review.update({ where: { id: w.review.id }, data: { subjectId: w.moderator.id } })
      const reason = { reason: 'I do not like it' }
      expect((await call('moderator', 'POST', `/passport/staff/reviews/${review.id}/hide`, reason)).status).toBe(403)
      expect((await prisma.review.findUniqueOrThrow({ where: { id: review.id } })).status).toBe('PUBLISHED')
    })

    it('needs an admin to suspend another member of staff', async () => {
      const admin = w.outsider
      await prisma.staffRoleAssignment.create({ data: { userId: admin.id, role: 'ADMIN' } })
      const suspend = async (actor: Persona, targetId: string) => {
        const report = await prisma.report.create({
          data: { reporterId: w.counterpart.id, targetType: 'USER', targetId, reason: 'OTHER' }
        })
        return (await call(actor, 'POST', `/moderation/reports/${report.id}/actions`, { kind: 'SUSPEND_USER' })).status
      }
      expect(await suspend('moderator', admin.id)).toBe(403)
      expect(await suspend('outsider', w.moderator.id)).toBe(201)
      expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).status).toBe('ACTIVE')
      expect((await prisma.user.findUniqueOrThrow({ where: { id: w.moderator.id } })).status).toBe('SUSPENDED')
    })

    it('are the only ones who can say a dispute is under review', async () => {
      await prisma.borrowRequest.update({ where: { id: w.borrow.id }, data: { status: 'DISPUTED' } })
      const review = { status: 'UNDER_REVIEW', resolution: 'Decided in my favor' }
      for (const persona of ['owner', 'counterpart'] as const) {
        expect((await call(persona, 'POST', `/borrow/disputes/${w.dispute.id}/review`, review)).status).toBe(403)
      }
      const dispute = await prisma.borrowDispute.findUniqueOrThrow({ where: { id: w.dispute.id } })
      expect(dispute).toMatchObject({ status: 'OPEN', resolution: null })
    })
  })

  describe('borrowing', () => {
    it('lets a borrower ask for more time after the pickup date has passed', async () => {
      await prisma.borrowExtension.deleteMany({ where: { borrowRequestId: w.borrow.id } })
      await prisma.borrowRequest.update({ where: { id: w.borrow.id }, data: { status: 'CHECKED_OUT', startAt: inDays(-2) } })
      const ask = (days: number) =>
        call('counterpart', 'POST', `/borrow/requests/${w.borrow.id}/extensions`, { requestedEndAt: inDays(days).toISOString() })
      expect((await ask(1)).status).toBe(400)
      expect((await ask(7)).status).toBe(201)
    })

    it('refuses fields the availability form does not have', async () => {
      const body = { kind: 'UNAVAILABLE', startsAt: inDays(30).toISOString(), endsAt: inDays(31).toISOString(), listingId: w.draft.id }
      expect((await call('owner', 'POST', `/borrow/items/${w.listing.id}/availability`, body)).status).toBe(400)
      expect((await call('owner', 'POST', `/borrow/items/${w.listing.id}/availability`, { kind: 'NOPE' })).status).toBe(400)
    })
  })

  describe('people', () => {
    it('hides a neighborhood and city from every card when the person asks', async () => {
      const card = async (persona: Persona | null) => (await call(persona, 'GET', `/listings/${w.listing.id}`)).json.seller.profile
      expect(await card(null)).toMatchObject({ neighborhood: 'Decatur' })
      await prisma.passportPrivacySettings.create({ data: { userId: w.owner.id, showNeighborhood: false, showCity: false } })
      expect((await card(null)).neighborhood).toBeNull()
      expect((await card('outsider')).city ?? null).toBeNull()
      // Their own account still has it, so they can edit it.
      expect((await call('owner', 'GET', '/users/me')).json.profile.neighborhood).toBe('Decatur')
    })

    it('shows only the first letter of a last name', async () => {
      await prisma.profile.update({ where: { userId: w.owner.id }, data: { lastName: 'Lovelace' } })
      const profile = await call(null, 'GET', `/users/${w.owner.id}/profile`)
      expect(profile.json.lastName).toBe('L.')
      expect(profile.text).not.toContain('Lovelace')
    })

    it('does not deliver messages to a suspended account', async () => {
      await prisma.user.update({ where: { id: w.counterpart.id }, data: { status: 'SUSPENDED' } })
      const sent = await call('owner', 'POST', `/conversations/${w.conversation.id}/messages`, { body: 'Hello' })
      expect([400, 403]).toContain(sent.status)
      expect(await prisma.message.count({ where: { conversationId: w.conversation.id } })).toBe(1)
    })

    it('keeps blocked people away from events and giveaways', async () => {
      await prisma.blockedUser.create({ data: { blockerId: w.owner.id, blockedId: w.outsider.id } })
      expect((await call('outsider', 'POST', `/community/events/${w.event.id}/rsvp`)).status).toBe(403)
      expect((await call('outsider', 'POST', `/community/giveaways/${w.giveaway.id}/claim`)).status).toBe(403)
    })

    it('does not let people claim their own giveaway', async () => {
      expect((await call('owner', 'POST', `/community/giveaways/${w.giveaway.id}/claim`)).status).toBe(400)
    })
  })

  it('answers a second report of the same review with 409, not an error', async () => {
    const report = () => call('outsider', 'POST', `/reviews/${w.review.id}/report`, { reason: 'SPAM' })
    expect((await report()).status).toBeLessThan(300)
    expect((await report()).status).toBe(409)
  })
})
