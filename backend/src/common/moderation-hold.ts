import { ForbiddenException } from '@nestjs/common'
import type { PrismaService } from '../prisma/prisma.service'

export async function isHiddenByStaff(prisma: PrismaService, listingId: string) {
  const action = await prisma.moderationAction.findFirst({
    where: { kind: 'HIDE', report: { targetType: 'LISTING', targetId: listingId } },
    select: { id: true }
  })
  return action !== null
}

/**
 * A moderator hides a listing by archiving it, which is also what its seller
 * does to put it away. Only the seller's own archiving can be undone by the
 * seller, so a hide that staff recorded keeps the listing down.
 */
export async function assertNotHiddenByStaff(prisma: PrismaService, listingId: string) {
  if (!(await isHiddenByStaff(prisma, listingId))) return
  throw new ForbiddenException('A moderator removed this listing, so it cannot be published again')
}
