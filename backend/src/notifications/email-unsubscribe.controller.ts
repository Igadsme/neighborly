import { BadRequestException, Controller, HttpCode, Post, Query, Req } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { IsString, IsUUID, MaxLength } from 'class-validator'
import type { Request } from 'express'
import { audit } from '../common/logger'
import { clientAddress, enforceRateLimit } from '../common/rate-limit'
import { PrismaService } from '../prisma/prisma.service'
import { validUnsubscribeToken } from './email-unsubscribe'

export class UnsubscribeQuery {
  @IsUUID()
  u!: string

  @IsString()
  @MaxLength(100)
  t!: string
}

/**
 * Turns notification emails off from a link in one of them, with no sign-in.
 * Mail apps that support one-click unsubscribe POST here with the body
 * `List-Unsubscribe=One-Click`; the app's /unsubscribe page POSTs here when
 * the person presses the button. The body is ignored either way.
 */
@ApiTags('notifications')
@Controller('email')
export class EmailUnsubscribeController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('unsubscribe')
  @HttpCode(200)
  async unsubscribe(@Req() request: Request, @Query() query: UnsubscribeQuery) {
    await enforceRateLimit('emailUnsubscribe', clientAddress(request))
    if (!validUnsubscribeToken(query.u, query.t)) throw new BadRequestException('This unsubscribe link is not valid')
    const user = await this.prisma.user.findFirst({ where: { id: query.u, deletedAt: null }, select: { id: true } })
    // A valid link for a deleted account has nothing left to change.
    if (user) {
      await this.prisma.notificationPreference.upsert({
        where: { userId: user.id },
        create: { userId: user.id, email: false },
        update: { email: false }
      })
      audit('notification.email_unsubscribed', { userId: user.id })
    }
    return { unsubscribed: true }
  }
}
