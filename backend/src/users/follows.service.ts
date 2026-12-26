import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { activeAccountWhere } from '../common/active-account'
import { assertNotBlocked } from '../common/blocks'
import { publicUserSelect } from '../common/public-user.select'
import { PrismaService } from '../prisma/prisma.service'

const SUGGESTION_LIMIT = 6

/** Nobody is suggested, or listed, to someone they blocked or were blocked by. */
function notBlockedWith(userId: string): Prisma.UserWhereInput {
  return {
    blocksGiven: { none: { blockedId: userId } },
    blocksReceived: { none: { blockerId: userId } }
  }
}

const neighborSelect = {
  ...publicUserSelect,
  passportPrivacy: { select: { showNeighborhood: true, showCity: true } }
} satisfies Prisma.UserSelect

type Neighbor = Prisma.UserGetPayload<{ select: typeof neighborSelect }>

/** Leaves out the place of a member who hides it on their passport. */
function presentNeighbor({ passportPrivacy, ...person }: Neighbor) {
  if (!person.profile) return person
  return {
    ...person,
    profile: {
      ...person.profile,
      neighborhood: passportPrivacy?.showNeighborhood === false ? null : person.profile.neighborhood,
      city: passportPrivacy?.showCity === false ? null : person.profile.city
    }
  }
}

/** Following is one-way and private: only the follower sees whom they follow. */
@Injectable()
export class FollowsService {
  constructor(private readonly prisma: PrismaService) {}

  async follow(followerId: string, followedId: string) {
    if (followerId === followedId) throw new BadRequestException('You cannot follow yourself')
    const person = await this.prisma.user.findFirst({
      where: { id: followedId, ...activeAccountWhere },
      select: { id: true }
    })
    if (!person) throw new NotFoundException('Member not found')
    await assertNotBlocked(this.prisma, followerId, followedId)
    await this.prisma.neighborFollow.createMany({ data: [{ followerId, followedId }], skipDuplicates: true })
    return { following: true }
  }

  async unfollow(followerId: string, followedId: string) {
    await this.prisma.neighborFollow.deleteMany({ where: { followerId, followedId } })
    return { following: false }
  }

  async listFollowing(followerId: string) {
    const rows = await this.prisma.neighborFollow.findMany({
      where: { followerId, followed: { ...activeAccountWhere, ...notBlockedWith(followerId) } },
      select: { createdAt: true, followed: { select: neighborSelect } },
      orderBy: { createdAt: 'desc' }
    })
    return rows.map(row => ({ createdAt: row.createdAt, person: presentNeighbor(row.followed) }))
  }

  /**
   * Members with something published, the reader's own neighborhood first. A
   * member who hides their neighborhood is never matched by it.
   */
  async suggestions(userId: string) {
    const me = await this.prisma.profile.findUnique({ where: { userId }, select: { neighborhood: true } })
    const base: Prisma.UserWhereInput = {
      ...activeAccountWhere,
      ...notBlockedWith(userId),
      id: { not: userId },
      profile: { isNot: null },
      followers: { none: { followerId: userId } },
      listings: { some: { status: 'PUBLISHED', deletedAt: null } }
    }
    const nearby: Prisma.UserWhereInput = {
      profile: { is: { neighborhood: { equals: me?.neighborhood ?? '', mode: 'insensitive' } } },
      NOT: { passportPrivacy: { is: { showNeighborhood: false } } }
    }
    const order = { orderBy: { createdAt: 'desc' as const }, take: SUGGESTION_LIMIT, select: neighborSelect }
    const near = me?.neighborhood ? await this.prisma.user.findMany({ where: { AND: [base, nearby] }, ...order }) : []
    const rest =
      near.length < SUGGESTION_LIMIT
        ? await this.prisma.user.findMany({
            where: { AND: [base, { id: { notIn: near.map(row => row.id) } }] },
            ...order,
            take: SUGGESTION_LIMIT - near.length
          })
        : []
    return [...near, ...rest].map(presentNeighbor)
  }
}
