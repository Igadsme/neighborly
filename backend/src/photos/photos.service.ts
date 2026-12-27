import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { PostPhotoKind, StorageService } from '../storage/storage.service'
import { objectKeyOfUrl, uploadedPhotoUrl } from './photo-url'

export const MAX_HOME_PHOTOS = 8

export interface UploadedFile {
  buffer?: Buffer
  mimetype?: string
  size?: number
}

/**
 * Photos for posts that are not marketplace listings: homes, services,
 * requests, and a member's own profile picture.
 *
 * A home keeps an ordered set like a listing does. A service, a request and
 * a profile have one photo each, so a new upload replaces the old one, and
 * the old object is removed from storage once nothing points at it.
 */
@Injectable()
export class PhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService
  ) {}

  // ------------------------------------------------------------------ homes

  async addHomePhoto(userId: string, housingId: string, file: UploadedFile) {
    await this.ownedHome(userId, housingId)
    const buffer = requireFile(file)
    const existing = await this.prisma.housingImage.count({ where: { housingId } })
    if (existing >= MAX_HOME_PHOTOS) {
      throw new BadRequestException(`A home can have at most ${MAX_HOME_PHOTOS} photos`)
    }
    const stored = await this.put('housing', housingId, buffer, file.mimetype)
    await this.prisma.housingImage.create({ data: { housingId, objectKey: stored.objectKey, sortOrder: existing } })
    return this.homePhotos(housingId)
  }

  async removeHomePhoto(userId: string, housingId: string, imageId: string) {
    await this.ownedHome(userId, housingId)
    const image = await this.prisma.housingImage.findFirst({ where: { id: imageId, housingId } })
    if (!image) throw new NotFoundException('Photo not found')
    await this.prisma.housingImage.delete({ where: { id: image.id } })
    await this.prisma.housingImage.updateMany({
      where: { housingId, sortOrder: { gt: image.sortOrder } },
      data: { sortOrder: { decrement: 1 } }
    })
    await this.forget('housing', housingId, image.objectKey)
    return this.homePhotos(housingId)
  }

  private async homePhotos(housingId: string) {
    const rows = await this.prisma.housingImage.findMany({
      where: { housingId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, objectKey: true, sortOrder: true }
    })
    return rows.map(row => ({ ...row, url: uploadedPhotoUrl(row.objectKey) }))
  }

  private async ownedHome(userId: string, id: string) {
    const row = await this.prisma.housingListing.findUnique({ where: { id }, select: { ownerId: true, deletedAt: true } })
    if (!row || row.deletedAt) throw new NotFoundException('Housing listing not found')
    if (row.ownerId !== userId) throw new ForbiddenException('You can only change your own housing listing')
  }

  // --------------------------------------------------------------- services

  async setServicePhoto(userId: string, id: string, file: UploadedFile) {
    const row = await this.ownedService(userId, id)
    const stored = await this.put('services', id, requireFile(file), file.mimetype)
    await this.prisma.serviceListing.update({ where: { id }, data: { imageKey: stored.objectKey } })
    await this.forget('services', id, row.imageKey)
    return { image: uploadedPhotoUrl(stored.objectKey) }
  }

  async removeServicePhoto(userId: string, id: string) {
    const row = await this.ownedService(userId, id)
    await this.prisma.serviceListing.update({ where: { id }, data: { imageKey: null } })
    await this.forget('services', id, row.imageKey)
    return { image: null }
  }

  private async ownedService(userId: string, id: string) {
    const row = await this.prisma.serviceListing.findUnique({
      where: { id },
      select: { ownerId: true, deletedAt: true, imageKey: true }
    })
    if (!row || row.deletedAt) throw new NotFoundException('Service not found')
    if (row.ownerId !== userId) throw new ForbiddenException('You can only change your own service')
    return row
  }

  // --------------------------------------------------------------- requests

  async setRequestPhoto(userId: string, id: string, file: UploadedFile) {
    const row = await this.ownedRequest(userId, id)
    const stored = await this.put('requests', id, requireFile(file), file.mimetype)
    await this.prisma.needRequest.update({ where: { id }, data: { imageKey: stored.objectKey } })
    await this.forget('requests', id, row.imageKey)
    return { imageKey: stored.objectKey, image: uploadedPhotoUrl(stored.objectKey) }
  }

  async removeRequestPhoto(userId: string, id: string) {
    const row = await this.ownedRequest(userId, id)
    await this.prisma.needRequest.update({ where: { id }, data: { imageKey: null } })
    await this.forget('requests', id, row.imageKey)
    return { imageKey: null, image: null }
  }

  private async ownedRequest(userId: string, id: string) {
    const row = await this.prisma.needRequest.findUnique({
      where: { id },
      select: { requesterId: true, deletedAt: true, imageKey: true }
    })
    if (!row || row.deletedAt) throw new NotFoundException('Request not found')
    if (row.requesterId !== userId) throw new ForbiddenException('You can only change your own request')
    return row
  }

  // ---------------------------------------------------------------- profile

  async setAvatar(userId: string, file: UploadedFile) {
    const profile = await this.profileOf(userId)
    const stored = await this.put('avatars', userId, requireFile(file), file.mimetype)
    const avatarUrl = uploadedPhotoUrl(stored.objectKey)
    await this.prisma.profile.update({ where: { userId }, data: { avatarUrl } })
    await this.forget('avatars', userId, objectKeyOfUrl(profile.avatarUrl))
    return { avatarUrl }
  }

  async removeAvatar(userId: string) {
    const profile = await this.profileOf(userId)
    await this.prisma.profile.update({ where: { userId }, data: { avatarUrl: null } })
    await this.forget('avatars', userId, objectKeyOfUrl(profile.avatarUrl))
    return { avatarUrl: null }
  }

  private async profileOf(userId: string) {
    const profile = await this.prisma.profile.findUnique({ where: { userId }, select: { avatarUrl: true } })
    if (!profile) throw new NotFoundException('Finish setting up your profile first')
    return profile
  }

  // ----------------------------------------------------------------- shared

  private put(kind: PostPhotoKind, ownerId: string, buffer: Buffer, declaredType?: string) {
    return this.storage.putPostPhoto(kind, ownerId, buffer, declaredType)
  }

  /**
   * Removes an uploaded object nothing points at any more. Only an object
   * under this post's own prefix is removed, because a key typed into an
   * older form field could name someone else's photo. A stock photo id is
   * left alone.
   */
  private async forget(kind: PostPhotoKind, ownerId: string, objectKey: string | null | undefined) {
    if (!objectKey || !uploadedPhotoUrl(objectKey) || !objectKey.startsWith(`${kind}/${ownerId}/`)) return
    await this.storage.remove(objectKey).catch(() => undefined)
  }
}

function requireFile(file: UploadedFile) {
  if (!file?.buffer || file.buffer.length === 0) throw new BadRequestException('No image was uploaded')
  return file.buffer
}
