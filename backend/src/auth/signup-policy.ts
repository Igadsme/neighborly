import { createHash, randomBytes } from 'node:crypto'

/**
 * Who may sign up, and what they agree to.
 *
 * `SIGNUP_MODE=invite` closes sign-up to people with a beta invite code.
 * `LEGAL_TERMS_VERSION` names the terms and privacy policy in effect. While it
 * is empty, as it is while the policies are drafts, nobody is asked to agree
 * to anything. Once it is set, sign-up needs `acceptTerms: true` with that
 * exact version, and the version and time are stored on the account.
 */
export type SignupMode = 'open' | 'invite'

export function signupMode(env: NodeJS.ProcessEnv = process.env): SignupMode {
  return env.SIGNUP_MODE === 'invite' ? 'invite' : 'open'
}

export function termsVersion(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = (env.LEGAL_TERMS_VERSION ?? '').trim()
  return value || null
}

export function signupConfig(env: NodeJS.ProcessEnv = process.env) {
  return { signupMode: signupMode(env), termsVersion: termsVersion(env) }
}

/** No 0, 1, I, L, O or U, so a code read aloud or retyped survives. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
const GROUPS = 3
const GROUP_LENGTH = 4

/** NB-XXXX-XXXX-XXXX: 12 random characters, about 59 bits. */
export function newInviteCode() {
  const bytes = randomBytes(GROUPS * GROUP_LENGTH * 2)
  const chars: string[] = []
  // Rejection sampling keeps every character equally likely.
  for (const byte of bytes) {
    if (chars.length === GROUPS * GROUP_LENGTH) break
    if (byte >= Math.floor(256 / ALPHABET.length) * ALPHABET.length) continue
    chars.push(ALPHABET[byte % ALPHABET.length]!)
  }
  while (chars.length < GROUPS * GROUP_LENGTH) {
    const byte = randomBytes(1)[0]!
    if (byte < Math.floor(256 / ALPHABET.length) * ALPHABET.length) chars.push(ALPHABET[byte % ALPHABET.length]!)
  }
  const groups = Array.from({ length: GROUPS }, (_, index) => chars.slice(index * GROUP_LENGTH, (index + 1) * GROUP_LENGTH).join(''))
  return `NB-${groups.join('-')}`
}

/** Case, spaces, dashes and the NB prefix do not matter when someone types it. */
export function normalizeInviteCode(code: string) {
  const compact = code.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return compact.startsWith('NB') && compact.length === GROUPS * GROUP_LENGTH + 2 ? compact.slice(2) : compact
}

export function hashInviteCode(code: string) {
  return createHash('sha256').update(`neighborly-invite:${normalizeInviteCode(code)}`).digest('hex')
}
