import { hashInviteCode, newInviteCode, normalizeInviteCode, signupConfig } from './signup-policy'

describe('sign-up policy', () => {
  it('is open with no terms to accept unless configured', () => {
    expect(signupConfig({})).toEqual({ signupMode: 'open', termsVersion: null })
    expect(signupConfig({ SIGNUP_MODE: 'invite', LEGAL_TERMS_VERSION: ' 2027-01-15 ' })).toEqual({
      signupMode: 'invite',
      termsVersion: '2027-01-15'
    })
  })

  it('makes readable codes that do not repeat', () => {
    const codes = new Set(Array.from({ length: 500 }, () => newInviteCode()))
    expect(codes.size).toBe(500)
    for (const code of codes) expect(code).toMatch(/^NB-[ABCDEFGHJKMNPQRSTVWXYZ2-9]{4}(-[ABCDEFGHJKMNPQRSTVWXYZ2-9]{4}){2}$/)
  })

  it('matches a code however it is typed', () => {
    const code = 'NB-ABCD-EFGH-JKMN'
    expect(normalizeInviteCode('nb abcd efgh jkmn')).toBe('ABCDEFGHJKMN')
    expect(normalizeInviteCode('ABCD-EFGH-JKMN')).toBe('ABCDEFGHJKMN')
    expect(hashInviteCode(' abcdefghjkmn ')).toBe(hashInviteCode(code))
    expect(hashInviteCode('NB-ABCD-EFGH-JKMP')).not.toBe(hashInviteCode(code))
  })
})
