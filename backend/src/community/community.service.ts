import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { assertNotBlocked } from '../common/blocks'
import { activeAccountWhere } from '../common/active-account'
import { publicUserSelect } from '../common/public-user.select'
import { cleanText, sanitizeText } from '../common/text'
import { reactionEmojis } from '../common/vertical-values'
import { PrismaService } from '../prisma/prisma.service'
import { DOMAIN_EVENTS } from '../events/domain-events'
import { OutboxWriter } from '../events/outbox-writer'
import { MessagingService, pairwiseConversationWhere } from '../messaging/messaging.service'
import {
  CreateCommentDto,
  CreateEventDto,
  CreateGiveawayDto,
  CreateLostFoundDto,
  CreatePostDto,
  ListLimitQuery,
  ListPostsQuery,
  ReactionDto,
  UpdateEventDto,
  UpdateGiveawayDto,
  UpdateLostFoundDto,
  UpdatePostDto
} from './dto'

const published = { status: 'PUBLISHED' as const, deletedAt: null }

const postSelect = {
  id: true,
  type: true,
  title: true,
  body: true,
  neighborhood: true,
  city: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  author: { select: publicUserSelect },
  reactions: { select: { emoji: true } },
  comments: { where: { deletedAt: null }, select: { id: true } }
} satisfies Prisma.CommunityPostSelect

const commentSelect = {
  id: true,
  postId: true,
  body: true,
  createdAt: true,
  author: { select: publicUserSelect }
} satisfies Prisma.CommunityCommentSelect

const eventSelect = {
  id: true,
  title: true,
  description: true,
  neighborhood: true,
  city: true,
  dateLabel: true,
  timeLabel: true,
  startsAt: true,
  imageKey: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  organizer: { select: publicUserSelect },
  _count: { select: { rsvps: true } }
} satisfies Prisma.CommunityEventSelect

const lostSelect = {
  id: true,
  kind: true,
  item: true,
  neighborhood: true,
  city: true,
  imageKey: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  author: { select: publicUserSelect }
} satisfies Prisma.LostFoundItemSelect

const giveawaySelect = {
  id: true,
  item: true,
  neighborhood: true,
  city: true,
  claimed: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  author: { select: publicUserSelect }
} satisfies Prisma.GiveawaySelect

function reactionCounts(reactions: { emoji: string }[]) {
  return {
    like: reactions.filter(reaction => reaction.emoji === reactionEmojis[0]).length,
    love: reactions.filter(reaction => reaction.emoji === reactionEmojis[1]).length,
    wow: reactions.filter(reaction => reaction.emoji === reactionEmojis[2]).length
  }
}

function presentPost<T extends { reactions: { emoji: string }[]; comments: { id: string }[] }>(row: T) {
  const { reactions, comments, ...rest } = row
  return { ...rest, reactions: reactionCounts(reactions), replies: comments.length }
}

function presentEvent<T extends { imageKey: string | null; _count: { rsvps: number } }>(row: T) {
  const { imageKey, _count, ...rest } = row
  return { ...rest, image: imageKey, attending: _count.rsvps }
}

function presentLost<T extends { kind: string; imageKey: string | null }>(row: T) {
  const { kind, imageKey, ...rest } = row
  return { ...rest, type: kind, image: imageKey }
}

function presentGiveaway<T extends { author: unknown }>(row: T) {
  return row
}

/** The name a neighbor already shows on their public card. */
function nameOf(user: { profile: { displayName: string | null; firstName: string | null } | null } | null | undefined) {
  return user?.profile?.firstName?.trim() || user?.profile?.displayName?.trim() || 'A neighbor'
}

/** What the opening message says when someone takes a giveaway. */
export function claimMessage(item: string) {
  return `Hi, I'd like to take "${item}". When would be a good time to pick it up?`
}

function upcoming(startsAt: string | undefined) {
  if (startsAt === undefined) return undefined
  const date = new Date(startsAt)
  if (date.getTime() <= Date.now()) throw new BadRequestException('Choose a start time in the future')
  return date
}

@Injectable()
export class CommunityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxWriter,
    private readonly messaging: MessagingService
  ) {}

  private async displayName(userId: string) {
    return nameOf(await this.prisma.user.findUnique({ where: { id: userId }, select: publicUserSelect }))
  }

  async summary() {
    const [neighbors, posts, events] = await Promise.all([
      this.prisma.user.count({ where: activeAccountWhere }),
      this.prisma.communityPost.count({ where: { ...published, author: activeAccountWhere } }),
      this.prisma.communityEvent.count({ where: { ...published, organizer: activeAccountWhere } })
    ])
    return { neighbors, posts, events }
  }

  async listPosts(query: ListPostsQuery) {
    const rows = await this.prisma.communityPost.findMany({
      where: { ...published, author: activeAccountWhere, ...(query.type ? { type: query.type } : {}) },
      select: postSelect,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset
    })
    return rows.map(presentPost)
  }

  async getPost(id: string) {
    const row = await this.prisma.communityPost.findFirst({
      where: { id, ...published, author: activeAccountWhere },
      select: postSelect
    })
    if (!row) throw new NotFoundException('Community post not found')
    return presentPost(row)
  }

  async createPost(authorId: string, input: CreatePostDto) {
    const created = await this.prisma.communityPost.create({
      data: {
        authorId,
        type: input.type,
        title: sanitizeText(input.title, 200),
        body: sanitizeText(input.body),
        neighborhood: input.neighborhood.trim(),
        city: cleanText(input.city),
        status: 'PUBLISHED'
      },
      select: postSelect
    })
    return presentPost(created)
  }

  async updatePost(userId: string, id: string, input: UpdatePostDto) {
    await this.requireAuthor(this.prisma.communityPost, id, userId, 'Community post not found', 'You can only change your own post')
    await this.prisma.communityPost.update({
      where: { id },
      data: {
        type: input.type,
        title: input.title?.trim(),
        body: input.body?.trim(),
        neighborhood: input.neighborhood?.trim(),
        city: cleanText(input.city)
      }
    })
    return this.getPost(id)
  }

  async archivePost(userId: string, id: string) {
    await this.requireAuthor(this.prisma.communityPost, id, userId, 'Community post not found', 'You can only change your own post')
    await this.prisma.communityPost.update({ where: { id }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
    return { id, status: 'ARCHIVED' as const }
  }

  async react(userId: string, postId: string, input: ReactionDto) {
    const post = await this.getPost(postId)
    await assertNotBlocked(this.prisma, userId, post.author.id)
    const where = { postId_userId: { postId, userId } }
    const existing = await this.prisma.communityReaction.findUnique({ where })
    if (existing?.emoji === input.emoji) await this.prisma.communityReaction.delete({ where })
    else if (existing) await this.prisma.communityReaction.update({ where, data: { emoji: input.emoji } })
    else {
      await this.prisma.communityReaction.create({ data: { postId, userId, emoji: input.emoji } })
      // Only the first reaction from each neighbor is news. Changing or taking
      // it back again is not, and the dedupe key keeps a toggle from repeating.
      if (post.author.id !== userId) {
        await this.outbox.record(
          DOMAIN_EVENTS.communityPostReacted,
          { postId, postTitle: post.title, recipientId: post.author.id, actorName: await this.displayName(userId) },
          { actorId: userId, dedupe: [postId, userId] }
        )
      }
    }
    return this.getPost(postId)
  }

  /** Lets the feed show which reaction is the reader's own. */
  listMyReactions(userId: string) {
    return this.prisma.communityReaction.findMany({
      where: { userId, post: published },
      select: { postId: true, emoji: true },
      orderBy: { createdAt: 'desc' },
      take: 500
    })
  }

  listComments(postId: string) {
    return this.prisma.communityComment.findMany({
      where: { postId, deletedAt: null, author: activeAccountWhere, post: { ...published, author: activeAccountWhere } },
      select: commentSelect,
      orderBy: { createdAt: 'asc' }
    })
  }

  async createComment(userId: string, postId: string, input: CreateCommentDto) {
    const post = await this.getPost(postId)
    await assertNotBlocked(this.prisma, userId, post.author.id)
    const body = sanitizeText(input.body, 4000)
    if (!body) throw new BadRequestException('Comment body is required')
    const comment = await this.prisma.communityComment.create({
      data: { postId, authorId: userId, body },
      select: commentSelect
    })
    if (post.author.id !== userId) {
      await this.outbox.record(
        DOMAIN_EVENTS.communityPostReplied,
        { postId, postTitle: post.title, recipientId: post.author.id, actorName: nameOf(comment.author) },
        { actorId: userId, dedupe: [comment.id] }
      )
    }
    return comment
  }

  async listEvents(query: ListLimitQuery) {
    const rows = await this.prisma.communityEvent.findMany({
      where: {
        ...published,
        organizer: activeAccountWhere,
        // Listed until the day after it starts. Older rows have no start time.
        OR: [{ startsAt: null }, { startsAt: { gte: new Date(Date.now() - 86_400_000) } }]
      },
      select: eventSelect,
      orderBy: [{ startsAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: query.limit,
      skip: query.offset
    })
    return rows.map(presentEvent)
  }

  async getEvent(id: string) {
    const row = await this.prisma.communityEvent.findFirst({
      where: { id, ...published, organizer: activeAccountWhere },
      select: eventSelect
    })
    if (!row) throw new NotFoundException('Event not found')
    return presentEvent(row)
  }

  async createEvent(organizerId: string, input: CreateEventDto) {
    const created = await this.prisma.communityEvent.create({
      data: {
        organizerId,
        title: input.title.trim(),
        description: cleanText(input.description),
        neighborhood: input.neighborhood.trim(),
        city: cleanText(input.city),
        dateLabel: input.dateLabel.trim(),
        timeLabel: input.timeLabel.trim(),
        startsAt: upcoming(input.startsAt),
        imageKey: cleanText(input.imageKey),
        status: 'PUBLISHED'
      },
      select: eventSelect
    })
    return presentEvent(created)
  }

  async updateEvent(userId: string, id: string, input: UpdateEventDto) {
    await this.requireOrganizer(id, userId)
    const before = await this.prisma.communityEvent.findUniqueOrThrow({
      where: { id },
      select: { dateLabel: true, timeLabel: true, startsAt: true }
    })
    const updated = await this.prisma.communityEvent.update({
      where: { id },
      data: {
        title: input.title?.trim(),
        description: cleanText(input.description),
        neighborhood: input.neighborhood?.trim(),
        city: cleanText(input.city),
        dateLabel: input.dateLabel?.trim(),
        timeLabel: input.timeLabel?.trim(),
        startsAt: upcoming(input.startsAt),
        imageKey: cleanText(input.imageKey)
      },
      select: { title: true, dateLabel: true, timeLabel: true, startsAt: true, updatedAt: true }
    })
    const moved =
      updated.dateLabel !== before.dateLabel ||
      updated.timeLabel !== before.timeLabel ||
      (updated.startsAt?.getTime() ?? null) !== (before.startsAt?.getTime() ?? null)
    if (moved) {
      await this.outbox.record(
        DOMAIN_EVENTS.communityEventChanged,
        {
          eventId: id,
          eventTitle: updated.title,
          recipientIds: await this.attendeeIds(id),
          actorName: await this.displayName(userId),
          dateLabel: updated.dateLabel,
          timeLabel: updated.timeLabel
        },
        { actorId: userId, dedupe: [id, updated.updatedAt.toISOString()] }
      )
    }
    return this.getEvent(id)
  }

  async archiveEvent(userId: string, id: string) {
    await this.requireOrganizer(id, userId)
    const event = await this.prisma.communityEvent.update({
      where: { id },
      data: { status: 'ARCHIVED', deletedAt: new Date() },
      select: { title: true }
    })
    // Everyone who said they were going hears that it is off, so nobody
    // turns up to an event that no longer exists.
    await this.outbox.record(
      DOMAIN_EVENTS.communityEventCancelled,
      { eventId: id, eventTitle: event.title, recipientIds: await this.attendeeIds(id), actorName: await this.displayName(userId) },
      { actorId: userId, dedupe: [id] }
    )
    return { id, status: 'ARCHIVED' as const }
  }

  private async attendeeIds(eventId: string) {
    const rows = await this.prisma.communityEventRsvp.findMany({ where: { eventId }, select: { userId: true } })
    return rows.map(row => row.userId)
  }

  /** Events the member said they are going to, so the button survives a reload. */
  async listAttending(userId: string) {
    const rows = await this.prisma.communityEventRsvp.findMany({ where: { userId }, select: { eventId: true } })
    return rows.map(row => row.eventId)
  }

  async toggleRsvp(userId: string, eventId: string) {
    const { organizer, title } = await this.getEvent(eventId)
    await assertNotBlocked(this.prisma, userId, organizer.id)
    const where = { eventId_userId: { eventId, userId } }
    const existing = await this.prisma.communityEventRsvp.findUnique({ where })
    if (existing) await this.prisma.communityEventRsvp.delete({ where })
    else {
      await this.prisma.communityEventRsvp.create({ data: { eventId, userId } })
      // The organizer hears once per neighbor, however often they toggle.
      if (organizer.id !== userId) {
        await this.outbox.record(
          DOMAIN_EVENTS.communityEventRsvped,
          { eventId, eventTitle: title, recipientIds: [organizer.id], actorName: await this.displayName(userId) },
          { actorId: userId, dedupe: [eventId, userId] }
        )
      }
    }
    const event = await this.getEvent(eventId)
    return { attending: !existing, attendingCount: event.attending }
  }

  async listLostFound(query: ListLimitQuery) {
    const rows = await this.prisma.lostFoundItem.findMany({
      where: { ...published, author: activeAccountWhere },
      select: lostSelect,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset
    })
    return rows.map(presentLost)
  }

  async getLostFound(id: string) {
    const row = await this.prisma.lostFoundItem.findFirst({
      where: { id, ...published, author: activeAccountWhere },
      select: lostSelect
    })
    if (!row) throw new NotFoundException('Lost and found item not found')
    return presentLost(row)
  }

  async createLostFound(authorId: string, input: CreateLostFoundDto) {
    const created = await this.prisma.lostFoundItem.create({
      data: {
        authorId,
        kind: input.type,
        item: input.item.trim(),
        neighborhood: input.neighborhood.trim(),
        city: cleanText(input.city),
        imageKey: cleanText(input.imageKey),
        status: 'PUBLISHED'
      },
      select: lostSelect
    })
    return presentLost(created)
  }

  async updateLostFound(userId: string, id: string, input: UpdateLostFoundDto) {
    await this.requireAuthor(this.prisma.lostFoundItem, id, userId, 'Lost and found item not found', 'You can only change your own lost and found post')
    await this.prisma.lostFoundItem.update({
      where: { id },
      data: {
        kind: input.type,
        item: input.item?.trim(),
        neighborhood: input.neighborhood?.trim(),
        city: cleanText(input.city),
        imageKey: cleanText(input.imageKey)
      }
    })
    return this.getLostFound(id)
  }

  async archiveLostFound(userId: string, id: string) {
    await this.requireAuthor(this.prisma.lostFoundItem, id, userId, 'Lost and found item not found', 'You can only change your own lost and found post')
    await this.prisma.lostFoundItem.update({ where: { id }, data: { status: 'ARCHIVED', deletedAt: new Date() } })
    return { id, status: 'ARCHIVED' as const }
  }

  async listGiveaways(query: ListLimitQuery) {
    const rows = await this.prisma.giveaway.findMany({
      where: { ...published, author: activeAccountWhere },
      select: giveawaySelect,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset
    })
    return rows.map(presentGiveaway)
  }

  async getGiveaway(id: string) {
    const row = await this.prisma.giveaway.findFirst({
      where: { id, ...published, author: activeAccountWhere },
      select: giveawaySelect
    })
    if (!row) throw new NotFoundException('Giveaway not found')
    return presentGiveaway(row)
  }

  async createGiveaway(authorId: string, input: CreateGiveawayDto) {
    const created = await this.prisma.giveaway.create({
      data: {
        authorId,
        item: input.item.trim(),
        neighborhood: input.neighborhood.trim(),
        city: cleanText(input.city),
        status: 'PUBLISHED'
      },
      select: giveawaySelect
    })
    return presentGiveaway(created)
  }

  async updateGiveaway(userId: string, id: string, input: UpdateGiveawayDto) {
    await this.requireAuthor(this.prisma.giveaway, id, userId, 'Giveaway not found', 'You can only change your own giveaway')
    await this.prisma.giveaway.update({
      where: { id },
      data: {
        item: input.item?.trim(),
        neighborhood: input.neighborhood?.trim(),
        city: cleanText(input.city)
      }
    })
    return this.getGiveaway(id)
  }

  async archiveGiveaway(userId: string, id: string) {
    await this.requireAuthor(this.prisma.giveaway, id, userId, 'Giveaway not found', 'You can only change your own giveaway')
    const row = await this.prisma.giveaway.update({
      where: { id },
      data: { status: 'ARCHIVED', deletedAt: new Date() },
      select: { item: true, claimedById: true }
    })
    if (row.claimedById) {
      await this.outbox.record(
        DOMAIN_EVENTS.giveawayWithdrawn,
        { giveawayId: id, item: row.item, recipientId: row.claimedById, actorName: await this.displayName(userId) },
        { actorId: userId, dedupe: [id] }
      )
    }
    return { id, status: 'ARCHIVED' as const }
  }

  /**
   * The giver's own giveaways, with who is taking each one and the
   * conversation to arrange it in. Nobody else sees who claimed what.
   */
  async listMyGiveaways(userId: string) {
    const rows = await this.prisma.giveaway.findMany({
      where: { authorId: userId, ...published },
      select: { ...giveawaySelect, claimedBy: { select: publicUserSelect } },
      orderBy: { createdAt: 'desc' },
      take: 100
    })
    return Promise.all(rows.map(async row => ({ ...row, conversationId: await this.conversationWith(userId, row.claimedBy?.id) })))
  }

  /** Giveaways the member said they would take, with the conversation for each. */
  async listMyClaims(userId: string) {
    const rows = await this.prisma.giveaway.findMany({
      where: { claimedById: userId, ...published, author: activeAccountWhere },
      select: giveawaySelect,
      orderBy: { updatedAt: 'desc' },
      take: 100
    })
    return Promise.all(rows.map(async row => ({ ...row, conversationId: await this.conversationWith(userId, row.author.id) })))
  }

  private async conversationWith(userId: string, otherId: string | undefined) {
    if (!otherId) return null
    const conversation = await this.prisma.conversation.findFirst({
      where: pairwiseConversationWhere(userId, otherId),
      orderBy: { updatedAt: 'desc' },
      select: { id: true }
    })
    return conversation?.id ?? null
  }

  /**
   * Takes a giveaway. The first claim wins. The claimer gets a conversation
   * with the giver, opened with a short message in their name, and the giver
   * is told who is taking it and where to reply.
   */
  async claimGiveaway(userId: string, id: string) {
    const giveaway = await this.prisma.giveaway.findUnique({ where: { id }, select: { authorId: true, item: true } })
    if (giveaway?.authorId === userId) throw new BadRequestException('You cannot claim your own giveaway')
    if (giveaway) await assertNotBlocked(this.prisma, userId, giveaway.authorId)
    const updated = await this.prisma.giveaway.updateMany({
      where: { id, claimed: false, ...published, author: activeAccountWhere },
      data: { claimed: true, claimedById: userId }
    })
    if (updated.count === 0) {
      const existing = await this.prisma.giveaway.findUnique({
        where: { id },
        select: { claimed: true, claimedById: true, deletedAt: true, status: true, authorId: true }
      })
      if (!existing || existing.deletedAt || existing.status !== 'PUBLISHED') throw new NotFoundException('Giveaway not found')
      if (existing.claimed && existing.claimedById === userId) {
        return {
          claimed: true,
          giveaway: await this.getGiveaway(id),
          conversationId: await this.conversationWith(userId, existing.authorId)
        }
      }
      if (existing.claimed) throw new ConflictException('This giveaway has already been claimed')
      throw new NotFoundException('Giveaway not found')
    }
    const { authorId, item } = giveaway!
    const { conversation } = await this.messaging.createConversation(userId, { participantId: authorId, body: claimMessage(item) })
    await this.outbox.record(
      DOMAIN_EVENTS.giveawayClaimed,
      { giveawayId: id, item, recipientId: authorId, actorName: await this.displayName(userId), conversationId: conversation.id },
      { actorId: userId, dedupe: [id, userId] }
    )
    return { claimed: true, giveaway: await this.getGiveaway(id), conversationId: conversation.id }
  }

  private async requireOrganizer(id: string, userId: string) {
    const row = await this.prisma.communityEvent.findUnique({ where: { id }, select: { organizerId: true, deletedAt: true } })
    if (!row || row.deletedAt) throw new NotFoundException('Event not found')
    if (row.organizerId !== userId) throw new ForbiddenException('You can only change your own event')
  }

  private async requireAuthor(
    model: { findUnique: (args: { where: { id: string }; select: { authorId: true; deletedAt: true } }) => Promise<{ authorId: string; deletedAt: Date | null } | null> },
    id: string,
    userId: string,
    missing: string,
    forbidden: string
  ) {
    const row = await model.findUnique({ where: { id }, select: { authorId: true, deletedAt: true } })
    if (!row || row.deletedAt) throw new NotFoundException(missing)
    if (row.authorId !== userId) throw new ForbiddenException(forbidden)
  }
}
