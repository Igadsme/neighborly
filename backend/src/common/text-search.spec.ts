import { Prisma } from '@prisma/client'
import { MAX_SEARCH_TERMS, fuzzyThreshold, rankedOrder, searchTerms, singular, textMatchSql } from './text-search'

describe('text search helpers', () => {
  it('splits a search into lower-case words, folds accents and drops repeats', () => {
    expect(searchTerms('  Oak  BOOKCASE, oak! Café ')).toEqual(['oak', 'bookcase', 'cafe'])
    expect(searchTerms('')).toEqual([])
    expect(searchTerms(undefined)).toEqual([])
    expect(searchTerms('% _ !!')).toEqual([])
  })

  it('keeps at most a handful of words so a pasted paragraph stays cheap', () => {
    const words = Array.from({ length: 20 }, (_, index) => `word${index}`).join(' ')
    expect(searchTerms(words)).toHaveLength(MAX_SEARCH_TERMS)
  })

  it('turns common plurals into the singular', () => {
    expect(singular('bookcases')).toBe('bookcase')
    expect(singular('boxes')).toBe('box')
    expect(singular('berries')).toBe('berry')
    expect(singular('benches')).toBe('bench')
    expect(singular('chairs')).toBe('chair')
    // Words that only look plural stay as they are.
    expect(singular('glass')).toBe('glass')
    expect(singular('bus')).toBe('bus')
    expect(singular('tennis')).toBe('tennis')
    expect(singular('gas')).toBe('gas')
  })

  it('allows a close spelling only for words long enough to judge', () => {
    expect(fuzzyThreshold('tv')).toBeNull()
    expect(fuzzyThreshold('oak')).toBeNull()
    expect(fuzzyThreshold('2024')).toBeNull()
    expect(fuzzyThreshold('desk')).toBe(0.6)
    expect(fuzzyThreshold('bookcase')).toBe(0.5)
  })

  it('adds no filter for an empty search and one clause per word otherwise', () => {
    expect(textMatchSql(['row.title'], '   ')).toBeNull()
    const sql = textMatchSql(['row.title', 'row.description'], 'oak bookcases') as Prisma.Sql
    expect(sql.sql.match(/ILIKE/g)).toHaveLength(4)
    expect(sql.sql.match(/word_similarity/g)).toHaveLength(2)
    // The words travel as parameters, never inside the SQL text.
    expect(sql.sql).not.toContain('bookcase')
    expect(sql.values).toEqual(expect.arrayContaining(['%oak%', '%bookcase%', 'bookcases']))
  })

  it('matches the accent-folded word', () => {
    const sql = textMatchSql(['row.title'], 'café') as Prisma.Sql
    expect(sql.values).toContain('%cafe%')
  })

  it('orders newest first without a search and by match with one', () => {
    expect(rankedOrder(['row.title'], [], '', false)?.sql).toContain('"createdAt" DESC')
    expect(rankedOrder(['row.title'], [], '', true)).toBeUndefined()
    expect(rankedOrder(['row.title'], [], 'oak', true)?.sql).toContain('distance_miles ASC')
  })
})
