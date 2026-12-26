import { Transform, Type } from 'class-transformer'
import { IsInt, IsOptional, IsString, IsUUID, Max, Min, MinLength } from 'class-validator'

export class SendMessageDto {
  @IsString()
  @MinLength(1)
  body!: string
}

export class CreateConversationDto {
  @IsUUID()
  participantId!: string

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  body!: string

  /** Checked against the listing seller, then discarded. Not stored. */
  @IsOptional()
  @IsUUID()
  listingId?: string
}

export class ListMessagesQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number

  /** The oldest message the caller already has. */
  @IsOptional()
  @IsUUID()
  before?: string
}
