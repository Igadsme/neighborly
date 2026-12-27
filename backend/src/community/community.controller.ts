import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import { VerifiedEmailGuard } from '../auth/verified-email.guard'
import { AuthenticatedRequest } from '../auth/auth.types'
import { enforceRateLimit } from '../common/rate-limit'
import { CommunityService } from './community.service'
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

@ApiTags('community')
@Controller('community')
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  @Get('summary')
  summary() {
    return this.community.summary()
  }

  @Get('posts')
  listPosts(@Query() query: ListPostsQuery) {
    return this.community.listPosts(query)
  }

  @Post('posts')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async createPost(@Req() request: AuthenticatedRequest, @Body() input: CreatePostDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.createPost(request.user.id, input)
  }

  @Get('reactions/mine')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  myReactions(@Req() request: AuthenticatedRequest) {
    return this.community.listMyReactions(request.user.id)
  }

  @Get('posts/:id')
  getPost(@Param('id', ParseUUIDPipe) id: string) {
    return this.community.getPost(id)
  }

  @Patch('posts/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async updatePost(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: UpdatePostDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.updatePost(request.user.id, id, input)
  }

  @Delete('posts/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async archivePost(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('community', request.user.id)
    return this.community.archivePost(request.user.id, id)
  }

  @Post('posts/:id/reactions')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async react(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: ReactionDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.react(request.user.id, id, input)
  }

  @Get('posts/:id/comments')
  comments(@Param('id', ParseUUIDPipe) id: string) {
    return this.community.listComments(id)
  }

  @Post('posts/:id/comments')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async comment(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: CreateCommentDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.createComment(request.user.id, id, input)
  }

  @Get('events')
  listEvents(@Query() query: ListLimitQuery) {
    return this.community.listEvents(query)
  }

  @Post('events')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async createEvent(@Req() request: AuthenticatedRequest, @Body() input: CreateEventDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.createEvent(request.user.id, input)
  }

  @Get('events/attending')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  attending(@Req() request: AuthenticatedRequest) {
    return this.community.listAttending(request.user.id)
  }

  @Get('events/:id')
  getEvent(@Param('id', ParseUUIDPipe) id: string) {
    return this.community.getEvent(id)
  }

  @Patch('events/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async updateEvent(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateEventDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.updateEvent(request.user.id, id, input)
  }

  @Delete('events/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async archiveEvent(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('community', request.user.id)
    return this.community.archiveEvent(request.user.id, id)
  }

  @Post('events/:id/rsvp')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async rsvp(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('community', request.user.id)
    return this.community.toggleRsvp(request.user.id, id)
  }

  @Get('lost-found')
  listLostFound(@Query() query: ListLimitQuery) {
    return this.community.listLostFound(query)
  }

  @Post('lost-found')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async createLostFound(@Req() request: AuthenticatedRequest, @Body() input: CreateLostFoundDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.createLostFound(request.user.id, input)
  }

  @Get('lost-found/:id')
  getLostFound(@Param('id', ParseUUIDPipe) id: string) {
    return this.community.getLostFound(id)
  }

  @Patch('lost-found/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async updateLostFound(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateLostFoundDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.updateLostFound(request.user.id, id, input)
  }

  @Delete('lost-found/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async archiveLostFound(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('community', request.user.id)
    return this.community.archiveLostFound(request.user.id, id)
  }

  @Get('giveaways')
  listGiveaways(@Query() query: ListLimitQuery) {
    return this.community.listGiveaways(query)
  }

  @Post('giveaways')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async createGiveaway(@Req() request: AuthenticatedRequest, @Body() input: CreateGiveawayDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.createGiveaway(request.user.id, input)
  }

  @Get('giveaways/mine')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  myGiveaways(@Req() request: AuthenticatedRequest) {
    return this.community.listMyGiveaways(request.user.id)
  }

  @Get('giveaways/claimed')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  myClaims(@Req() request: AuthenticatedRequest) {
    return this.community.listMyClaims(request.user.id)
  }

  @Get('giveaways/:id')
  getGiveaway(@Param('id', ParseUUIDPipe) id: string) {
    return this.community.getGiveaway(id)
  }

  @Patch('giveaways/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async updateGiveaway(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateGiveawayDto) {
    await enforceRateLimit('community', request.user.id)
    return this.community.updateGiveaway(request.user.id, id, input)
  }

  @Delete('giveaways/:id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async archiveGiveaway(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('community', request.user.id)
    return this.community.archiveGiveaway(request.user.id, id)
  }

  @Post('giveaways/:id/claim')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async claim(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('community', request.user.id)
    return this.community.claimGiveaway(request.user.id, id)
  }
}
