import { ListingsController } from './listings.controller'
import { ListingsService } from './listings.service'
import { bootApi } from '../common/testing/http-app'

const categoryId = '11111111-1111-4111-8111-111111111111'
const otherCategoryId = '11111111-1111-4111-8111-111111111113'
const unknownCategoryId = '11111111-1111-4111-8111-111111111119'

const listingBody = {
  categoryId,
  title: 'Oak chair',
  description: 'Solid oak dining chair',
  priceCents: 48000,
  condition: 'Good',
  pickupAvailable: true,
  deliveryAvailable: false
}

describe('Listing draft HTTP', () => {
  let sellerId = 'user-1'
  let stored: Record<string, unknown> | null = null
  let created: { data?: Record<string, unknown> } | undefined
  const prisma = {
    profile: { findUnique: jest.fn(async () => null) },
    passportPrivacySettings: { findUnique: jest.fn(async () => null) },
    listing: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        created = args
        stored = { id: '11111111-1111-4111-8111-111111111112', deletedAt: null, ...args.data }
        return stored
      }),
      findUnique: jest.fn(async () => stored),
      findFirst: jest.fn(async (args: { where: { id: string; status?: { not?: string; in?: string[] } } }) => {
        if (!stored || stored.id !== args.where.id || stored.deletedAt) return null
        if (args.where.status?.not === 'DRAFT' && stored.status === 'DRAFT') return null
        if (args.where.status?.in && !args.where.status.in.includes(String(stored.status))) return null
        return stored
      }),
      update: jest.fn(async (args: { data: Record<string, unknown> }) => {
        stored = { ...stored, ...args.data }
        return stored
      })
    },
    neighborFollow: { findMany: jest.fn(async () => []) },
    category: {
      findUnique: jest.fn(async (args: { where: { id: string } }) =>
        args.where.id === categoryId || args.where.id === otherCategoryId ? { id: args.where.id } : null
      )
    },
    $transaction: jest.fn(async (run: (tx: unknown) => Promise<unknown>): Promise<unknown> => run(prisma)),
    savedSearch: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => ({ id: 'search-1', ...args.data }))
    }
  }

  let baseUrl = ''
  let token = ''
  let app: { close: () => Promise<void> }

  beforeAll(async () => {
    const booted = await bootApi({ controller: ListingsController, service: ListingsService, prisma, userId: 'user-1' })
    app = booted.app
    baseUrl = booted.baseUrl
    token = booted.token
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    sellerId = 'user-1'
    stored = null
    created = undefined
    jest.clearAllMocks()
  })

  it('POST /api/v1/listings creates a published listing and rejects a short description', async () => {
    const response = await fetch(`${baseUrl}/api/v1/listings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(listingBody)
    })
    expect(response.status).toBe(201)
    expect(created?.data).toMatchObject({
      sellerId: 'user-1',
      status: 'PUBLISHED',
      priceCents: 48000,
      // The form label "Good" is normalized to the stored enum value.
      condition: 'good'
    })
    expect((await response.json()) as { status: string }).toMatchObject({ status: 'PUBLISHED' })

    stored = null
    const invalid = await fetch(`${baseUrl}/api/v1/listings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...listingBody, description: 'too short' })
    })
    expect(invalid.status).toBe(400)
    expect(prisma.listing.create).toHaveBeenCalledTimes(1)
  })

  it('POST /api/v1/listings/drafts saves DRAFT and stays off the public get', async () => {
    const response = await fetch(`${baseUrl}/api/v1/listings/drafts`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(listingBody)
    })
    expect(response.status).toBe(201)
    expect(created?.data?.status).toBe('DRAFT')

    const hidden = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112`)
    expect(hidden.status).toBe(404)
  })

  it('POST /api/v1/listings/drafts without a token is 401', async () => {
    const response = await fetch(`${baseUrl}/api/v1/listings/drafts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(listingBody)
    })
    expect(response.status).toBe(401)
    expect(prisma.listing.create).not.toHaveBeenCalled()
  })

  it('POST /api/v1/listings/:id/publish turns the owner draft into PUBLISHED', async () => {
    stored = { id: '11111111-1111-4111-8111-111111111112', sellerId, deletedAt: null, status: 'DRAFT', title: 'Oak chair', description: 'Solid oak dining chair' }
    const response = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ id: '11111111-1111-4111-8111-111111111112', status: 'PUBLISHED' })
  })

  it('POST /api/v1/listings/:id/publish by someone else is 403', async () => {
    stored = { id: '11111111-1111-4111-8111-111111111112', sellerId: 'someone-else', deletedAt: null, status: 'DRAFT', title: 'Oak chair', description: 'Solid oak dining chair' }
    const response = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(response.status).toBe(403)
    expect(prisma.listing.update).not.toHaveBeenCalled()
  })

  it('POST /api/v1/listings/:id/publish rejects a sold listing', async () => {
    stored = { id: '11111111-1111-4111-8111-111111111112', sellerId, deletedAt: null, status: 'SOLD', title: 'Oak chair', description: 'Solid oak dining chair' }
    const response = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(response.status).toBe(409)
    expect(prisma.listing.update).not.toHaveBeenCalled()
  })

  it('POST /api/v1/listings/saved-searches keeps the filter object the Explore screen sends', async () => {
    const response = await fetch(`${baseUrl}/api/v1/listings/saved-searches`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'walnut table',
        filters: { category: 'Furniture', verifiedOnly: true, maxPrice: '400' }
      })
    })
    expect(response.status).toBe(201)
    expect(prisma.savedSearch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: 'user-1',
        query: 'walnut table',
        filters: { category: 'Furniture', verifiedOnly: true, maxPrice: '400' }
      })
    }))
  })
  // Milestone 21 regression. Adding a photo saves a draft, and the final step
  // sends the whole form, category included, to PATCH. The API used to refuse
  // the field, so posting with a photo and saving a draft after a photo failed.
  it('PATCH /api/v1/listings/:id accepts the full form, category included, then publishes', async () => {
    stored = { id: '11111111-1111-4111-8111-111111111112', sellerId, categoryId, deletedAt: null, status: 'DRAFT', title: '', description: '', priceCents: 48000 }
    const patch = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...listingBody, categoryId: otherCategoryId })
    })
    expect(patch.status).toBe(200)
    expect(stored).toMatchObject({ categoryId: otherCategoryId, title: 'Oak chair', status: 'DRAFT' })

    const publish = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(publish.status).toBe(201)
    expect(await publish.json()).toMatchObject({ status: 'PUBLISHED', categoryId: otherCategoryId })
  })

  it('PATCH /api/v1/listings/:id refuses a category that does not exist', async () => {
    stored = { id: '11111111-1111-4111-8111-111111111112', sellerId, categoryId, deletedAt: null, status: 'DRAFT', title: '', description: '' }
    const patch = await fetch(`${baseUrl}/api/v1/listings/11111111-1111-4111-8111-111111111112`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...listingBody, categoryId: unknownCategoryId })
    })
    expect(patch.status).toBe(400)
    expect(prisma.listing.update).not.toHaveBeenCalled()
  })
})
