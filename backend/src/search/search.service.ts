import { BadRequestException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { searchTerms, textMatchSql, textRankSql } from '../common/text-search'
import { PrismaService } from '../prisma/prisma.service'
import { SEARCH_KINDS, type SearchKind, type SearchQuery } from './dto'

export interface SearchHit {
  kind: SearchKind
  id: string
  title: string
  snippet: string | null
  neighborhood: string | null
  city: string | null
  priceCents: number | null
  createdAt: string
}

export interface SearchPage {
  items: SearchHit[]
  total: number
  /** How many matches each kind has, so the screen can say "3 homes". */
  counts: Partial<Record<SearchKind, number>>
  limit: number
  offset: number
}

/**
 * How each kind of post is searched. `from` aliases the table as `row` and its
 * owner as `owner`, and `visible` is the same rule its own public list uses,
 * so search never shows a draft, a hidden post or a suspended member's post.
 */
interface Source {
  kind: SearchKind
  from: string
  visible: string
  primary: string[]
  secondary: string[]
  title: string
  snippet: string
  price: string
  /** Where it is, for tables without neighborhood and city columns. */
  neighborhood?: string
  city?: string
}

const owner = (table: string, column: string) =>
  `"${table}" AS row JOIN "User" AS owner ON owner.id = row."${column}"`

const ACTIVE = `row."deletedAt" IS NULL AND owner.status = 'ACTIVE' AND owner."deletedAt" IS NULL`

const SOURCES: Source[] = [
  {
    kind: 'listing',
    from: owner('Listing', 'sellerId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED' AND row.borrowable = false`,
    primary: ['row.title'],
    secondary: ['row.description', 'row.neighborhood'],
    title: 'row.title',
    snippet: 'row.description',
    price: 'row."priceCents"'
  },
  {
    kind: 'borrow',
    from: owner('Listing', 'sellerId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED' AND row.borrowable = true`,
    primary: ['row.title'],
    secondary: ['row.description', 'row."usageInstructions"', 'row.neighborhood'],
    title: 'row.title',
    snippet: 'row.description',
    price: 'NULL::int'
  },
  {
    kind: 'housing',
    from: owner('HousingListing', 'ownerId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.title'],
    secondary: ['row.description', 'row.neighborhood', 'row.city', 'row."propertyType"'],
    title: 'row.title',
    snippet: 'row.description',
    price: 'row."priceCents"'
  },
  {
    kind: 'job',
    from: owner('JobListing', 'ownerId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.title', 'row.company'],
    secondary: ['row.description', 'row.location', 'row."employmentType"'],
    title: 'row.title',
    snippet: `row.company || ' · ' || row.description`,
    price: 'NULL::int',
    neighborhood: 'row.location',
    city: 'NULL::text'
  },
  {
    kind: 'service',
    from: owner('ServiceListing', 'ownerId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.title', 'row."businessName"'],
    secondary: ['row.description', 'row.category', 'row.location'],
    title: 'row.title',
    snippet: 'row.description',
    price: 'row."startingPriceCents"',
    neighborhood: 'row.location',
    city: 'NULL::text'
  },
  {
    kind: 'request',
    from: owner('NeedRequest', 'requesterId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.title'],
    secondary: ['row.description', 'row.neighborhood'],
    title: 'row.title',
    snippet: 'row.description',
    price: 'row."budgetCents"'
  },
  {
    kind: 'post',
    from: owner('CommunityPost', 'authorId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.title'],
    secondary: ['row.body', 'row.neighborhood'],
    title: 'row.title',
    snippet: 'row.body',
    price: 'NULL::int'
  },
  {
    kind: 'event',
    from: owner('CommunityEvent', 'organizerId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.title'],
    secondary: ['row.description', 'row.neighborhood'],
    title: 'row.title',
    snippet: `row."dateLabel" || ' · ' || COALESCE(row.description, '')`,
    price: 'NULL::int'
  },
  {
    kind: 'lost_found',
    from: owner('LostFoundItem', 'authorId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED'`,
    primary: ['row.item'],
    secondary: ['row.neighborhood'],
    title: `(CASE WHEN row.kind = 'found' THEN 'Found: ' ELSE 'Lost: ' END) || row.item`,
    snippet: 'NULL::text',
    price: 'NULL::int'
  },
  {
    kind: 'giveaway',
    from: owner('Giveaway', 'authorId'),
    visible: `${ACTIVE} AND row.status = 'PUBLISHED' AND row.claimed = false`,
    primary: ['row.item'],
    secondary: ['row.neighborhood'],
    title: `'Free: ' || row.item`,
    snippet: 'NULL::text',
    price: '0'
  },
  {
    kind: 'mission',
    from: `"NeighborhoodMission" AS row JOIN "User" AS owner ON owner.id = row."organizerId"`,
    visible: `owner.status = 'ACTIVE' AND owner."deletedAt" IS NULL AND row.status IN ('PUBLISHED', 'COMPLETED')`,
    primary: ['row.title'],
    secondary: ['row.description', 'row.neighborhood'],
    title: 'row.title',
    snippet: 'row.description',
    price: 'NULL::int'
  }
]

const SNIPPET_LENGTH = 160

/**
 * One search across every kind of post. Before this, the search box only
 * looked at items for sale, so a job titled "Barista" or a home for rent was
 * invisible to it.
 */
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(query: SearchQuery): Promise<SearchPage> {
    const kinds = query.kinds?.length ? query.kinds : [...SEARCH_KINDS]
    const hasWords = searchTerms(query.q).length > 0
    if (!hasWords && !query.kinds?.length) {
      throw new BadRequestException('Type something to search for')
    }
    const limit = query.limit ?? 20
    const offset = query.offset ?? 0
    const union = Prisma.join(
      SOURCES.filter(source => kinds.includes(source.kind)).map(source => this.select(source, query.q)),
      ' UNION ALL '
    )
    const [rows, counts] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          kind: SearchKind
          id: string
          title: string
          snippet: string | null
          neighborhood: string | null
          city: string | null
          price_cents: number | null
          created_at: Date
        }>
      >(Prisma.sql`
        SELECT kind, id, title, snippet, neighborhood, city, price_cents, created_at
        FROM (${union}) AS hits
        ORDER BY rank DESC, created_at DESC, id ASC
        LIMIT ${limit} OFFSET ${offset}
      `),
      this.prisma.$queryRaw<Array<{ kind: SearchKind; count: number }>>(Prisma.sql`
        SELECT kind, COUNT(*)::int AS count FROM (${union}) AS hits GROUP BY kind
      `)
    ])
    const byKind: Partial<Record<SearchKind, number>> = {}
    let total = 0
    for (const row of counts) {
      byKind[row.kind] = Number(row.count)
      total += Number(row.count)
    }
    return {
      items: rows.map(row => ({
        kind: row.kind,
        id: row.id,
        title: row.title,
        snippet: row.snippet ? clip(row.snippet) : null,
        neighborhood: row.neighborhood,
        city: row.city,
        priceCents: row.price_cents === null ? null : Number(row.price_cents),
        createdAt: new Date(row.created_at).toISOString()
      })),
      total,
      counts: byKind,
      limit,
      offset
    }
  }

  private select(source: Source, q?: string): Prisma.Sql {
    const match = textMatchSql([...source.primary, ...source.secondary], q)
    return Prisma.sql`
      SELECT ${source.kind}::text AS kind,
             row.id::text AS id,
             ${Prisma.raw(source.title)} AS title,
             ${Prisma.raw(source.snippet)}::text AS snippet,
             ${Prisma.raw(source.neighborhood ?? 'row.neighborhood')}::text AS neighborhood,
             ${Prisma.raw(source.city ?? 'row.city')}::text AS city,
             ${Prisma.raw(source.price)}::int AS price_cents,
             row."createdAt" AS created_at,
             ${textRankSql(source.primary, source.secondary, q)} AS rank
      FROM ${Prisma.raw(source.from)}
      WHERE ${Prisma.raw(source.visible)}${match ? Prisma.sql` AND ${match}` : Prisma.empty}
    `
  }
}

function clip(text: string) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > SNIPPET_LENGTH ? `${flat.slice(0, SNIPPET_LENGTH - 1).trimEnd()}…` : flat
}
