import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import { VerifiedEmailGuard } from '../auth/verified-email.guard'
import { AuthenticatedRequest } from '../auth/auth.types'
import { enforceRateLimit } from '../common/rate-limit'
import { AcceptListingOfferDto, CounterListingOfferDto, CreateListingOfferDto } from './listing-offers.dto'
import { ListingOffersService } from './listing-offers.service'

@ApiTags('listing offers')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class ListingOffersController {
  constructor(private readonly offers: ListingOffersService) {}

  @Get('listing-offers')
  mine(@Req() req: AuthenticatedRequest) {
    return this.offers.listMine(req.user.id)
  }

  @Get('listings/:id/offers')
  list(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.offers.listForListing(req.user.id, id)
  }

  @Post('listings/:id/offers')
  @UseGuards(VerifiedEmailGuard)
  async create(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: CreateListingOfferDto = {}) {
    await enforceRateLimit('offers', req.user.id)
    return this.offers.create(req.user.id, id, input)
  }

  @Post('listing-offers/:id/counter')
  @UseGuards(VerifiedEmailGuard)
  @HttpCode(200)
  async counter(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: CounterListingOfferDto) {
    await enforceRateLimit('offers', req.user.id)
    return this.offers.counter(req.user.id, id, input)
  }

  @Post('listing-offers/:id/accept')
  @UseGuards(VerifiedEmailGuard)
  @HttpCode(200)
  async accept(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: AcceptListingOfferDto = {}) {
    await enforceRateLimit('offers', req.user.id)
    return this.offers.accept(req.user.id, id, input)
  }

  @Post('listing-offers/:id/close')
  @HttpCode(200)
  async close(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await enforceRateLimit('offers', req.user.id)
    return this.offers.close(req.user.id, id)
  }
}
