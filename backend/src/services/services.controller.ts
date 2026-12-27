import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import { VerifiedEmailGuard } from '../auth/verified-email.guard'
import { AuthenticatedRequest } from '../auth/auth.types'
import { enforceRateLimit } from '../common/rate-limit'
import { AcceptQuoteDto, CreateQuoteDto, CreateServiceDto, ListServicesQuery, UpdateServiceDto } from './dto'
import { ServicesService } from './services.service'

@ApiTags('services')
@Controller('services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  list(@Query() query: ListServicesQuery) {
    return this.services.list(query)
  }

  /** How many published services each category has, for the filter chips. */
  @Get('category-counts')
  categoryCounts() {
    return this.services.categoryCounts()
  }

  @Get('quotes/mine')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  myQuotes(@Req() request: AuthenticatedRequest) {
    return this.services.listMyQuotes(request.user.id)
  }

  @Get('mine')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  mine(@Req() request: AuthenticatedRequest) {
    return this.services.listForProvider(request.user.id)
  }

  @Get('saved')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  saved(@Req() request: AuthenticatedRequest) {
    return this.services.listSaved(request.user.id)
  }

  @Post(':id/save')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async save(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('saves', request.user.id)
    return this.services.toggleSave(request.user.id, id)
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.services.get(id)
  }

  @Get(':id/quotes')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  quotes(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.services.listQuotesForProvider(request.user.id, id)
  }

  @Post()
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async create(@Req() request: AuthenticatedRequest, @Body() input: CreateServiceDto) {
    await enforceRateLimit('services', request.user.id)
    return this.services.create(request.user.id, input)
  }

  @Post('quotes/:id/accept')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async accept(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: AcceptQuoteDto = {}) {
    await enforceRateLimit('services', request.user.id)
    return this.services.acceptQuote(request.user.id, id, input.priceCents)
  }

  @Post('quotes/:id/decline')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async decline(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('services', request.user.id)
    return this.services.declineQuote(request.user.id, id)
  }

  @Post(':id/quotes')
  @ApiBearerAuth()
  @UseGuards(AuthGuard, VerifiedEmailGuard)
  async quote(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: CreateQuoteDto) {
    await enforceRateLimit('services', request.user.id)
    return this.services.createQuote(request.user.id, id, input)
  }

  @Patch(':id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async update(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: UpdateServiceDto) {
    await enforceRateLimit('services', request.user.id)
    return this.services.update(request.user.id, id, input)
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async archive(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('services', request.user.id)
    return this.services.archive(request.user.id, id)
  }
}
