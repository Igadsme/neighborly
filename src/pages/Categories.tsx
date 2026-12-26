import { useEffect, useState } from 'react'
import { ListingCard, SectionHeader, Icon } from '../components/ui'
import { type Listing } from '../data'
import { api, readStatus } from '../api/client'
import { exploreSearchString, type ExploreSearch } from '../lib/explore-link'
import { NEIGHBORHOODS } from '../lib/neighborhoods'
import { listingFromApi } from '../lib/view'

type Page = 'explore' | 'listing' | 'housing' | 'services' | 'jobs' | 'community'

interface CategoriesProps {
  onNavigate: (p: Page, id?: string) => void
}

const mainCategories: Array<{
  emoji: string
  label: string
  desc: string
  image: string
  page: Page
  /** Tab the community screen opens on. */
  tab?: string
  /** Filters Explore opens with. */
  search?: ExploreSearch
  /** Listing category the count badge reads. */
  category?: string
}> = [
  { emoji: '🛋️', label: 'For Sale', desc: 'Furniture, electronics, clothing & more', image: 'photo-1555041469-a586c61ea9bc', page: 'explore' },
  { emoji: '🏠', label: 'Housing', desc: 'Apartments, rooms, houses & sublets', image: 'photo-1560448204-e02f11c3d0e2', page: 'housing' },
  { emoji: '💼', label: 'Jobs & Gigs', desc: 'Full-time, part-time, freelance & local gigs', image: 'photo-1521791136064-7986c2920216', page: 'jobs' },
  { emoji: '🔧', label: 'Services', desc: 'Cleaning, moving, repair, tutoring & more', image: 'photo-1527515545081-5db817172677', page: 'services' },
  { emoji: '🚗', label: 'Vehicles', desc: 'Cars, motorcycles, boats & parts', image: 'photo-1494976388531-d1058494cdd8', page: 'explore', search: { category: 'Vehicles' }, category: 'Vehicles' },
  { emoji: '🎁', label: 'Free', desc: 'Things neighbors would rather give than throw away', image: 'photo-1569294617726-f36c4c3b7de0', page: 'explore', search: { free: true } },
  { emoji: '🌳', label: 'Community', desc: 'Discussions, announcements & recommendations', image: 'photo-1560518883-ce09059eeffa', page: 'community' },
  { emoji: '🎭', label: 'Events', desc: 'Local events, markets, workshops & meetups', image: 'photo-1566438480900-0609be27a4be', page: 'community', tab: 'events' },
  { emoji: '🔍', label: 'Lost & Found', desc: 'Help reunite lost pets, keys, and valuables', image: 'photo-1587300003388-59208cc962cb', page: 'community', tab: 'lost_found' },
  { emoji: '🤝', label: 'Giveaways', desc: 'Free items neighbors are passing along', image: 'photo-1532629345422-7515f3d16bb6', page: 'community', tab: 'giveaways' },
  { emoji: '🏗️', label: 'Tools & Equipment', desc: 'Hand tools, power tools & gear', image: 'photo-1621905252507-b35492cc74b4', page: 'explore', search: { category: 'Tools & Equipment' }, category: 'Tools & Equipment' },
  { emoji: '🏡', label: 'Home & Garden', desc: 'Plants, decor & everything for the yard', image: 'photo-1416879595882-3373a0480b5b', page: 'explore', search: { category: 'Home & Garden' }, category: 'Home & Garden' },
]

const hoodEmojis = ['🏡', '🌳', '🏙️', '✨', '🌺', '🎨', '🌆', '🛤️', '🛍️', '🍃']

export default function Categories({ onNavigate }: CategoriesProps) {
  const [counts, setCounts] = useState<Record<string, number> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [empty, setEmpty] = useState(false)
  const [featured, setFeatured] = useState<Listing[]>([])
  const [featuredLoading, setFeaturedLoading] = useState(true)
  const [featuredError, setFeaturedError] = useState('')
  const [hoodCounts, setHoodCounts] = useState<Record<string, number> | null>(null)
  const [hoodError, setHoodError] = useState('')

  useEffect(() => {
    let active = true
    api.categories
      .list()
      .then((items) => {
        if (!active) return
        if (items.length === 0) {
          setEmpty(true)
          setCounts(null)
          return
        }
        const next: Record<string, number> = {}
        for (const item of items) next[item.name] = item.listingCount ?? 0
        setCounts(next)
      })
      .catch((cause: unknown) => {
        if (active) setError(readStatus(cause, 'Categories could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true
    api.listings
      .neighborhoods()
      .then((rows) => {
        if (!active) return
        const next: Record<string, number> = {}
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (row && typeof row.neighborhood === 'string' && typeof row.count === 'number') {
              next[row.neighborhood] = row.count
            }
          }
        }
        setHoodCounts(next)
      })
      .catch((cause: unknown) => {
        if (active) setHoodError(readStatus(cause, 'Neighborhood counts could not be loaded.'))
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true
    api.listings
      .list({ status: 'PUBLISHED', limit: 6 })
      .then((page) => {
        if (active) setFeatured(page.items.map((row) => listingFromApi(row)))
      })
      .catch((cause: unknown) => {
        if (active) setFeaturedError(readStatus(cause, 'Listings could not be loaded.'))
      })
      .finally(() => {
        if (active) setFeaturedLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      <div className="max-w-7xl mx-auto px-4 md:px-6 py-8 md:py-12">

        {/* Header */}
        <div className="text-center mb-12">
          <h1 className="font-display text-4xl md:text-5xl font-semibold text-[#1B2A4A] mb-3">
            Browse by category
          </h1>
          <p className="text-[#5C6E8A] text-lg max-w-2xl mx-auto">
            Items for sale, homes, jobs, services and community posts from across Atlanta.
          </p>
          {loading && <p className="text-sm text-[#5C6E8A] mt-4">Loading categories…</p>}
          {error && (
            <p className="text-sm text-[#A63D27] mt-4" role="alert">
              {error}
            </p>
          )}
          {!loading && !error && empty && <p className="text-sm text-[#5C6E8A] mt-4">No categories yet.</p>}
        </div>

        {/* Every listing category that has something in it */}
        {counts && Object.values(counts).some(count => count > 0) && (
          <div className="mb-12">
            <div className="flex items-center gap-2 mb-4">
              <Icon name="zap" size={15} className="text-[#B94C2A]" />
              <span className="text-sm font-semibold text-[#5C6E8A] uppercase tracking-wide">Listed right now</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(counts).filter(([, count]) => count > 0).map(([name, count]) => (
                <button
                  key={name}
                  onClick={() => onNavigate('explore', exploreSearchString({ category: name }))}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#E8E6DF] rounded-full text-sm text-[#1B2A4A] hover:border-[#2D6A4F] hover:text-[#2D6A4F] transition-all"
                >
                  {name}
                  <span className="text-xs text-[#5C6E8A]">{count}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Main category grid */}
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 mb-14">
          {mainCategories.map(cat => {
            const live = cat.category && counts ? counts[cat.category] ?? 0 : undefined
            return (
            <button
              key={cat.label}
              onClick={() => onNavigate(cat.page, cat.tab ? `tab=${cat.tab}` : cat.search ? exploreSearchString(cat.search) : undefined)}
              className="group relative overflow-hidden rounded-3xl text-left card-hover border border-[#E8E6DF] h-52"
            >
              {/* Background image */}
              <div className="absolute inset-0">
                <img
                  src={`https://images.unsplash.com/${cat.image}?w=600&h=400&fit=crop&auto=format`}
                  alt={cat.label}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-400"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#1B2A4A]/85 via-[#1B2A4A]/30 to-transparent" />
              </div>

              {/* Content */}
              <div className="relative h-full flex flex-col justify-end p-5">
                {live !== undefined && (
                  <div className="absolute top-4 right-4 bg-white/20 backdrop-blur-sm border border-white/30 text-white text-xs font-semibold px-2.5 py-1 rounded-full">
                    {`${live.toLocaleString()} ${live === 1 ? 'listing' : 'listings'}`}
                  </div>
                )}

                <span className="text-3xl mb-2">{cat.emoji}</span>
                <h3 className="font-display text-xl font-semibold text-white mb-0.5">{cat.label}</h3>
                <p className="text-sm text-white/70">{cat.desc}</p>
              </div>
            </button>
            )
          })}
        </div>

        {/* Featured listings preview */}
        <section className="mb-12">
          <SectionHeader title="Latest listings" subtitle="The newest posts from across Atlanta" action={() => onNavigate('explore')} actionLabel="Browse all" />
          {featuredLoading && <p className="text-sm text-[#5C6E8A]">Loading listings…</p>}
          {featuredError && (
            <p className="text-sm text-[#A63D27]" role="alert">
              {featuredError}
            </p>
          )}
          {!featuredLoading && !featuredError && featured.length === 0 && (
            <p className="text-sm text-[#5C6E8A]">No listings yet.</p>
          )}
          {!featuredLoading && !featuredError && featured.length > 0 && (
            <div className="listing-grid">
              {featured.map(listing => (
                <ListingCard key={listing.id} listing={listing} onClick={() => onNavigate('listing', listing.id)} />
              ))}
            </div>
          )}
        </section>

        {/* Popular by neighborhood */}
        <section>
          <SectionHeader title="Browse by neighborhood" subtitle="Listings that name each neighborhood" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {NEIGHBORHOODS.map((hood, i) => (
              <button
                key={hood}
                onClick={() => onNavigate('explore', exploreSearchString({ neighborhood: hood }))}
                className="bg-white border border-[#E8E6DF] rounded-2xl p-4 text-left hover:border-[#2D6A4F] transition-all group"
              >
                <div className="w-8 h-8 rounded-full bg-[#F0FBF3] flex items-center justify-center text-sm mb-3">
                  {hoodEmojis[i]}
                </div>
                <p className="font-semibold text-sm text-[#1B2A4A]">{hood}</p>
                <p className="text-xs text-[#5C6E8A] mt-0.5">
                  {hoodError ? 'Counts unavailable' : hoodCounts == null ? '…' : `${hoodCounts[hood] ?? 0} listings`}
                </p>
                <div className="flex items-center gap-1 mt-2 text-[#2D6A4F] text-xs font-medium opacity-0 group-hover:opacity-100 transition-opacity">
                  Browse <Icon name="chevronRight" size={10} />
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
