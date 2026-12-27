import { ReportTargetType } from '@prisma/client'
import { sanitizeText } from '../common/text'
import { PrismaService } from '../prisma/prisma.service'

/**
 * What staff see about a reported thing: what it is, who owns it, a few
 * words of it, and where to open it. `kind` names the page that shows it, in
 * the same words site-wide search uses, so the app links it the same way.
 */
export interface ReportPreview {
  kind: string | null
  title: string | null
  excerpt: string | null
  ownerId: string | null
  ownerName: string | null
  /** Staff or the owner already took it down. */
  hidden: boolean
  /** The account's status, for a reported member. */
  status?: string
}

/** The plain name of a reported thing, for staff and for its owner. */
export const TARGET_LABELS: Record<ReportTargetType, string> = {
  LISTING: 'listing',
  USER: 'profile',
  MESSAGE: 'message',
  COMMUNITY_POST: 'community post',
  REVIEW: 'review',
  MISSION: 'mission',
  MISSION_PARTICIPANT: 'mission sign-up',
  HOUSING: 'home listing',
  JOB: 'job post',
  SERVICE: 'service',
  COMMUNITY_EVENT: 'event',
  LOST_FOUND: 'lost and found post',
  GIVEAWAY: 'giveaway'
}

/** Posts that live in their own table with a status, an owner and a soft delete. */
export const POST_TARGETS = ['HOUSING', 'JOB', 'SERVICE', 'COMMUNITY_EVENT', 'LOST_FOUND', 'GIVEAWAY'] as const
export type PostTargetType = (typeof POST_TARGETS)[number]

export function isPostTarget(type: ReportTargetType): type is PostTargetType {
  return (POST_TARGETS as readonly string[]).includes(type)
}

interface PostRow {
  ownerId: string
  title: string
  excerpt: string | null
  live: boolean
}

const liveWhere = { deletedAt: null, status: 'PUBLISHED' } as const

/**
 * The six kinds of post share a shape but not a table, so each one says how
 * to read it and how to take it down. A reporter can only report a post
 * anyone can see; staff see a post however it stands now.
 */
export function postTable(prisma: PrismaService, type: PostTargetType) {
  switch (type) {
    case 'HOUSING':
      return {
        kind: 'housing',
        async read(id: string): Promise<PostRow | null> {
          const row = await prisma.housingListing.findUnique({
            where: { id },
            select: { ownerId: true, title: true, description: true, status: true, deletedAt: true }
          })
          return row && { ownerId: row.ownerId, title: row.title, excerpt: row.description, live: !row.deletedAt && row.status === 'PUBLISHED' }
        },
        hide: (id: string) => prisma.housingListing.updateMany({ where: { id, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
      }
    case 'JOB':
      return {
        kind: 'job',
        async read(id: string): Promise<PostRow | null> {
          const row = await prisma.jobListing.findUnique({
            where: { id },
            select: { ownerId: true, title: true, company: true, description: true, status: true, deletedAt: true }
          })
          return row && { ownerId: row.ownerId, title: `${row.title} at ${row.company}`, excerpt: row.description, live: !row.deletedAt && row.status === 'PUBLISHED' }
        },
        hide: (id: string) => prisma.jobListing.updateMany({ where: { id, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
      }
    case 'SERVICE':
      return {
        kind: 'service',
        async read(id: string): Promise<PostRow | null> {
          const row = await prisma.serviceListing.findUnique({
            where: { id },
            select: { ownerId: true, title: true, description: true, status: true, deletedAt: true }
          })
          return row && { ownerId: row.ownerId, title: row.title, excerpt: row.description, live: !row.deletedAt && row.status === 'PUBLISHED' }
        },
        hide: (id: string) => prisma.serviceListing.updateMany({ where: { id, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
      }
    case 'COMMUNITY_EVENT':
      return {
        kind: 'event',
        async read(id: string): Promise<PostRow | null> {
          const row = await prisma.communityEvent.findUnique({
            where: { id },
            select: { organizerId: true, title: true, description: true, status: true, deletedAt: true }
          })
          return row && { ownerId: row.organizerId, title: row.title, excerpt: row.description, live: !row.deletedAt && row.status === 'PUBLISHED' }
        },
        hide: (id: string) => prisma.communityEvent.updateMany({ where: { id, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
      }
    case 'LOST_FOUND':
      return {
        kind: 'lost_found',
        async read(id: string): Promise<PostRow | null> {
          const row = await prisma.lostFoundItem.findUnique({
            where: { id },
            select: { authorId: true, item: true, kind: true, status: true, deletedAt: true }
          })
          return row && {
            ownerId: row.authorId,
            title: `${row.kind === 'found' ? 'Found' : 'Lost'}: ${row.item}`,
            excerpt: null,
            live: !row.deletedAt && row.status === 'PUBLISHED'
          }
        },
        hide: (id: string) => prisma.lostFoundItem.updateMany({ where: { id, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
      }
    case 'GIVEAWAY':
      return {
        kind: 'giveaway',
        async read(id: string): Promise<PostRow | null> {
          const row = await prisma.giveaway.findUnique({
            where: { id },
            select: { authorId: true, item: true, status: true, deletedAt: true }
          })
          return row && { ownerId: row.authorId, title: `Free: ${row.item}`, excerpt: null, live: !row.deletedAt && row.status === 'PUBLISHED' }
        },
        hide: (id: string) => prisma.giveaway.updateMany({ where: { id, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
      }
  }
}

/** Reads every reported thing in one query per kind, so a long queue stays quick. */
export async function readPreviews(
  prisma: PrismaService,
  targets: Array<{ targetType: ReportTargetType; targetId: string }>
): Promise<Map<string, ReportPreview>> {
  const byType = new Map<ReportTargetType, string[]>()
  for (const target of targets) {
    const ids = byType.get(target.targetType) ?? []
    if (!ids.includes(target.targetId)) ids.push(target.targetId)
    byType.set(target.targetType, ids)
  }
  const found = new Map<string, Omit<ReportPreview, 'ownerName'>>()
  const put = (type: ReportTargetType, id: string, preview: Omit<ReportPreview, 'ownerName'>) =>
    found.set(`${type}:${id}`, { ...preview, excerpt: preview.excerpt ? sanitizeText(preview.excerpt, 240) || null : null })

  await Promise.all(
    [...byType.entries()].map(async ([type, ids]) => {
      if (type === 'LISTING') {
        const rows = await prisma.listing.findMany({
          where: { id: { in: ids } },
          select: { id: true, sellerId: true, title: true, description: true, status: true, deletedAt: true, borrowable: true }
        })
        for (const row of rows) {
          put(type, row.id, {
            kind: row.borrowable ? 'borrow' : 'listing',
            title: row.title,
            excerpt: row.description,
            ownerId: row.sellerId,
            hidden: Boolean(row.deletedAt) || row.status === 'ARCHIVED'
          })
        }
      } else if (type === 'USER') {
        const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })
        for (const row of rows) {
          put(type, row.id, { kind: 'profile', title: null, excerpt: null, ownerId: row.id, hidden: row.status !== 'ACTIVE', status: row.status })
        }
      } else if (type === 'MESSAGE') {
        // Staff read the reported message itself, never the conversation around it.
        const rows = await prisma.message.findMany({ where: { id: { in: ids } }, select: { id: true, senderId: true, body: true, hiddenAt: true } })
        for (const row of rows) {
          put(type, row.id, { kind: null, title: null, excerpt: row.body, ownerId: row.senderId, hidden: Boolean(row.hiddenAt) })
        }
      } else if (type === 'COMMUNITY_POST') {
        const rows = await prisma.communityPost.findMany({
          where: { id: { in: ids } },
          select: { id: true, authorId: true, title: true, body: true, status: true, deletedAt: true }
        })
        for (const row of rows) {
          put(type, row.id, { kind: 'post', title: row.title, excerpt: row.body, ownerId: row.authorId, hidden: Boolean(row.deletedAt) || row.status !== 'PUBLISHED' })
        }
      } else if (type === 'REVIEW') {
        const rows = await prisma.review.findMany({ where: { id: { in: ids } }, select: { id: true, authorId: true, body: true, hiddenAt: true } })
        for (const row of rows) {
          put(type, row.id, { kind: null, title: null, excerpt: row.body, ownerId: row.authorId, hidden: Boolean(row.hiddenAt) })
        }
      } else if (type === 'MISSION') {
        const rows = await prisma.neighborhoodMission.findMany({
          where: { id: { in: ids } },
          select: { id: true, organizerId: true, title: true, description: true, status: true }
        })
        for (const row of rows) {
          put(type, row.id, {
            kind: 'mission',
            title: row.title,
            excerpt: row.description,
            ownerId: row.organizerId,
            hidden: !['PUBLISHED', 'COMPLETED'].includes(row.status)
          })
        }
      } else if (type === 'MISSION_PARTICIPANT') {
        const rows = await prisma.missionParticipant.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true, status: true } })
        for (const row of rows) put(type, row.id, { kind: null, title: null, excerpt: null, ownerId: row.userId, hidden: false, status: row.status })
      } else if (isPostTarget(type)) {
        const table = postTable(prisma, type)
        await Promise.all(
          ids.map(async id => {
            const row = await table.read(id)
            if (row) put(type, id, { kind: table.kind, title: row.title, excerpt: row.excerpt, ownerId: row.ownerId, hidden: !row.live })
          })
        )
      }
    })
  )

  const ownerIds = [...new Set([...found.values()].map(preview => preview.ownerId).filter((id): id is string => Boolean(id)))]
  const owners = ownerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: ownerIds } },
        select: { id: true, profile: { select: { displayName: true, firstName: true } } }
      })
    : []
  const names = new Map(owners.map(owner => [owner.id, owner.profile?.displayName || owner.profile?.firstName || null]))
  const previews = new Map<string, ReportPreview>()
  for (const [key, preview] of found) {
    previews.set(key, { ...preview, ownerName: preview.ownerId ? names.get(preview.ownerId) ?? null : null })
  }
  return previews
}

/** Who owns a reported thing, so suspending reaches the right account. */
export async function ownerOfTarget(prisma: PrismaService, targetType: ReportTargetType, targetId: string) {
  const previews = await readPreviews(prisma, [{ targetType, targetId }])
  return previews.get(`${targetType}:${targetId}`)?.ownerId ?? null
}
