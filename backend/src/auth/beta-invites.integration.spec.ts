import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { AuthService } from './auth.service'
import { BetaInvitesService } from './beta-invites.service'
import { OutboxEmailSender } from './email-sender'
import { PrismaService } from '../prisma/prisma.service'
import { createTestPrisma } from '../common/testing/integration-fixtures'
import { EmailUnsubscribeController } from '../notifications/email-unsubscribe.controller'
import { unsubscribeToken } from '../notifications/email-unsubscribe'
import { resetRateLimitsForTests } from '../common/rate-limit'

const PASSWORD = 'CorrectHorse42x'

function fakeJwt() {
  return {
    async signAsync(payload: Record<string, unknown>) {
      return `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.test-signature`
    },
    verify() {
      throw new Error('not used in this suite')
    }
  } as never
}

/**
 * Milestone 19 private beta: invite codes are spent atomically with the
 * account they create, and consent is recorded only for the version in effect.
 */
describe('Private beta sign-up against real PostgreSQL', () => {
  let prisma: PrismaService
  let auth: AuthService
  let invites: BetaInvitesService
  let staffId: string
  const saved = { mode: process.env.SIGNUP_MODE, terms: process.env.LEGAL_TERMS_VERSION, jwt: process.env.JWT_SECRET }

  beforeAll(async () => {
    process.env.JWT_SECRET = 'integration-jwt-secret-at-least-32-chars'
    prisma = createTestPrisma()
    await prisma.$connect()
    auth = new AuthService(prisma, fakeJwt(), new OutboxEmailSender(prisma))
    invites = new BetaInvitesService(prisma)
    const staff = await register()
    staffId = staff.user.id
    await prisma.staffRoleAssignment.create({ data: { userId: staffId, role: 'MODERATOR' } })
  })

  afterEach(() => {
    process.env.SIGNUP_MODE = saved.mode
    process.env.LEGAL_TERMS_VERSION = saved.terms
    if (saved.mode === undefined) delete process.env.SIGNUP_MODE
    if (saved.terms === undefined) delete process.env.LEGAL_TERMS_VERSION
  })

  afterAll(async () => {
    process.env.JWT_SECRET = saved.jwt
    await prisma.$disconnect()
  })

  function register(extra: Record<string, unknown> = {}) {
    return auth.register({
      email: `beta-${randomUUID()}@example.com`,
      password: PASSWORD,
      firstName: 'Beta',
      lastName: 'Tester',
      ...extra
    })
  }

  it('keeps sign-up open and asks for no consent by default', async () => {
    const result = await register()
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: result.user.id } })
    expect(stored.betaInviteId).toBeNull()
    expect(stored.termsVersion).toBeNull()
    expect(stored.termsAcceptedAt).toBeNull()
  })

  it('requires a code in invite mode, and spends it with the account', async () => {
    process.env.SIGNUP_MODE = 'invite'
    await expect(register()).rejects.toBeInstanceOf(ForbiddenException)

    const created = await invites.create(staffId, { label: 'Maple Street neighbors', maxUses: 1 })
    expect(created.code).toMatch(/^NB-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)

    // Typed loosely: lower case, spaces, no prefix.
    const loose = created.code.slice(3).toLowerCase().replace(/-/g, ' ')
    const result = await register({ inviteCode: loose })
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: result.user.id } })
    expect(stored.betaInviteId).toBe(created.id)

    await expect(register({ inviteCode: created.code })).rejects.toBeInstanceOf(ForbiddenException)
    const listed = await invites.list(staffId)
    const row = listed.invites.find(invite => invite.id === created.id)
    expect(row).toMatchObject({ uses: 1, status: 'USED_UP' })
    expect(JSON.stringify(listed)).not.toContain(created.code)
  })

  it('lets exactly one of two people in on a code with one use left', async () => {
    process.env.SIGNUP_MODE = 'invite'
    const created = await invites.create(staffId, { label: 'Race', maxUses: 1 })
    const results = await Promise.allSettled([register({ inviteCode: created.code }), register({ inviteCode: created.code })])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const row = await prisma.betaInvite.findUniqueOrThrow({ where: { id: created.id } })
    expect(row.uses).toBe(1)
  })

  it('does not spend a use when the sign-up fails for another reason', async () => {
    process.env.SIGNUP_MODE = 'invite'
    const created = await invites.create(staffId, { label: 'Taken email', maxUses: 2 })
    const email = `taken-${randomUUID()}@example.com`
    await auth.register({ email, password: PASSWORD, firstName: 'A', lastName: 'B', inviteCode: created.code })
    await expect(
      auth.register({ email, password: PASSWORD, firstName: 'A', lastName: 'B', inviteCode: created.code })
    ).rejects.toThrow()
    expect((await prisma.betaInvite.findUniqueOrThrow({ where: { id: created.id } })).uses).toBe(1)
  })

  it('refuses revoked and expired codes', async () => {
    process.env.SIGNUP_MODE = 'invite'
    const revoked = await invites.create(staffId, { label: 'Revoked', maxUses: 5 })
    expect((await invites.revoke(staffId, revoked.id)).status).toBe('REVOKED')
    await expect(register({ inviteCode: revoked.code })).rejects.toBeInstanceOf(ForbiddenException)

    const expired = await invites.create(staffId, { label: 'Expired', maxUses: 5, expiresInDays: 1 })
    await prisma.betaInvite.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    await expect(register({ inviteCode: expired.code })).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('only lets staff make, list or revoke invites', async () => {
    const member = await register()
    await expect(invites.create(member.user.id, { label: 'Nope' })).rejects.toBeInstanceOf(ForbiddenException)
    await expect(invites.list(member.user.id)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('records consent only for the terms version in effect', async () => {
    process.env.LEGAL_TERMS_VERSION = '2027-01-15'
    await expect(register()).rejects.toBeInstanceOf(BadRequestException)
    await expect(register({ acceptTerms: true, termsVersion: '2026-12-01' })).rejects.toBeInstanceOf(BadRequestException)
    const result = await register({ acceptTerms: true, termsVersion: '2027-01-15' })
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: result.user.id } })
    expect(stored.termsVersion).toBe('2027-01-15')
    expect(stored.termsAcceptedAt).toBeInstanceOf(Date)
  })

  it('turns notification email off from a signed unsubscribe link, and refuses a forged one', async () => {
    resetRateLimitsForTests()
    const member = await register()
    const controller = new EmailUnsubscribeController(prisma)
    const request = { ip: '203.0.113.9', headers: {} } as never
    await expect(controller.unsubscribe(request, { u: member.user.id, t: 'forged' })).rejects.toBeInstanceOf(BadRequestException)
    expect(await controller.unsubscribe(request, { u: member.user.id, t: unsubscribeToken(member.user.id) })).toEqual({ unsubscribed: true })
    const preference = await prisma.notificationPreference.findUniqueOrThrow({ where: { userId: member.user.id } })
    expect(preference.email).toBe(false)
  })
})
