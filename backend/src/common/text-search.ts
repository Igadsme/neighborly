import { Prisma } from '@prisma/client'

/**
 * Forgiving text search shared by every list and by the site-wide search.
 *
 * A search used to be one ILIKE on the whole phrase, so "oak bookcase" found a
 * listing but "bookcase oak", "bookcases" and "bookcse" found nothing. Now:
 *
 * - the phrase is split into words and every word has to appear somewhere in
 *   the row, in any order and in any of the searched columns;
 * - a plural is matched by its singular ("bookcases" finds "bookcase", and
 *   "bookcase" still finds "bookcases" because it is a substring);
 * - a word of four letters or more also matches a close spelling through
 *   pg_trgm's word_similarity, so one wrong, missing or swapped letter still
 *   finds the post.
 *
 * Ranking keeps exact matches first, so the looser matching adds results
 * rather than burying the right one.
 */

export const MAX_SEARCH_TERMS = 8

/** The words of a search, lower case, accents folded, duplicates removed. */
export function searchTerms(input?: string | null): string[] {
  if (!input) return []
  const words = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(word => word.length > 0)
  return [...new Set(words)].slice(0, MAX_SEARCH_TERMS)
}

/** A light English singular: enough for "bookcases", "boxes", "berries". */
export function singular(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.length > 4 && /(sses|shes|ches|xes|zes)$/.test(word)) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1)
  return word
}

/** How close a misspelling has to be. Short words need to be closer. */
export function fuzzyThreshold(word: string): number | null {
  if (word.length < 4 || /^\d+$/.test(word)) return null
  return word.length >= 5 ? 0.5 : 0.6
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, char => `\\${char}`)
}

function contains(column: string, value: string): Prisma.Sql {
  return Prisma.sql`${Prisma.raw(column)} ILIKE ${`%${escapeLike(value)}%`} ESCAPE '\\'`
}

function close(column: string, word: string, threshold: number): Prisma.Sql {
  return Prisma.sql`word_similarity(${word}, COALESCE(${Prisma.raw(column)}, '')) >= ${threshold}`
}

/** One word matched in any of the columns, exactly or by a close spelling. */
function wordMatch(columns: string[], word: string): Prisma.Sql {
  const stem = singular(word)
  const parts = columns.map(column => contains(column, stem))
  const threshold = fuzzyThreshold(word)
  if (threshold !== null) parts.push(...columns.map(column => close(column, word, threshold)))
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`
}

/**
 * A WHERE fragment: every word of the search matches one of the columns.
 * Columns are trusted SQL (for example `row.title`), never user input.
 * Returns null when the search has no words, so the caller adds no filter.
 */
export function textMatchSql(columns: string[], search?: string | null): Prisma.Sql | null {
  const terms = searchTerms(search)
  if (terms.length === 0 || columns.length === 0) return null
  return Prisma.sql`(${Prisma.join(terms.map(term => wordMatch(columns, term)), ' AND ')})`
}

/**
 * A number to order by, higher first. A word in a primary column (usually the
 * title) counts most, a close spelling there counts less, and a word found
 * only in a secondary column counts least. The whole phrase in a primary
 * column adds a bonus so "oak bookcase" ranks the oak bookcase first.
 */
export function textRankSql(primary: string[], secondary: string[], search?: string | null): Prisma.Sql {
  const terms = searchTerms(search)
  if (terms.length === 0) return Prisma.sql`0`
  const any = (parts: Prisma.Sql[]) => (parts.length ? Prisma.sql`(${Prisma.join(parts, ' OR ')})` : Prisma.sql`false`)
  const scores = terms.map(term => {
    const stem = singular(term)
    const threshold = fuzzyThreshold(term)
    const exactPrimary = any(primary.map(column => contains(column, stem)))
    const closePrimary = threshold === null ? Prisma.sql`false` : any(primary.map(column => close(column, term, threshold)))
    const exactSecondary = any(secondary.map(column => contains(column, stem)))
    return Prisma.sql`(CASE WHEN ${exactPrimary} THEN 4 WHEN ${closePrimary} THEN 2 WHEN ${exactSecondary} THEN 1 ELSE 0 END)`
  })
  const phrase = search?.trim() ?? ''
  const bonus = terms.length > 1 && primary.length
    ? Prisma.sql` + (CASE WHEN ${any(primary.map(column => contains(column, phrase)))} THEN 3 ELSE 0 END)`
    : Prisma.empty
  return Prisma.sql`(${Prisma.join(scores, ' + ')}${bonus})`
}

/**
 * The usual order for a list's SQL path: the best text match first when there
 * is a search, then nearest (inside a radius) or newest.
 */
export function rankedOrder(primary: string[], secondary: string[], search: string | null | undefined, hasOrigin: boolean): Prisma.Sql | undefined {
  if (searchTerms(search).length === 0) return hasOrigin ? undefined : Prisma.sql`row."createdAt" DESC`
  const rank = textRankSql(primary, secondary, search)
  return hasOrigin ? Prisma.sql`${rank} DESC, distance_miles ASC` : Prisma.sql`${rank} DESC, row."createdAt" DESC`
}
