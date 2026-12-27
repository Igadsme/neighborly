import {
  BadRequestException,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import { AuthenticatedRequest } from '../auth/auth.types'
import { VerifiedEmailGuard } from '../auth/verified-email.guard'
import { enforceRateLimit } from '../common/rate-limit'
import { maxUploadBytes } from '../common/uploads'
import { PhotosService, UploadedFile as Upload } from './photos.service'

const upload = () => FileInterceptor('file', { limits: { fileSize: maxUploadBytes() } })

async function checked(request: AuthenticatedRequest, file?: Upload) {
  await enforceRateLimit('postPhotos', request.user.id)
  if (file?.size !== undefined && file.size > maxUploadBytes()) {
    throw new BadRequestException('Image exceeds the upload size limit')
  }
  return file ?? {}
}

/**
 * Uploads for homes, services, requests and profile pictures. Each route
 * checks that the signed-in member owns what the photo is added to, and the
 * storage layer checks the bytes, strips location data, and picks the key.
 */
@ApiTags('photos')
@ApiBearerAuth()
@Controller()
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  @Post('housing/:id/photos')
  @ApiConsumes('multipart/form-data')
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  @UseInterceptors(upload())
  async addHomePhoto(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Upload) {
    return this.photos.addHomePhoto(request.user.id, id, await checked(request, file))
  }

  @Delete('housing/:id/photos/:imageId')
  @UseGuards(AuthGuard)
  removeHomePhoto(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string
  ) {
    return this.photos.removeHomePhoto(request.user.id, id, imageId)
  }

  @Post('services/:id/photo')
  @ApiConsumes('multipart/form-data')
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  @UseInterceptors(upload())
  async setServicePhoto(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Upload) {
    return this.photos.setServicePhoto(request.user.id, id, await checked(request, file))
  }

  @Delete('services/:id/photo')
  @UseGuards(AuthGuard)
  removeServicePhoto(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.photos.removeServicePhoto(request.user.id, id)
  }

  @Post('requests/:id/photo')
  @ApiConsumes('multipart/form-data')
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  @UseInterceptors(upload())
  async setRequestPhoto(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Upload) {
    return this.photos.setRequestPhoto(request.user.id, id, await checked(request, file))
  }

  @Delete('requests/:id/photo')
  @UseGuards(AuthGuard)
  removeRequestPhoto(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.photos.removeRequestPhoto(request.user.id, id)
  }

  @Post('users/me/avatar')
  @ApiConsumes('multipart/form-data')
  @UseGuards(AuthGuard)
  @UseInterceptors(upload())
  async setAvatar(@Req() request: AuthenticatedRequest, @UploadedFile() file?: Upload) {
    return this.photos.setAvatar(request.user.id, await checked(request, file))
  }

  @Delete('users/me/avatar')
  @UseGuards(AuthGuard)
  removeAvatar(@Req() request: AuthenticatedRequest) {
    return this.photos.removeAvatar(request.user.id)
  }
}
