import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator'
import { queryBoolean } from '../common/query-boolean'

export class UpdatePreferencesDto {
  @IsOptional()
  @IsBoolean()
  newListings?: boolean

  @IsOptional()
  @IsBoolean()
  priceDrops?: boolean

  @IsOptional()
  @IsBoolean()
  messages?: boolean

  @IsOptional()
  @IsBoolean()
  events?: boolean

  @IsOptional()
  @IsBoolean()
  community?: boolean

  @IsOptional()
  @IsBoolean()
  offers?: boolean

  @IsOptional()
  @IsBoolean()
  matches?: boolean

  @IsOptional()
  @IsBoolean()
  savedSearches?: boolean

  @IsOptional()
  @IsBoolean()
  requestUpdates?: boolean

  @IsOptional()
  @IsBoolean()
  email?: boolean
}

export class ListAlertsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number
}

export class ListNotificationsQuery extends ListAlertsQuery {
  @IsOptional()
  @queryBoolean()
  @IsBoolean()
  unreadOnly?: boolean

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number
}
