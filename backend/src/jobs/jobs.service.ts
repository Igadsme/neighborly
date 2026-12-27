import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { assertNotBlocked } from '../common/blocks'
import { activeAccountWhere } from '../common/active-account'
import { assertGeoQuery, ilikeContains, orderByIds, pageWithinRadius } from '../common/geo-search'
import { rankedOrder, searchTerms, textMatchSql } from '../common/text-search'
import { centerFor, coarsen } from '../common/neighborhoods'
import { publicUserSelect } from '../common/public-user.select'
import { cleanList, cleanText, sanitizeText } from '../common/text'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { applicationsCloseAt, applicationsOpen, closingDayLabel } from './apply-by'
import { OutboxWriter } from '../events/outbox-writer'
import { PrismaService } from '../prisma/prisma.service'
import { ApplyJobDto, CreateJobDto, ListJobsQuery, UpdateJobDto } from './dto'

const publicJobSelect = {
  id: true,
  title: true,
  company: true,
  logoKey: true,
  description: true,
  responsibilities: true,
  employmentType: true,
  level: true,
  salary: true,
  location: true,
  remote: true,
  deadline: true,
  tags: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: publicUserSelect }
} satisfies Prisma.JobListingSelect

const applicationSelect = {
  id: true,
  jobId: true,
  message: true,
  createdAt: true,
  applicant: { select: publicUserSelect }
} satisfies Prisma.JobApplicationSelect

function presentJob<T extends { employmentType: string; logoKey: string | null; deadline?: string | null }>(row: T) {
  const { employmentType, logoKey, ...rest } = row
  const publicRow = rest as T & { verified?: boolean }
  delete publicRow.verified
  const closesAt = applicationsCloseAt(row.deadline)
  return {
    ...publicRow,
    type: employmentType,
    logo: logoKey,
    applicationsCloseAt: closesAt?.toISOString() ?? null,
    applicationsOpen: applicationsOpen(row.deadline)
  }
}

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxWriter
  ) {}

  async list(query: ListJobsQuery) {
    const origin = assertGeoQuery(query)
    // A text search goes through SQL so words match in any order, in the
    // singular, or with a small typo (common/text-search.ts).
    if (origin || searchTerms(query.query).length > 0) {
      const page = await pageWithinRadius(
        this.prisma,
        'JobListing',
        origin,
        jobRadiusExtra(query),
        query.limit,
        query.offset,
        rankedOrder(JOB_PRIMARY, JOB_SECONDARY, query.query, Boolean(origin))
      )
      if (page.ids.length === 0) return []
      const rows = await this.prisma.jobListing.findMany({
        where: { id: { in: page.ids } },
        select: publicJobSelect
      })
      return orderByIds(rows, page.ids).map(presentJob)
    }
    const rows = await this.prisma.jobListing.findMany({
      where: {
        status: 'PUBLISHED',
        deletedAt: null,
        owner: activeAccountWhere,
        ...(query.type ? { employmentType: query.type } : {}),
        ...(query.level ? { level: { contains: query.level, mode: 'insensitive' } } : {}),
        ...(query.remote ? { remote: query.remote } : {})
      },
      select: publicJobSelect,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset
    })
    return rows.map(presentJob)
  }

  async get(id: string) {
    const row = await this.prisma.jobListing.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere },
      select: publicJobSelect
    })
    if (!row) throw new NotFoundException('Job not found')
    return presentJob(row)
  }

  async create(ownerId: string, input: CreateJobDto) {
    const created = await this.prisma.jobListing.create({
      data: {
        ownerId,
        title: sanitizeText(input.title, 140),
        company: sanitizeText(input.company, 140),
        logoKey: cleanText(input.logoKey),
        description: sanitizeText(input.description),
        responsibilities: cleanList(input.responsibilities) ?? [],
        employmentType: input.type,
        level: input.level.trim(),
        salary: input.salary.trim(),
        location: input.location.trim(),
        remote: input.remote,
        deadline: cleanText(input.deadline),
        tags: cleanList(input.tags) ?? [],
        ...placeOf(input),
        status: 'PUBLISHED'
      },
      select: publicJobSelect
    })
    return presentJob(created)
  }

  async update(userId: string, id: string, input: UpdateJobDto) {
    await this.requireOwner(id, userId)
    await this.prisma.jobListing.update({
      where: { id },
      data: {
        title: input.title?.trim(),
        company: input.company?.trim(),
        logoKey: cleanText(input.logoKey),
        description: input.description?.trim(),
        responsibilities: cleanList(input.responsibilities),
        employmentType: input.type,
        level: input.level?.trim(),
        salary: input.salary?.trim(),
        location: input.location?.trim(),
        remote: input.remote,
        deadline: cleanText(input.deadline),
        tags: cleanList(input.tags),
        ...placeOf(input)
      }
    })
    return this.get(id)
  }

  async archive(userId: string, id: string) {
    await this.requireOwner(id, userId)
    await this.prisma.jobListing.update({ where: { id }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
    return { id, status: 'ARCHIVED' as const }
  }

  async apply(userId: string, jobId: string, input: ApplyJobDto) {
    const job = await this.prisma.jobListing.findFirst({
      where: { id: jobId, status: 'PUBLISHED', deletedAt: null, owner: activeAccountWhere },
      select: { ownerId: true, title: true, deadline: true }
    })
    if (!job) throw new NotFoundException('Job not found')
    if (job.ownerId === userId) throw new BadRequestException('You cannot apply to your own job')
    if (!applicationsOpen(job.deadline)) {
      throw new ConflictException(`Applications for this job closed on ${closingDayLabel(job.deadline)}.`)
    }
    await assertNotBlocked(this.prisma, userId, job.ownerId)
    const existing = await this.prisma.jobApplication.findUnique({
      where: { jobId_applicantId: { jobId, applicantId: userId } },
      select: applicationSelect
    })
    if (existing) return existing
    const application = await this.prisma.jobApplication.create({
      data: { jobId, applicantId: userId, message: cleanText(input.message) },
      select: applicationSelect
    })
    await this.outbox.record(
      DOMAIN_EVENTS.jobApplied,
      { jobId, jobTitle: job.title, recipientId: job.ownerId },
      { actorId: userId, dedupe: [application.id] }
    )
    return application
  }

  async listMyApplications(userId: string) {
    const rows = await this.prisma.jobApplication.findMany({
      where: { applicantId: userId, job: { deletedAt: null, status: 'PUBLISHED' } },
      select: { id: true, message: true, createdAt: true, job: { select: publicJobSelect } },
      orderBy: { createdAt: 'desc' }
    })
    return rows.map(row => ({ ...row, job: presentJob(row.job) }))
  }

  /** The employer's own postings, each with everyone who applied. */
  async listForEmployer(userId: string) {
    const rows = await this.prisma.jobListing.findMany({
      where: { ownerId: userId, deletedAt: null },
      select: {
        id: true,
        title: true,
        company: true,
        status: true,
        createdAt: true,
        applications: { select: applicationSelect, orderBy: { createdAt: 'desc' } }
      },
      orderBy: { createdAt: 'desc' }
    })
    return rows
  }

  async listApplicants(userId: string, jobId: string) {
    await this.requireOwner(jobId, userId)
    return this.prisma.jobApplication.findMany({
      where: { jobId },
      select: applicationSelect,
      orderBy: { createdAt: 'desc' }
    })
  }

  async toggleSave(userId: string, jobId: string) {
    await this.get(jobId)
    const existing = await this.prisma.jobSave.findUnique({ where: { userId_jobId: { userId, jobId } } })
    if (existing) {
      await this.prisma.jobSave.delete({ where: { userId_jobId: { userId, jobId } } })
      return { saved: false }
    }
    await this.prisma.jobSave.create({ data: { userId, jobId } })
    return { saved: true }
  }

  async listSaved(userId: string) {
    const rows = await this.prisma.jobSave.findMany({
      where: { userId, job: { deletedAt: null, status: 'PUBLISHED' } },
      select: { createdAt: true, job: { select: publicJobSelect } },
      orderBy: { createdAt: 'desc' }
    })
    return rows.map(row => ({ createdAt: row.createdAt, job: presentJob(row.job) }))
  }

  private async requireOwner(id: string, userId: string) {
    const row = await this.prisma.jobListing.findUnique({ where: { id }, select: { ownerId: true, deletedAt: true } })
    if (!row || row.deletedAt) throw new NotFoundException('Job not found')
    if (row.ownerId !== userId) throw new ForbiddenException('You can only change your own job')
  }
}

function jobRadiusExtra(query: ListJobsQuery): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`row.status = 'PUBLISHED'`]
  if (query.type) parts.push(Prisma.sql`row."employmentType" = ${query.type}`)
  if (query.level) parts.push(ilikeContains('row.level', query.level))
  if (query.remote) parts.push(Prisma.sql`row.remote = ${query.remote}`)
  const match = textMatchSql([...JOB_PRIMARY, ...JOB_SECONDARY], query.query)
  if (match) parts.push(match)
  return Prisma.join(parts, ' AND ')
}

const JOB_PRIMARY = ['row.title', 'row.company']
const JOB_SECONDARY = ['row.description', 'row.location', 'row."employmentType"']

/**
 * Coordinates from the free-text location: a known neighborhood, the city, or
 * nothing when it names neither, as "Remote" does. An edit that leaves the
 * location alone returns nothing, so it does not move the post.
 */
function placeOf(input: { latitude?: number; longitude?: number; location?: string }) {
  if (input.latitude !== undefined && input.longitude !== undefined) return coarsen(input.latitude, input.longitude)
  if (input.location === undefined) return {}
  return centerFor(input.location) ?? { latitude: null, longitude: null }
}
