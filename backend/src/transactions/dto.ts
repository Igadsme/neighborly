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

  /** What went wrong. Accepted only with `DISPUTED`, and sent to staff. */
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  note?: string
}
