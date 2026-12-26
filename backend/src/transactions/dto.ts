import { IsEnum, IsISO8601, IsOptional, IsString, MaxLength } from 'class-validator'
import { TransactionStatus } from '@prisma/client'

export class TransitionTransactionDto {
  @IsEnum(TransactionStatus)
  status!: TransactionStatus

  /** When the two people plan to meet. Accepted only with `SCHEDULED`. */
  @IsOptional()
  @IsISO8601({ strict: true })
  startsAt?: string

  /** Where they plan to meet. Visible to the two participants only. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  locationNote?: string

  /**
   * Why. Accepted with `DISPUTED`, where only staff read it, and from staff
   * closing a dispute, where both people read it.
   */
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  note?: string
}

export class RescheduleDto {
  @IsISO8601({ strict: true })
  startsAt!: string

  @IsOptional()
  @IsString()
  @MaxLength(300)
  locationNote?: string
}
