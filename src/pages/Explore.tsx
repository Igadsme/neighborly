import { useEffect, useState } from 'react'
import { ListingCard, Chip, Badge, Button, Icon, Toggle } from '../components/ui'
import type { Listing } from '../data'
import { api, readError, readStatus } from '../api/client'
import type { ApiSearchHit, ListingQueryParams, SearchKind } from '../api/types'
import { KIND_LABELS, SearchHitList } from '../components/SearchHits'
import { parseExploreSearch } from '../lib/explore-link'
import { NEIGHBORHOODS } from '../lib/neighborhoods'
import { CONDITIONS, conditionLabel, distanceLabel, listingFromApi, mediaSrc, priceLabel } from '../lib/view'

interface ExploreProps {
  /** Filters carried in the address, as written by exploreSearchString. */
  search?: string | null
  /** Any page: a search result can be a home, a job, an event and so on. */
  onNavigate: (p: string, id?: string) => void
}

/**
 * Homes, jobs and services are posts of their own, not items for sale, so
 * these category chips show those posts rather than an empty item list.
 */
const VERTICAL_KINDS: Record<string, SearchKind> = { housing: 'housing', jobs: 'job', services: 'service' }

/** What a text search also looks through, beyond items for sale. */
const OTHER_KINDS: SearchKind[] = ['housing', 'job', 'service', 'borrow', 'request', 'post', 'event', 'lost_found', 'giveaway', 'mission']
const OTHER_PAGE = 6

const PAGE_SIZE = 24
const DEFAULT_DISTANCE = 10

const sortOptions = [
  { value: 'relevance', label: 'Most relevant' },
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
]

export default function Explore({ search, onNavigate }: ExploreProps) {
  const [initial] = useState(() => parseExploreSearch(search))
  const [query, setQuery] = useState(initial.query ?? '')
  const [submitted, setSubmitted] = useState(initial.query ?? '')
  const [category, setCategory] = useState(initial.category ?? 'All')
  const [neighborhood, setNeighborhood] = useState(initial.neighborhood ?? '')
  const [condition, setCondition] = useState(initial.condition ?? '')
  const [minPrice, setMinPrice] = useState(initial.minPrice ?? '')
  const [maxPrice, setMaxPrice] = useState(initial.maxPrice ?? '')
  const [distance, setDistance] = useState(DEFAULT_DISTANCE)
  const [freeOnly, setFreeOnly] = useState(initial.free ?? false)
  const [deliveryOnly, setDeliveryOnly] = useState(initial.delivery ?? false)
  const [confirmedOnly, setConfirmedOnly] = useState(initial.confirmed ?? false)
  const [minRating, setMinRating] = useState(initial.rating ?? '')
  // Below md the panel would push every result off the screen, so it opens on request.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [view, setView] = useState<'grid' | 'list' | 'map'>('grid')
  const [sort, setSort] = useState<NonNullable<ListingQueryParams['sort']>>('relevance')
  const [alertSaved, setAlertSaved] = useState(false)
  const [alertError, setAlertError] = useState('')
  const [savingAlert, setSavingAlert] = useState(false)
  const [results, setResults] = useState<Listing[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [categoryOptions, setCategoryOptions] = useState<Array<{ id: string; name: string; slug?: string }>>([])
  // A linked category arrives as a name or an id, and only the loaded list can
  // turn it into a filter. Searching before that would show every category.
  const [categoriesReady, setCategoriesReady] = useState(!initial.category && !initial.categoryId)
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null)
  const [offset, setOffset] = useState(0)

  useEffect(() => {
    api.categories
      .list()
      .then(rows => {
        setCategoryOptions(rows)
        if (initial.category || initial.categoryId) {
          const linked = rows.find(row => row.id === initial.categoryId || row.name === initial.category)
          setCategory(linked?.name ?? 'All')
        }
      })
      .catch(() => {
        setCategoryOptions([])
        setCategory('All')
      })
      .finally(() => setCategoriesReady(true))
  }, [initial])

  // Radius filtering needs an origin: the center of the member's own
  // neighborhood, or their device's location when the profile names none.
  // Without either the query is global.
  useEffect(() => {
    let active = true
    Promise.all([api.auth.me(), api.neighborhoods.list()])
      .then(([me, centers]) => {
        const home = me.profile?.neighborhood?.trim().toLowerCase()
        return centers.find(center => center.name.toLowerCase() === home)
      })
      .catch(() => undefined)
      .then(center => {
        if (!active) return
        if (center) {
          setLocation({ latitude: center.latitude, longitude: center.longitude })
          return
        }
        navigator.geolocation?.getCurrentPosition(
          position => {
            if (!active) return
            setLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude })
          },
          () => undefined,
          { timeout: 5000 }
        )
      })
    return () => {
      active = false
    }
  }, [])

  const selectedOption = categoryOptions.find(option => option.name === category)
  const selectedCategoryId = selectedOption?.id
  const verticalKind = selectedOption?.slug ? VERTICAL_KINDS[selectedOption.slug] : undefined

  // Posts that are not items for sale: every kind for a text search, or one
  // kind when a Housing, Jobs or Services chip is chosen.
  const [hits, setHits] = useState<ApiSearchHit[]>([])
  const [hitsTotal, setHitsTotal] = useState(0)
  const [hitCounts, setHitCounts] = useState<Partial<Record<SearchKind, number>>>({})
  const [hitsLoading, setHitsLoading] = useState(false)
  const [hitsError, setHitsError] = useState('')
  const hitsPage = verticalKind ? PAGE_SIZE : OTHER_PAGE

  useEffect(() => {
    if (!categoriesReady) return
    const text = submitted.trim()
    if (!verticalKind && !text) {
      setHits([])
      setHitsTotal(0)
      setHitCounts({})
      return
    }
    let active = true
    setHitsLoading(true)
    setHitsError('')
    api
      .search({ q: text || undefined, kinds: verticalKind ? [verticalKind] : OTHER_KINDS, limit: hitsPage })
      .then(found => {
        if (!active) return
        setHits(Array.isArray(found?.items) ? found.items : [])
        setHitsTotal(Number(found?.total) || 0)
        setHitCounts(found?.counts ?? {})
      })
      .catch((cause: unknown) => {
        if (!active) return
        setHits([])
        setHitsTotal(0)
        setHitsError(readError(cause, 'Other posts could not be searched.'))
      })
      .finally(() => {
        if (active) setHitsLoading(false)
      })
    return () => {
      active = false
    }
  }, [categoriesReady, submitted, verticalKind, hitsPage])

  const moreHits = async () => {
    setHitsLoading(true)
    try {
      const found = await api.search({
        q: submitted.trim() || undefined,
        kinds: verticalKind ? [verticalKind] : OTHER_KINDS,
        limit: hitsPage,
        offset: hits.length,
      })
      setHits(current => [...current, ...(found.items ?? []).filter(hit => !current.some(row => row.kind === hit.kind && row.id === hit.id))])
      setHitsTotal(found.total)
    } catch (cause: unknown) {
      setHitsError(readError(cause, 'Other posts could not be searched.'))
    } finally {
      setHitsLoading(false)
    }
  }
  const dollarsToCents = (text: string) => {
    const amount = Number(text)
    return text.trim() && Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : undefined
  }
  const minPriceCents = dollarsToCents(minPrice)
  // Free only is a zero ceiling, so the count and the pages stay right.
  const maxPriceCents = freeOnly ? 0 : dollarsToCents(maxPrice)

  /** Changing what is searched starts again from the first page. */
  const applying = <Value,>(set: (value: Value) => void) => (value: Value) => {
    set(value)
    setOffset(0)
    setAlertSaved(false)
    setAlertError('')
  }
  const changeCategory = applying(setCategory)
  const changeNeighborhood = applying(setNeighborhood)
  const changeCondition = applying(setCondition)
  const changeMinPrice = applying(setMinPrice)
  const changeMaxPrice = applying(setMaxPrice)
  const changeDistance = applying(setDistance)
  const changeFreeOnly = applying(setFreeOnly)
  const changeDeliveryOnly = applying(setDeliveryOnly)
  const changeConfirmedOnly = applying(setConfirmedOnly)
  const changeMinRating = applying(setMinRating)
  const submitSearch = applying(setSubmitted)

  const clearFilters = () => {
    changeCategory('All')
    changeNeighborhood('')
    changeCondition('')
    changeMinPrice('')
    changeMaxPrice('')
    changeDistance(DEFAULT_DISTANCE)
    changeFreeOnly(false)
    changeDeliveryOnly(false)
    changeConfirmedOnly(false)
    changeMinRating('')
  }

  useEffect(() => {
    if (!categoriesReady) return
    let active = true
    setLoading(true)
    setLoadError('')
    api.listings
      .search({
        query: submitted.trim() || undefined,
        ...(selectedCategoryId ? { categoryId: selectedCategoryId } : {}),
        ...(neighborhood ? { neighborhood } : {}),
        ...(condition ? { condition } : {}),
        ...(minPriceCents !== undefined ? { minPriceCents } : {}),
        ...(maxPriceCents !== undefined ? { maxPriceCents } : {}),
        ...(deliveryOnly ? { deliveryAvailable: true } : {}),
        ...(confirmedOnly ? { emailVerifiedSeller: true } : {}),
        ...(minRating ? { minSellerRating: Number(minRating) } : {}),
        ...(location && distance < 500 ? { ...location, radiusMiles: distance } : {}),
        sort,
        limit: PAGE_SIZE,
        offset,
      })
      .then((page) => {
        if (!active) return
        setResults(page.items.map((row) => listingFromApi(row)))
        setTotal(page.total)
      })
      .catch((cause: unknown) => {
        if (active) setLoadError(readError(cause, 'Listings could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
    // Keyed on the submitted text, never the raw input, so typing a search
    // does not refetch on every keystroke.
  }, [categoriesReady, submitted, selectedCategoryId, neighborhood, condition, minPriceCents, maxPriceCents, deliveryOnly, confirmedOnly, minRating, distance, sort, offset, location])

  const saveAlert = async () => {
    if (alertSaved) {
      setAlertError('This search is already saved.')
      return
    }
    const text = submitted.trim()
    if (!text) {
      setAlertError('Search for something before saving it.')
      return
    }
    setSavingAlert(true)
    setAlertError('')
    try {
      // Only what the alert worker checks is stored. Distance is not, because
      // alerts do not measure it.
      await api.listings.saveSearch(text, {
        ...(selectedCategoryId ? { categoryId: selectedCategoryId } : {}),
        ...(neighborhood ? { neighborhood } : {}),
        ...(condition ? { condition } : {}),
        ...(minPriceCents !== undefined ? { minPriceCents } : {}),
        ...(maxPriceCents !== undefined ? { maxPriceCents } : {}),
        ...(deliveryOnly ? { deliveryAvailable: true } : {}),
      })
      setAlertSaved(true)
    } catch (cause: unknown) {
      setAlertError(readStatus(cause, 'Unable to save this search.'))
    } finally {
      setSavingAlert(false)
    }
  }

  // Each chip removes exactly the filter it stands for.
  const activeFilters: Array<{ label: string; clear: () => void }> = []
  if (category !== 'All') activeFilters.push({ label: category, clear: () => changeCategory('All') })
  if (neighborhood) activeFilters.push({ label: neighborhood, clear: () => changeNeighborhood('') })
  if (condition) activeFilters.push({ label: conditionLabel(condition), clear: () => changeCondition('') })
  if (minPriceCents !== undefined) activeFilters.push({ label: `Over $${minPrice}`, clear: () => changeMinPrice('') })
  if (maxPriceCents !== undefined && !freeOnly) activeFilters.push({ label: `Under $${maxPrice}`, clear: () => changeMaxPrice('') })
  if (freeOnly) activeFilters.push({ label: 'Free only', clear: () => changeFreeOnly(false) })
  if (deliveryOnly) activeFilters.push({ label: 'Delivery available', clear: () => changeDeliveryOnly(false) })

  if (confirmedOnly) activeFilters.push({ label: 'Email confirmed', clear: () => changeConfirmedOnly(false) })
  if (minRating) activeFilters.push({ label: `${minRating}★ and up`, clear: () => changeMinRating('') })

  const page = Math.floor(offset / PAGE_SIZE) + 1
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      {/* Search header */}
      <div className="bg-white border-b border-[#E8E6DF] sticky top-16 z-40">
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-4">
          {/*
            Explore had no level-one heading at all, so a screen-reader user
            landed on a page whose structure began at <h3> with no indication
            of what screen they were on. It is visually hidden to keep the
            existing layout unchanged while giving the page a proper name.
          */}
          <h1 className="sr-only">Explore listings</h1>
          {/* Search input */}
          <div className="relative mb-3">
            <Icon name="search" size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5C6E8A] pointer-events-none" />
            <label htmlFor="explore-search" className="sr-only">
              Search listings
            </label>
            <input
              id="explore-search"
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') submitSearch(query) }}
              placeholder="Search listings..."
              className="w-full h-12 pl-12 pr-40 bg-[#F5F4EF] rounded-2xl text-sm text-[#1B2A4A] placeholder:text-[#5C6E8A] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/20 transition-all"
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-2">
              <button onClick={() => onNavigate('map')} className="flex items-center gap-1.5 text-xs font-semibold text-[#1B4C72] bg-[#DDEEFF] px-3 py-1.5 rounded-lg hover:bg-[#90BEE5]/30 transition-colors">
                <Icon name="map" size={13} />
                Map view
              </button>
              <button type="button" onClick={() => submitSearch(query)} className="bg-[#2D6A4F] text-white text-sm font-semibold px-4 py-1.5 rounded-xl hover:bg-[#1B4332] transition-colors">
                Search
              </button>
            </div>

          </div>

          {/* Category pills */}
          <div
            // min-w-0 so the row can shrink below the width of its pills. It
            // scrolls horizontally by design, but as a flex item it otherwise
            // keeps min-width:auto and pushes the document sideways on the
            // narrowest phones.
            className="flex gap-2 min-w-0 scroll-x-focusable scrollbar-hide"
            tabIndex={0}
            role="group"
            aria-label="Listing categories"
          >
            {['All', ...categoryOptions.map(option => option.name)].map(cat => (
              <Chip key={cat} active={category === cat} onClick={() => changeCategory(cat)}>{cat}</Chip>
            ))}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-6 py-6">
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="explore-filters"
          onClick={() => setFiltersOpen(open => !open)}
          className="mb-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#E8E6DF] bg-white text-sm font-semibold text-[#1B2A4A] md:hidden"
        >
          {filtersOpen ? 'Hide filters' : activeFilters.length ? `Filters (${activeFilters.length})` : 'Filters'}
          <Icon name="chevronDown" size={12} className={filtersOpen ? 'rotate-180' : ''} />
        </button>
        <div className="flex flex-col gap-6 md:flex-row">
          {/* Filters sidebar */}
            <aside id="explore-filters" aria-label="Filters" className={`${filtersOpen ? 'block' : 'hidden'} md:block md:w-64 flex-shrink-0`}>
              <div className="bg-white rounded-2xl border border-[#E8E6DF] p-5 md:sticky md:top-40">
                <div className="flex items-center justify-between mb-5">
                  <h2 className="font-semibold text-[#1B2A4A]">Filters</h2>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="min-h-11 px-2 -mr-2 text-xs text-[#B94C2A] font-medium hover:underline"
                  >
                    Clear all
                  </button>
                </div>

                {/* Price range */}
                <div className="mb-5">
                  <p className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-3" id="price-range-label">Price range</p>
                  <div className="flex gap-2">
                    <label htmlFor="filter-min-price" className="sr-only">
                      Minimum price
                    </label>
                    <input
                      id="filter-min-price"
                      type="number"
                      placeholder="Min"
                      value={minPrice}
                      onChange={e => changeMinPrice(e.target.value)}
                      className="flex-1 min-w-0 h-9 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-lg text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                    />
                    <span className="flex items-center text-[#5C6E8A] text-sm" aria-hidden="true">
                      –
                    </span>
                    <label htmlFor="filter-max-price" className="sr-only">
                      Maximum price
                    </label>
                    <input
                      id="filter-max-price"
                      type="number"
                      placeholder="Max"
                      value={maxPrice}
                      disabled={freeOnly}
                      onChange={e => changeMaxPrice(e.target.value)}
                      className="flex-1 min-w-0 h-9 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-lg text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                    />
                  </div>
                </div>

                {/* Distance */}
                <div className="mb-5">
                  <label htmlFor="filter-distance" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-3">
                    Distance: within <span className="text-[#2D6A4F]">{distance} miles</span>
                  </label>
                  <input
                    id="filter-distance"
                    type="range"
                    min={1}
                    max={50}
                    value={distance}
                    onChange={e => changeDistance(parseInt(e.target.value))}
                    // The global range styling gives the slider a 24px band;
                    // this keeps the control full-width within it.
                    className="w-full"
                  />
                  <div className="flex justify-between text-xs text-[#5C6E8A] mt-1">
                    <span>1 mi</span><span>25 mi</span><span>50 mi</span>
                  </div>
                  {!location && (
                    <p className="text-xs text-[#5C6E8A] mt-2">Off until we have a location to measure from.</p>
                  )}
                </div>

                {/* Neighborhood */}
                <div className="mb-5">
                  <label htmlFor="filter-neighborhood" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-3">
                    Neighborhood
                  </label>
                  <select
                    id="filter-neighborhood"
                    value={neighborhood}
                    onChange={e => changeNeighborhood(e.target.value)}
                    className="w-full h-9 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-lg text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                  >
                    <option value="">All neighborhoods</option>
                    {NEIGHBORHOODS.map(name => <option key={name}>{name}</option>)}
                  </select>
                </div>

                {/* Condition */}
                <div className="mb-5">
                  <p className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-3">Condition</p>
                  <div className="flex flex-wrap gap-2">
                    {[{ value: '', label: 'Any' }, ...CONDITIONS].map(option => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={condition === option.value}
                        onClick={() => changeCondition(option.value)}
                        className={`px-3 py-1 rounded-lg text-xs font-medium border transition-all ${condition === option.value ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF] hover:border-[#2D6A4F]/40'}`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Seller rating */}
                <div className="mb-5">
                  <label htmlFor="filter-rating" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-3">
                    Seller rating
                  </label>
                  <select
                    id="filter-rating"
                    value={minRating}
                    onChange={e => changeMinRating(e.target.value)}
                    className="w-full h-9 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-lg text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                  >
                    <option value="">Any rating</option>
                    <option value="3">3★ and up</option>
                    <option value="4">4★ and up</option>
                    <option value="5">5★ only</option>
                  </select>
                </div>

                {/* Toggle filters */}
                <div className="space-y-3 border-t border-[#F5F4EF] pt-4">
                  {[
                    { key: 'free', label: 'Free items only', state: freeOnly, set: changeFreeOnly },
                    { key: 'delivery', label: 'Delivery available', state: deliveryOnly, set: changeDeliveryOnly },
                    { key: 'confirmed', label: 'Email-confirmed sellers', state: confirmedOnly, set: changeConfirmedOnly },
                  ].map(({ key, label, state, set }) => (
                    <div key={key} className="flex items-center justify-between gap-3">
                      {/* The visible text is the label, associated by id with the
                          switch, so it is announced as its accessible name. */}
                      <label htmlFor={`filter-${key}`} className="text-sm text-[#1B2A4A] cursor-pointer">
                        {label}
                      </label>
                      <Toggle id={`filter-${key}`} checked={state} onChange={set} />
                    </div>
                  ))}
                </div>

                <Button variant="primary" size="md" fullWidth className="mt-5 md:hidden" onClick={() => setFiltersOpen(false)}>
                  Show results
                </Button>
              </div>
            </aside>

          {/* Results */}
          <div className="flex-1 min-w-0">
            {/* Results header */}
            <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
              <div>
                {/* `total` is every match on the server, not this page. */}
                {!loading && !loadError && (
                  <p className="text-sm text-[#5C6E8A]">
                    <span className="font-bold text-[#1B2A4A]">
                      {total} {total === 1 ? 'result' : 'results'}
                    </span>
                    {submitted && <span> for &quot;<span className="text-[#2D6A4F] font-medium">{submitted}</span>&quot;</span>}
                    {location && <span> within {distance} miles</span>}
                  </p>
                )}
                {activeFilters.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {activeFilters.map(f => (
                      <Chip key={f.label} active onRemove={f.clear}>
                        {f.label}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>

              {/*
                Wraps rather than overflowing. Save search, the view toggles
                and the sort control together need about 354px, so on a 320px
                phone the row pushed the document sideways and the whole page
                scrolled horizontally.
              */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Save search */}
                <button
                  disabled={savingAlert}
                  onClick={() => void saveAlert()}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${alertSaved ? 'bg-[#D8F3DC] text-[#1B4332] border-[#74C69D]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF] hover:border-[#2D6A4F]'}`}
                >
                  <Icon name="bell" size={12} />
                  {savingAlert ? 'Saving...' : alertSaved ? 'Search saved' : 'Save search'}
                </button>
                {alertError && <p className="text-xs text-[#A63D27]" role="alert">{alertError}</p>}

                {/*
                  Icon-only view toggles. Each states which view it switches
                  to, and the current one is marked with aria-pressed so the
                  selection is not conveyed by colour alone.
                */}
                <div
                  role="group"
                  aria-label="Listing view"
                  className="flex items-center bg-white border border-[#E8E6DF] rounded-xl p-1"
                >
                  {(['grid', 'list', 'map'] as const).map(v => (
                    <button
                      key={v}
                      type="button"
                      aria-label={`${v === 'map' ? 'Map' : v === 'grid' ? 'Grid' : 'List'} view`}
                      aria-pressed={view === v}
                      onClick={() => v === 'map' ? onNavigate('map') : setView(v)}
                      className={`w-8 h-8 min-h-8 flex items-center justify-center rounded-lg transition-colors ${view === v ? 'bg-[#2D6A4F] text-white' : 'text-[#5C6E8A] hover:text-[#1B2A4A]'}`}
                    >
                      <Icon name={v === 'grid' ? 'grid' : v === 'list' ? 'list' : 'map'} size={14} />
                    </button>
                  ))}
                </div>

                {/* Sort */}
                <label htmlFor="explore-sort" className="sr-only">
                  Sort listings
                </label>
                <select
                  id="explore-sort"
                  value={sort}
                  onChange={e => { setSort(e.target.value as typeof sort); setOffset(0) }}
                  className="h-9 min-h-9 px-3 bg-white border border-[#E8E6DF] rounded-xl text-xs font-medium text-[#1B2A4A] focus:outline-none cursor-pointer"
                >
                  {sortOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            </div>

            {/* Posts that are not items for sale */}
            {(verticalKind || hits.length > 0 || hitsError) && (
              <section aria-label={verticalKind ? KIND_LABELS[verticalKind].many : 'Also on Neighborly'} className="mb-8">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold text-[#1B2A4A]">
                    {verticalKind ? `${KIND_LABELS[verticalKind].many} on Neighborly` : 'Also on Neighborly'}
                  </h2>
                  {!verticalKind && hitsTotal > 0 && (
                    <p className="text-xs text-[#5C6E8A]">
                      {(Object.entries(hitCounts) as Array<[SearchKind, number]>)
                        .filter(([, count]) => count > 0)
                        .map(([kind, count]) => `${count} ${count === 1 ? KIND_LABELS[kind].one.toLowerCase() : KIND_LABELS[kind].many.toLowerCase()}`)
                        .join(' · ')}
                    </p>
                  )}
                </div>
                {hitsError ? (
                  <p className="text-sm text-[#C4512D]" role="alert">{hitsError}</p>
                ) : hits.length > 0 ? (
                  <SearchHitList hits={hits} onOpen={(page, id) => onNavigate(page, id)} />
                ) : hitsLoading ? (
                  <p className="text-sm text-[#5C6E8A]">Searching…</p>
                ) : (
                  <p className="text-sm text-[#5C6E8A]">
                    {verticalKind ? `No ${KIND_LABELS[verticalKind].many.toLowerCase()} match yet.` : 'Nothing else matches.'}
                  </p>
                )}
                {hits.length > 0 && hits.length < hitsTotal && (
                  <div className="mt-4 flex flex-col items-center gap-2">
                    <p className="text-xs text-[#5C6E8A]">Showing {hits.length} of {hitsTotal}</p>
                    <Button variant="outline" size="sm" disabled={hitsLoading} onClick={() => void moreHits()}>
                      {hitsLoading ? 'Loading…' : 'Show more'}
                    </Button>
                  </div>
                )}
              </section>
            )}

            {verticalKind && !loading && !loadError && results.length > 0 && (
              <h2 className="mb-3 font-semibold text-[#1B2A4A]">Items for sale in {category}</h2>
            )}

            {/* Grid */}
            {loading ? (
              <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 text-center text-sm text-[#5C6E8A]">
                Loading listings…
              </div>
            ) : loadError ? (
              <div className="bg-[#FFF5F2] border border-[#E8694A]/20 rounded-2xl p-5 text-sm text-[#C4512D]">
                {loadError}
              </div>
            ) : results.length > 0 ? (
              <div className={view === 'list' ? 'space-y-3' : 'listing-grid'}>
                {results.map(listing => (
                  view === 'list' ? (
                    <div key={listing.id} onClick={() => onNavigate('listing', listing.id)} className="flex gap-4 bg-white rounded-2xl border border-[#E8E6DF] p-4 cursor-pointer card-hover">
                      <div className="w-28 h-28 rounded-xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]">
                        {mediaSrc(listing.images[0], 'w=200&h=200&fit=crop&auto=format') && (
                          <img src={mediaSrc(listing.images[0], 'w=200&h=200&fit=crop&auto=format')!} alt={listing.title} className="w-full h-full object-cover" />
                        )}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <h2 className="font-semibold text-[#1B2A4A]"><button type="button" className="text-left">{listing.title}</button></h2>
                          <span className="font-bold text-[#1B2A4A] text-lg flex-shrink-0">
                            {listing.isFree ? <span className="text-[#2D6A4F]">Free</span> : priceLabel(listing)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          {listing.condition && <Badge variant="navy" size="sm">{listing.condition}</Badge>}
                          <span className="text-xs text-[#5C6E8A]">{[listing.neighborhood, distanceLabel(listing.distanceMiles), listing.postedAt].filter(Boolean).join(' · ')}</span>
                        </div>
                        <p className="text-sm text-[#5C6E8A] mt-2 line-clamp-2">{listing.description}</p>
                        <div className="flex items-center gap-3 mt-3">
                          {listing.deliveryAvailable && <Badge variant="blue" size="sm">Delivery</Badge>}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <ListingCard key={listing.id} listing={listing} onClick={() => onNavigate('listing', listing.id)} />
                  )
                ))}
              </div>
            ) : verticalKind || hits.length > 0 ? null : (
              <div className="py-20 text-center">
                <div className="text-5xl mb-4">🔍</div>
                <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">No results found</h2>
                <p className="text-[#5C6E8A] max-w-sm mx-auto mb-6">Try fewer filters or different words. Save the search and we&apos;ll tell you when a matching listing is posted.</p>
                <div className="flex items-center justify-center gap-3">
                  <Button variant="primary" size="sm" onClick={clearFilters}>Clear filters</Button>
                  <Button variant="outline" size="sm" onClick={() => void saveAlert()}>Save this search</Button>
                </div>
              </div>
            )}

            {/* Paging is server-side, so moving a page changes the query
                rather than slicing what is already on screen. */}
            {pageCount > 1 && !loading && (
              <nav aria-label="Search results pages" className="mt-6 flex items-center justify-center gap-3">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                  Previous
                </Button>
                <span className="text-sm text-[#5C6E8A]">
                  Page {page} of {pageCount}
                </span>
                <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => setOffset(offset + PAGE_SIZE)}>
                  Next
                </Button>
              </nav>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
