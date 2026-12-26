import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

const MAX_CENTS = 100_000_000

export class CreateListingOfferDto {
  /** Required when the listing has a price. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  amountCents?: number

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string
}

export class CounterListingOfferDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  amountCents!: number

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string
}

export class AcceptListingOfferDto {
  /**
   * The price the caller saw. Accepting fails when it no longer matches, so
   * nobody can agree to a price that changed while the page was open.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  amountCents?: number
}
