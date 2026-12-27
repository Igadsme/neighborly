import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { audit } from '../common/logger'
import { sanitizeText } from '../common/text'
import { PrismaService } from '../prisma/prisma.service'
import { hashInviteCode, newInviteCode, signupMode } from './signup-policy'

const DAY_MS = 24 * 60 * 60 * 1000

export interface CreateInviteInput {
  label: string
  maxUses?: number
  expiresInDays?: number
}

const inviteSelect = {
  id: true,
  label: true,
  maxUses: true,
  uses: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
  createdBy: { select: { id: true, profile: { select: { firstName: true, lastName: true } } } }
} as const

/**
 * Milestone 19 private beta invites. Staff make a code for a person or a
 * small group, pass it on themselves, and can revoke it. Only a digest of the
 * code is stored, so the list shows who it was for and how often it was used,
 * never the code.
 */
@Injectable()
export class BetaInvitesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actorId: string, input: CreateInviteInput) {
    await this.requireStaff(actorId)
    const code = newInviteCode()
    const invite = await this.prisma.betaInvite.create({
      data: {
        codeHash: hashInviteCode(code),
        label: sanitizeText(input.label, 120),
        maxUses: input.maxUses ?? 1,
        expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * DAY_MS) : null,
        createdById: actorId
      },
      select: inviteSelect
    })
    audit('beta_invite.created', { userId: actorId, inviteId: invite.id, maxUses: invite.maxUses })
    // The only time the code itself is returned.
    return { ...present(invite), code }
  }

  async list(actorId: string) {
    await this.requireStaff(actorId)
    const rows = await this.prisma.betaInvite.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: inviteSelect })
    return { signupMode: signupMode(), invites: rows.map(present) }
  }

  async revoke(actorId: string, id: string) {
    await this.requireStaff(actorId)
    const existing = await this.prisma.betaInvite.findUnique({ where: { id }, select: { id: true, revokedAt: true } })
    if (!existing) throw new NotFoundException('Invite not found')
    const invite = existing.revokedAt
      ? await this.prisma.betaInvite.findUniqueOrThrow({ where: { id }, select: inviteSelect })
      : await this.prisma.betaInvite.update({ where: { id }, data: { revokedAt: new Date() }, select: inviteSelect })
    if (!existing.revokedAt) audit('beta_invite.revoked', { userId: actorId, inviteId: id })
    return present(invite)
  }

  private async requireStaff(userId: string) {
    const role = await this.prisma.staffRoleAssignment.findFirst({
      where: { userId, role: { in: ['MODERATOR', 'ADMIN'] } },
      select: { role: true }
    })
    if (!role) throw new ForbiddenException('Staff access is required')
  }
}

type InviteRow = {
  id: string
  label: string
  maxUses: number
  uses: number
  expiresAt: Date | null
  revokedAt: Date | null
  createdAt: Date
  createdBy: { id: string; profile: { firstName: string; lastName: string } | null } | null
}

function present(row: InviteRow) {
  const now = Date.now()
  const status = row.revokedAt
    ? 'REVOKED'
    : row.expiresAt && row.expiresAt.getTime() <= now
      ? 'EXPIRED'
      : row.uses >= row.maxUses
        ? 'USED_UP'
        : 'ACTIVE'
  const name = row.createdBy?.profile ? `${row.createdBy.profile.firstName} ${row.createdBy.profile.lastName.slice(0, 1)}.`.trim() : null
  return {
    id: row.id,
    label: row.label,
    maxUses: row.maxUses,
    uses: row.uses,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    createdBy: row.createdBy ? { id: row.createdBy.id, name } : null,
    status
  }
}
