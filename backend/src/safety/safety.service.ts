import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, ReportTargetType, StaffRole } from '@prisma/client'
import { audit } from '../common/logger'
import { publicUserSelect } from '../common/public-user.select'
import { sanitizeOptional, sanitizeText } from '../common/text'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { TARGET_LABELS, isPostTarget, ownerOfTarget, postTable, readPreviews } from './report-targets'
import { CreateReportDto, ModerationActionDto, ModerationKindName, ReportStatusName, ReportTargetTypeName } from './dto'

const reportSelect = {
  id: true,
  targetType: true,
  targetId: true,
  reason: true,
  details: true,
  status: true,
  createdAt: true,
  updatedAt: true
} satisfies Prisma.ReportSelect

const staffReportSelect = {
  ...reportSelect,
  reporter: { select: publicUserSelect }
} satisfies Prisma.ReportSelect

/** Reviews and missions are hidden from their own staff screens. */
const HIDEABLE: ReportTargetType[] = [
  'LISTING',
  'COMMUNITY_POST',
  'MESSAGE',
  'HOUSING',
  'JOB',
  'SERVICE',
  'COMMUNITY_EVENT',
  'LOST_FOUND',
  'GIVEAWAY'
]

/** How a report reason reads in the note its owner gets. */
const REASON_WORDS: Record<string, string> = {
  SPAM: 'spam',
  SCAM: 'a possible scam',
  HARASSMENT: 'harassment',
  INAPPROPRIATE: 'inappropriate content',
  OTHER: 'breaking the community rules'
}
const QUEUE_PAGE = 200

@Injectable()
export class SafetyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxWriter
  ) {}

  async createReport(reporterId: string, input: CreateReportDto) {
    const ownerId = await this.assertReportable(reporterId, input.targetType, input.targetId)
    if (ownerId === reporterId) throw new ConflictException('You cannot report your own content')
    const details = input.details === undefined ? null : sanitizeText(input.details, 2000) || null
    const existing = await this.prisma.report.findUnique({
      where: {
        reporterId_targetType_targetId: {
          reporterId,
          targetType: input.targetType,
          targetId: input.targetId
        }
      },
      select: { id: true }
    })
    if (existing) throw new ConflictException('You already reported this')
    try {
      return await this.prisma.report.create({
        data: {
          reporterId,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
          details,
          status: 'OPEN'
        },
        select: reportSelect
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('You already reported this')
      }
      throw error
    }
  }

  listMine(reporterId: string) {
    return this.prisma.report.findMany({
      where: { reporterId },
      select: reportSelect,
      orderBy: { createdAt: 'desc' }
    })
  }

  async block(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) throw new ConflictException('You cannot block yourself')
    const person = await this.prisma.user.findFirst({
      where: { id: blockedId, deletedAt: null, status: { not: 'DELETED' } },
      select: { id: true }
    })
    if (!person) throw new NotFoundException('User not found')
    const existing = await this.prisma.blockedUser.findUnique({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      select: { id: true, createdAt: true }
    })
    if (existing) throw new ConflictException('This person is already blocked')
    const [row] = await this.prisma.$transaction([
      this.prisma.blockedUser.create({
        data: { blockerId, blockedId },
        select: { blockedId: true, createdAt: true }
      }),
      // Following ends in both directions, and unblocking does not bring it back.
      this.prisma.neighborFollow.deleteMany({
        where: {
          OR: [
            { followerId: blockerId, followedId: blockedId },
            { followerId: blockedId, followedId: blockerId }
          ]
        }
      })
    ])
    return { blocked: true, userId: row.blockedId, createdAt: row.createdAt }
  }

  async unblock(blockerId: string, blockedId: string) {
    const result = await this.prisma.blockedUser.deleteMany({ where: { blockerId, blockedId } })
    if (result.count === 0) throw new NotFoundException('Block not found')
    return { blocked: false, userId: blockedId }
  }

  listBlocks(blockerId: string) {
    return this.prisma.blockedUser.findMany({
      where: { blockerId },
      select: { blockedId: true, createdAt: true },
      orderBy: { createdAt: 'desc' }
    }).then(rows => rows.map(row => ({ userId: row.blockedId, createdAt: row.createdAt })))
  }

  async listQueue(actorId: string, status: ReportStatusName = 'OPEN') {
    await this.requireStaff(actorId)
    const reports = await this.prisma.report.findMany({
      where: { status },
      select: staffReportSelect,
      orderBy: { createdAt: 'asc' },
      take: QUEUE_PAGE
    })
    // Staff decide from the queue itself, so each report carries what was reported.
    const previews = await readPreviews(this.prisma, reports)
    return reports.map(report => ({ ...report, preview: previews.get(`${report.targetType}:${report.targetId}`) ?? null }))
  }

  async getReport(actorId: string, id: string) {
    await this.requireStaff(actorId)
    const report = await this.prisma.report.findUnique({ where: { id }, select: staffReportSelect })
    if (!report) throw new NotFoundException('Report not found')
    const previews = await readPreviews(this.prisma, [report])
    return { ...report, preview: previews.get(`${report.targetType}:${report.targetId}`) ?? null }
  }

  async act(actorId: string, reportId: string, input: ModerationActionDto) {
    await this.requireStaff(actorId)
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      select: { id: true, status: true, targetType: true, targetId: true }
    })
    if (!report) throw new NotFoundException('Report not found')
    if (report.status === 'RESOLVED' || report.status === 'DISMISSED') {
      const canRestore = input.kind === 'RESTORE_USER' && report.status === 'RESOLVED' && await this.targetIsSuspended(report)
      if (!canRestore) throw new ConflictException('This report is already closed')
    }
    const note = sanitizeOptional(input.note, 2000) || null
    if (input.kind === 'DISMISS' || input.kind === 'RESOLVE') {
      return this.closeReport(actorId, report.id, input.kind, input.kind === 'DISMISS' ? 'DISMISSED' : 'RESOLVED', note)
    }
    if (input.kind === 'HIDE') return this.hide(actorId, report, note)
    return this.changeAccount(actorId, report, input.kind, note)
  }

  private async assertReportable(reporterId: string, targetType: ReportTargetTypeName, targetId: string) {
    if (targetType === 'LISTING') {
      const listing = await this.prisma.listing.findFirst({
        where: { id: targetId, deletedAt: null, status: { in: ['PUBLISHED', 'RESERVED', 'SOLD', 'ARCHIVED'] } },
        select: { sellerId: true }
      })
      if (!listing) throw new NotFoundException('Report target not found')
      return listing.sellerId
    }
    if (targetType === 'USER') {
      const user = await this.prisma.user.findFirst({
        where: { id: targetId, deletedAt: null, status: { not: 'DELETED' } },
        select: { id: true }
      })
      if (!user) throw new NotFoundException('Report target not found')
      return user.id
    }
    if (targetType === 'MESSAGE') {
      const message = await this.prisma.message.findUnique({
        where: { id: targetId },
        select: { senderId: true, conversationId: true }
      })
      if (!message) throw new NotFoundException('Report target not found')
      const participant = await this.prisma.conversationParticipant.findUnique({
        where: { conversationId_userId: { conversationId: message.conversationId, userId: reporterId } },
        select: { userId: true }
      })
      if (!participant) throw new NotFoundException('Report target not found')
      return message.senderId
    }
    if (isPostTarget(targetType)) {
      const row = await postTable(this.prisma, targetType).read(targetId)
      if (!row || !row.live) throw new NotFoundException('Report target not found')
      return row.ownerId
    }
    const post = await this.prisma.communityPost.findFirst({
      where: { id: targetId, deletedAt: null, status: 'PUBLISHED' },
      select: { authorId: true }
    })
    if (!post) throw new NotFoundException('Report target not found')
    return post.authorId
  }

  private async requireStaff(userId: string) {
    const role = await this.prisma.staffRoleAssignment.findFirst({
      where: { userId, role: { in: ['MODERATOR', 'ADMIN'] } },
      select: { role: true }
    })
    if (!role) throw new ForbiddenException('Moderator access is required')
  }

  private async hasRole(userId: string, roles: StaffRole[]) {
    return (await this.prisma.staffRoleAssignment.count({ where: { userId, role: { in: roles } } })) > 0
  }

  private async closeReport(actorId: string, reportId: string, kind: ModerationKindName, status: 'DISMISSED' | 'RESOLVED', note: string | null) {
    const [report] = await this.prisma.$transaction([
      this.prisma.report.update({ where: { id: reportId }, data: { status }, select: reportSelect }),
      this.prisma.moderationAction.create({ data: { reportId, actorId, kind, note } })
    ])
    return report
  }

  private async hide(
    actorId: string,
    report: { id: string; targetType: ReportTargetType; targetId: string },
    note: string | null
  ) {
    if (!HIDEABLE.includes(report.targetType)) throw new ConflictException('This action does not apply to that report')
    const previews = await readPreviews(this.prisma, [report])
    const preview = previews.get(`${report.targetType}:${report.targetId}`)
    if (!preview) throw new NotFoundException('Report target not found')
    const now = new Date()
    return this.prisma.$transaction(async tx => {
      let changed: number
      if (report.targetType === 'LISTING') {
        changed = (await tx.listing.updateMany({ where: { id: report.targetId, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: now } })).count
      } else if (report.targetType === 'COMMUNITY_POST') {
        changed = (await tx.communityPost.updateMany({ where: { id: report.targetId, deletedAt: null }, data: { status: 'ARCHIVED', deletedAt: now } })).count
      } else if (report.targetType === 'MESSAGE') {
        changed = (await tx.message.updateMany({ where: { id: report.targetId, hiddenAt: null }, data: { hiddenAt: now } })).count
      } else if (isPostTarget(report.targetType)) {
        changed = (await postTable(tx as unknown as PrismaService, report.targetType).hide(report.targetId)).count
      } else {
        throw new ConflictException('This action does not apply to that report')
      }
      const closed = await tx.report.update({ where: { id: report.id }, data: { status: 'RESOLVED' }, select: reportSelect })
      await tx.moderationAction.create({ data: { reportId: report.id, actorId, kind: 'HIDE', note } })
      // The owner hears that it came down and why, once, and only when this
      // hide is what took it down. A staff note stays with staff.
      if (changed > 0 && preview.ownerId && preview.ownerId !== actorId) {
        const reason = await tx.report.findUnique({ where: { id: report.id }, select: { reason: true } })
        await this.outbox.record(
          DOMAIN_EVENTS.moderationContentHidden,
          {
            ownerId: preview.ownerId,
            targetType: report.targetType,
            targetId: report.targetId,
            label: TARGET_LABELS[report.targetType],
            title: preview.title,
            reason: REASON_WORDS[reason?.reason ?? 'OTHER'] ?? REASON_WORDS.OTHER
          },
          { actorId, dedupe: [report.targetType, report.targetId] },
          tx
        )
      }
      return closed
    })
  }

  private async changeAccount(
    actorId: string,
    report: { id: string; targetType: ReportTargetType; targetId: string },
    kind: Extract<ModerationKindName, 'SUSPEND_USER' | 'RESTORE_USER'>,
    note: string | null
  ) {
    const ownerId = await this.ownerOf(report.targetType, report.targetId)
    if (!ownerId) throw new NotFoundException('Report target not found')
    if (ownerId === actorId) throw new ConflictException('You cannot change your own account from this report')
    if ((await this.hasRole(ownerId, ['MODERATOR', 'ADMIN'])) && !(await this.hasRole(actorId, ['ADMIN']))) {
      throw new ForbiddenException('Only an admin can change another staff account')
    }
    const status = kind === 'SUSPEND_USER' ? 'SUSPENDED' : 'ACTIVE'
    const updated = await this.prisma.user.updateMany({
      where: { id: ownerId, deletedAt: null, status: { not: 'DELETED' } },
      data: { status }
    })
    if (updated.count === 0) throw new NotFoundException('Report target not found')
    const closed = await this.closeReport(actorId, report.id, kind, 'RESOLVED', note)
    audit(kind === 'SUSPEND_USER' ? 'moderation.suspend' : 'moderation.restore', {
      actorId,
      userId: ownerId,
      reportId: report.id
    })
    return closed
  }

  private async targetIsSuspended(report: { targetType: ReportTargetType; targetId: string }) {
    const ownerId = await this.ownerOf(report.targetType, report.targetId)
    if (!ownerId) return false
    const user = await this.prisma.user.findFirst({
      where: { id: ownerId, deletedAt: null, status: 'SUSPENDED' },
      select: { id: true }
    })
    return Boolean(user)
  }

  private ownerOf(targetType: ReportTargetType, targetId: string) {
    return ownerOfTarget(this.prisma, targetType, targetId)
  }
}
