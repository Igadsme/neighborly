import { assertPilotEmails, isPilotEmail, PILOT_EMAIL_PATTERN } from './pilot-reset'

describe('pilot reset scope', () => {
  it('matches only the reserved pilot email namespace', () => {
    expect(PILOT_EMAIL_PATTERN.source).toContain('pilot')
    expect(isPilotEmail('pilot.a01@neighborly.test')).toBe(true)
    expect(isPilotEmail('pilot.qa-team.1@example.com')).toBe(true)
    expect(isPilotEmail('  PILOT.A01@NEIGHBORLY.TEST  ')).toBe(true)
  })

  it('never matches seed, audit, smoke, real or lookalike addresses', () => {
    for (const email of [
      'seed.marcus@example.com',
      'audit.new.123@example.com',
      'docker-gate-a-123@example.com',
      'security-1@neighborly.test',
      'someone@example.com',
      'pilot@example.com',
      'pilot.a@evil.example.com',
      'pilot.a@sub.example.com',
      'pilot.a@example.com.evil',
      'pilot.a@neighborly.test.evil',
      'not-pilot.a@example.com',
    ]) {
      expect(isPilotEmail(email)).toBe(false)
    }
  })

  it('refuses a mixed list if any address is outside the pilot namespace', () => {
    expect(() => assertPilotEmails(['pilot.a01@neighborly.test'])).not.toThrow()
    expect(() =>
      assertPilotEmails(['pilot.a01@neighborly.test', 'seed.marcus@example.com'])
    ).toThrow('Refusing to reset non-pilot account: seed.marcus@example.com')
  })
})
