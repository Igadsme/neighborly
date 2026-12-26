import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import { VerifiedEmailGuard } from '../auth/verified-email.guard'
import { AuthenticatedRequest } from '../auth/auth.types'
import { enforceRateLimit } from '../common/rate-limit'
import { CreateConversationDto, ListMessagesQuery, SendMessageDto } from './dto'
import { MessagingService } from './messaging.service'

@ApiTags('messaging')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('conversations')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest) { return this.messaging.listConversations(req.user.id) }

  /** Global unread badge: messages plus notification count. */
  @Get('unread')
  async unread(@Req() req: AuthenticatedRequest) {
    const messages = await this.messaging.unreadTotals(req.user.id)
    return { messages: messages.messages, notifications: 0 }
  }

  @Post()
  @UseGuards(VerifiedEmailGuard)
  async create(@Req() req: AuthenticatedRequest, @Body() input: CreateConversationDto) {
    await enforceRateLimit('messaging', req.user.id)
    return this.messaging.createConversation(req.user.id, input)
  }

  @Get(':id/messages')
  messages(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesQuery
  ) {
    return this.messaging.listMessages(req.user.id, id, query)
  }

  @Get(':id/messages/more')
  async moreMessages(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesQuery
  ) {
    return { hasMore: await this.messaging.hasMoreMessages(req.user.id, id, query.before) }
  }

  @Post(':id/messages')
  @UseGuards(VerifiedEmailGuard)
  async send(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: SendMessageDto) {
    await enforceRateLimit('messaging', req.user.id)
    return this.messaging.sendMessage(req.user.id, id, input.body)
  }

  @Patch(':id/read')
  read(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.messaging.markRead(req.user.id, id) }
}
