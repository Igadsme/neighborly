import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import { AuthenticatedRequest } from '../auth/auth.types'
import { enforceRateLimit } from '../common/rate-limit'
import { RescheduleDto, TransitionTransactionDto } from './dto'
import { TransactionsService } from './transactions.service'

@ApiTags('transactions')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}
  @Get()
  list(@Req() req: AuthenticatedRequest) { return this.transactions.list(req.user.id) }
  /** Staff only. Exchanges waiting for a decision, oldest dispute first. */
  @Get('disputes')
  disputes(@Req() req: AuthenticatedRequest) { return this.transactions.listDisputes(req.user.id) }
  @Patch(':id/appointment')
  async reschedule(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: RescheduleDto) {
    await enforceRateLimit('transactions', req.user.id)
    return this.transactions.reschedule(req.user.id, id, input)
  }
  @Patch(':id/status')
  async transition(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() input: TransitionTransactionDto) {
    await enforceRateLimit('transactions', req.user.id)
    return this.transactions.transition(req.user.id, id, input)
  }
}
