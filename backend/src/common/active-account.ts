import { BadRequestException } from '@nestjs/common'
import type { PrismaService } from '../prisma/prisma.service'

/**
 * Public discovery includes a row only while its owner account is ACTIVE.
 * `SUSPEND_USER` sets `User.status` to SUSPENDED and does not rewrite the
 * row, so this filter hides it. `RESTORE_USER` sets ACTIVE again and the
 * same row is public without a republish.
 */
export const activeAccountWhere = { status: 'ACTIVE' as const, deletedAt: null }


/** Nothing new can be started with someone who is suspended or has left. */
export async function assertActiveAccount(prisma: Pick<PrismaService, 'user'>, userId: string, message: string) {
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, deletedAt: true } })
  if (!account || account.deletedAt || account.status !== 'ACTIVE') throw new BadRequestException(message)
}
