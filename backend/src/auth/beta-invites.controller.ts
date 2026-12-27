import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'
import { HasText } from '../common/has-text'
import { AuthGuard } from './auth.guard'
import { AuthenticatedRequest } from './auth.types'
import { BetaInvitesService } from './beta-invites.service'

export class CreateInviteDto {
  @IsString()
  @HasText(1)
  @MaxLength(120)
  label!: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxUses?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  expiresInDays?: number
}

@ApiTags('staff')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('staff/invites')
export class BetaInvitesController {
  constructor(private readonly invites: BetaInvitesService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    return this.invites.list(request.user.id)
  }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() input: CreateInviteDto) {
    return this.invites.create(request.user.id, input)
  }

  @Post(':id/revoke')
  revoke(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.invites.revoke(request.user.id, id)
  }
}
