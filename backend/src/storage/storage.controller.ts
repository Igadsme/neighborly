import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Res } from '@nestjs/common'
import type { Response } from 'express'
import { isHiddenByStaff } from '../common/moderation-hold'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from './storage.service'

/**
 * Serves stored photos: listing images, and the photos of homes, services,
 * requests and profiles.
 *
 * The browser never receives storage credentials and never talks to the
 * object store directly. This route streams the object from a private bucket
 * and returns a long cache lifetime, because an image key is immutable:
 * deleting and re-uploading produces a new random key rather than reusing
 * one, so a cached response can never show a stale photo.
 */
@Controller('media')
export class StorageController {
  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService
  ) {}

  @Get(':kind/:ownerId/:file')
  async read(
    @Param('kind') kind: string,
    @Param('ownerId', ParseUUIDPipe) ownerId: string,
    @Param('file') file: string,
    @Res() response: Response
  ) {
    // ownerId is already a UUID from ParseUUIDPipe. The file name is still
    // checked here so `..` or an encoded slash cannot walk out of the prefix.
    if (!/^[0-9A-Za-z-]+\.(jpg|png|webp|gif)$/.test(file)) throw new NotFoundException('Not found')
    const objectKey = `${kind}/${ownerId}/${file}`
    if (!(await this.isServed(kind, ownerId, objectKey))) throw new NotFoundException('Not found')

    const body = await this.storage.get(objectKey).catch(() => undefined)
    if (!body) throw new NotFoundException('Not found')

    response.setHeader('Content-Type', body.contentType)
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.end(body.body)
  }

  /**
   * A photo is served only while a live post still points at it, so a photo
   * that was replaced or removed, or whose post was taken down, stays gone
   * even for someone who kept the link.
   */
  private async isServed(kind: string, ownerId: string, objectKey: string) {
    switch (kind) {
      case 'listings': {
        // What a moderator took down stays down, even for someone holding the link.
        const listing = await this.prisma.listing.findUnique({ where: { id: ownerId }, select: { deletedAt: true } })
        return Boolean(listing && !(listing.deletedAt && (await isHiddenByStaff(this.prisma, ownerId))))
      }
      case 'housing':
        return (
          (await this.prisma.housingImage.count({
            where: { housingId: ownerId, objectKey, housing: { deletedAt: null } }
          })) > 0
        )
      case 'services':
        return (await this.prisma.serviceListing.count({ where: { id: ownerId, imageKey: objectKey, deletedAt: null } })) > 0
      case 'requests':
        return (await this.prisma.needRequest.count({ where: { id: ownerId, imageKey: objectKey, deletedAt: null } })) > 0
      case 'avatars':
        return (
          (await this.prisma.profile.count({
            where: { userId: ownerId, avatarUrl: `/api/v1/media/${objectKey}`, user: { status: 'ACTIVE', deletedAt: null } }
          })) > 0
        )
      default:
        return false
    }
  }
}
