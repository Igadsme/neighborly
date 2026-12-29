import { unsubscribeHeaders, unsubscribeLinks, unsubscribeToken, validUnsubscribeToken } from './email-unsubscribe'

describe('email unsubscribe links', () => {
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.JWT_SECRET = 'unit-test-jwt-secret-32-characters-min'
    process.env.PUBLIC_WEB_ORIGIN = 'https://app.example.test'
    delete process.env.PUBLIC_API_URL
  })
  afterAll(() => {
    process.env = saved
  })

  const userId = '11111111-1111-4111-8111-111111111111'

  it('signs a member id so only that member can be unsubscribed', () => {
    const token = unsubscribeToken(userId)
    expect(validUnsubscribeToken(userId, token)).toBe(true)
    expect(validUnsubscribeToken('22222222-2222-4222-8222-222222222222', token)).toBe(false)
    expect(validUnsubscribeToken(userId, `${token}x`)).toBe(false)
    expect(validUnsubscribeToken(userId, '')).toBe(false)
  })

  it('changes when the signing secret changes', () => {
    const before = unsubscribeToken(userId)
    process.env.JWT_SECRET = 'a-different-secret-for-the-test-32-chars'
    expect(unsubscribeToken(userId)).not.toBe(before)
  })

  it('points the page at the app and the one-click link at the API', () => {
    const links = unsubscribeLinks(userId)
    expect(links.page).toMatch(/^https:\/\/app\.example\.test\/unsubscribe\?u=/)
    expect(links.oneClick).toMatch(/^https:\/\/app\.example\.test\/api\/v1\/email\/unsubscribe\?u=/)
    process.env.PUBLIC_API_URL = 'https://api.example.test/api/v1/'
    expect(unsubscribeLinks(userId).oneClick).toMatch(/^https:\/\/api\.example\.test\/api\/v1\/email\/unsubscribe\?/)
  })

  it('makes RFC 8058 one-click headers', () => {
    const headers = unsubscribeHeaders(userId)
    expect(headers['List-Unsubscribe']).toMatch(/^<https:\/\/.+>$/)
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })
})
