import { randomUUID } from 'node:crypto'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import type { Response } from 'express'
import { createTestPrisma } from '../common/testing/integration-fixtures'
import { PrismaService } from '../prisma/prisma.service'
import { StorageController } from '../storage/storage.controller'
import { StorageService } from '../storage/storage.service'
import { jpegBytes, pngBytes, readStoredObject, storageServiceForTest, withHiddenData } from '../storage/testing/storage-fixtures'
import { PhotosService } from './photos.service'

/** Reads a photo through the public media route, as a browser would. */
async function served(media: StorageController, url: string | null | undefined) {
  const [, kind, owner, file] = (url ?? '').match(/^\/api\/v1\/media\/([a-z]+)\/([^/]+)\/([^/]+)$/) ?? []
  let body: Buffer | undefined
  const response = { setHeader: () => undefined, end: (chunk: Buffer) => (body = chunk) } as unknown as Response
  try {
    await media.read(kind, owner, file, response)
    return body
  } catch (error) {
    if (error instanceof NotFoundException) return undefined
    throw error
  }
}

/**
 * Homes, services, requests and profile pictures take a real upload: the
 * bytes go into the object store, the row in PostgreSQL points at them, the
 * media route serves them, and a replaced or removed photo stops being served.
 */
describe('Photos on homes, services, requests and profiles', () => {
  let prisma: PrismaService
  let storage: StorageService
  let photos: PhotosService
  let media: StorageController
  let owner: string
  let stranger: string
  let category: string

  beforeAll(async () => {
    prisma = createTestPrisma()
    await prisma.$connect()
    storage = storageServiceForTest()
    photos = new PhotosService(prisma, storage)
    media = new StorageController(storage, prisma)
    category = '50000000-0000-4000-8000-000000000925'
    await prisma.category.upsert({
      where: { id: category },
      update: {},
      create: { id: category, name: 'M25 Photos', slug: 'm25-photos' }
    })
    owner = randomUUID()
    stranger = randomUUID()
    for (const id of [owner, stranger]) {
      await prisma.user.create({ data: { id, email: `photos-${id}@example.com`, passwordHash: '$argon2id$stub' } })
      await prisma.profile.create({ data: { userId: id, firstName: 'Photo', lastName: 'Owner' } })
    }
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  async function home() {
    const row = await prisma.housingListing.create({
      data: {
        ownerId: owner,
        title: 'Two bedroom with a yard',
        description: 'Quiet street, close to the park',
        propertyType: 'House',
        listingType: 'rent',
        priceCents: 180000,
        beds: 2,
        baths: 1
      }
    })
    return row.id
  }

  it('adds photos to a home, serves them, and stops serving one once it is removed', async () => {
    const id = await home()
    const first = await photos.addHomePhoto(owner, id, { buffer: pngBytes(), mimetype: 'image/png' })
    const both = await photos.addHomePhoto(owner, id, { buffer: jpegBytes(), mimetype: 'image/jpeg' })
    expect(first).toHaveLength(1)
    expect(both.map(photo => photo.sortOrder)).toEqual([0, 1])
    expect(both[0].url).toBe(`/api/v1/media/${both[0].objectKey}`)
    expect((await served(media, both[0].url))?.equals(pngBytes())).toBe(true)

    const left = await photos.removeHomePhoto(owner, id, both[0].id)
    expect(left).toHaveLength(1)
    expect(left[0].sortOrder).toBe(0)
    expect(await served(media, both[0].url)).toBeUndefined()
    await expect(readStoredObject(both[0].objectKey)).rejects.toBeDefined()
    expect(await served(media, left[0].url)).toBeDefined()
  })

  it('never stores where a phone photo was taken', async () => {
    const id = await home()
    const [photo] = await photos.addHomePhoto(owner, id, { buffer: withHiddenData(jpegBytes(), 'image/jpeg'), mimetype: 'image/jpeg' })
    expect((await readStoredObject(photo.objectKey)).equals(jpegBytes())).toBe(true)
  })

  it("refuses a photo on someone else's home and a file that is not a photo", async () => {
    const id = await home()
    await expect(photos.addHomePhoto(stranger, id, { buffer: pngBytes(), mimetype: 'image/png' })).rejects.toBeInstanceOf(
      ForbiddenException
    )
    await expect(photos.addHomePhoto(owner, id, { buffer: Buffer.from('%PDF-1.4 not a photo') })).rejects.toThrow()
    expect(await prisma.housingImage.count({ where: { housingId: id } })).toBe(0)
  })

  it('stops serving a home photo once the home is taken down', async () => {
    const id = await home()
    const [photo] = await photos.addHomePhoto(owner, id, { buffer: pngBytes(), mimetype: 'image/png' })
    await prisma.housingListing.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } })
    expect(await served(media, photo.url)).toBeUndefined()
  })

  it('gives a service one photo, replaces it, and removes the old one from storage', async () => {
    const service = await prisma.serviceListing.create({
      data: {
        ownerId: owner,
        title: 'Lawn care',
        businessName: 'Green Yard',
        description: 'Mowing and edging every week',
        category: 'Home',
        startingPriceCents: 4000,
        location: 'Midtown, Atlanta',
        availability: 'Weekdays'
      }
    })
    const first = await photos.setServicePhoto(owner, service.id, { buffer: pngBytes(), mimetype: 'image/png' })
    expect(await served(media, first.image)).toBeDefined()
    const second = await photos.setServicePhoto(owner, service.id, { buffer: jpegBytes(), mimetype: 'image/jpeg' })
    expect(await served(media, first.image)).toBeUndefined()
    expect((await served(media, second.image))?.equals(jpegBytes())).toBe(true)

    await expect(photos.setServicePhoto(stranger, service.id, { buffer: pngBytes() })).rejects.toBeInstanceOf(ForbiddenException)
    await photos.removeServicePhoto(owner, service.id)
    expect(await served(media, second.image)).toBeUndefined()
  })

  it("never removes another post's photo when a key was copied into a service", async () => {
    const victim = await prisma.serviceListing.create({
      data: {
        ownerId: stranger, title: 'Dog walking', businessName: 'Paws', description: 'Walks twice a day',
        category: 'Pets', startingPriceCents: 2000, location: 'Atlanta', availability: 'Daily'
      }
    })
    const theirs = await photos.setServicePhoto(stranger, victim.id, { buffer: pngBytes(), mimetype: 'image/png' })
    const copyKey = theirs.image!.replace('/api/v1/media/', '')
    const mine = await prisma.serviceListing.create({
      data: {
        ownerId: owner, title: 'Copied', businessName: 'Copy', description: 'Points at their photo',
        category: 'Pets', startingPriceCents: 1000, location: 'Atlanta', availability: 'Daily', imageKey: copyKey
      }
    })
    await photos.removeServicePhoto(owner, mine.id)
    expect(await served(media, theirs.image)).toBeDefined()
  })

  it('gives a request one photo that is served while the request is live', async () => {
    const request = await prisma.needRequest.create({
      data: { requesterId: owner, categoryId: category, title: 'Need a ladder', description: 'For one afternoon', mode: 'BORROW' }
    })
    const set = await photos.setRequestPhoto(owner, request.id, { buffer: pngBytes(), mimetype: 'image/png' })
    expect(set.imageKey).toContain(`requests/${request.id}/`)
    expect(await served(media, set.image)).toBeDefined()
    await expect(photos.setRequestPhoto(stranger, request.id, { buffer: pngBytes() })).rejects.toBeInstanceOf(ForbiddenException)
    await prisma.needRequest.update({ where: { id: request.id }, data: { deletedAt: new Date() } })
    expect(await served(media, set.image)).toBeUndefined()
  })

  it('sets, replaces and removes a profile picture, and hides it while the member is suspended', async () => {
    const first = await photos.setAvatar(owner, { buffer: pngBytes(), mimetype: 'image/png' })
    expect(first.avatarUrl).toContain(`/api/v1/media/avatars/${owner}/`)
    expect((await prisma.profile.findUnique({ where: { userId: owner } }))?.avatarUrl).toBe(first.avatarUrl)
    expect(await served(media, first.avatarUrl)).toBeDefined()

    const second = await photos.setAvatar(owner, { buffer: jpegBytes(), mimetype: 'image/jpeg' })
    expect(await served(media, first.avatarUrl)).toBeUndefined()

    await prisma.user.update({ where: { id: owner }, data: { status: 'SUSPENDED' } })
    expect(await served(media, second.avatarUrl)).toBeUndefined()
    await prisma.user.update({ where: { id: owner }, data: { status: 'ACTIVE' } })
    expect(await served(media, second.avatarUrl)).toBeDefined()

    await expect(photos.removeAvatar(owner)).resolves.toEqual({ avatarUrl: null })
    expect(await served(media, second.avatarUrl)).toBeUndefined()
  })
})
