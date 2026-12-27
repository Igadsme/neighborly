import { Transform, Type } from 'class-transformer'
import { IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

/** Every kind of post the site-wide search can return. */
export const SEARCH_KINDS = [
  'listing',
  'borrow',
  'housing',
  'job',
  'service',
  'request',
  'post',
  'event',
  'lost_found',
  'giveaway',
  'mission'
] as const

export type SearchKind = (typeof SEARCH_KINDS)[number]

export class SearchQuery {
  /** The words to look for. Optional only when `kinds` narrows the search. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string

  /** Comma separated, for example `housing,job`. Every kind when empty. */
  @IsOptional()
  @Transform(({ value }) =>
    (Array.isArray(value) ? value : String(value ?? '').split(','))
      .map((part: unknown) => String(part).trim())
      .filter((part: string) => part.length > 0)
  )
  @IsArray()
  @IsIn(SEARCH_KINDS, { each: true })
  kinds?: SearchKind[]

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  offset = 0
}
