import { createHmac, timingSafeEqual } from 'node:crypto'
import { publicWebOrigin } from '../auth/email-links'

/**
 * Unsubscribe links that work without signing in.
 *
 * The link carries the member's id and an HMAC of it, keyed from JWT_SECRET
 * for this one purpose. It can only turn notification emails off for that
 * member, which is the one thing a forwarded email should allow. Account and
 * security emails (verification, password reset, email change) are not
 * affected and carry no such link.
 */
const PURPOSE = 'neighborly:email-unsubscribe:v1'

function key() {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET is required to sign unsubscribe links')
  return createHmac('sha256', secret).update(PURPOSE).digest()
}

export function unsubscribeToken(userId: string) {
  return createHmac('sha256', key()).update(userId).digest('base64url')
}

export function validUnsubscribeToken(userId: string, token: string) {
  const expected = Buffer.from(unsubscribeToken(userId))
  const given = Buffer.from(String(token))
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** Where the API is reached from outside. The edge sends /api to the API by default. */
export function publicApiUrl() {
  return (process.env.PUBLIC_API_URL || `${publicWebOrigin()}/api/v1`).replace(/\/$/, '')
}

export function unsubscribeLinks(userId: string) {
  const query = `u=${encodeURIComponent(userId)}&t=${encodeURIComponent(unsubscribeToken(userId))}`
  return {
    /** A page with a button, so a mail scanner that opens links changes nothing. */
    page: `${publicWebOrigin()}/unsubscribe?${query}`,
    /** RFC 8058 one-click: the mail app POSTs here directly. */
    oneClick: `${publicApiUrl()}/email/unsubscribe?${query}`
  }
}

export function unsubscribeHeaders(userId: string): Record<string, string> {
  const links = unsubscribeLinks(userId)
  return {
    'List-Unsubscribe': `<${links.oneClick}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
  }
}
