import { useEffect, useMemo, useRef, useState } from 'react'
import { api, readStatus } from '../api/client'
import type { ApiListing } from '../api/types'
import { Badge, Icon, LoadState } from '../components/ui'
import { type Box, isPaintedNeighborhood, PAINTED_NEIGHBORHOODS, pinPosition, spreadPins } from '../lib/map-pins'
import { listingFromApi, mediaSrc, priceLabel } from '../lib/view'

type Page = 'listing' | 'explore'

interface MapDiscoveryProps {
  onNavigate: (p: Page, id?: string) => void
}

interface MapPin {
  id: string
  title: string
  category: string
  price: number | null
  isFree: boolean
  image: string
  x: number
  y: number
  createdAt: string
  neighborhood: string
}

function toPin(listing: ApiListing): MapPin {
  const view = listingFromApi(listing)
  const position = pinPosition({
    id: listing.id,
    neighborhood: listing.neighborhood,
    city: listing.city,
  })
  return {
    id: listing.id,
    title: view.title,
    category: view.category,
    price: view.price,
    isFree: view.isFree,
    image: view.images[0] ?? '',
    x: position.x,
    y: position.y,
    createdAt: listing.createdAt ?? '',
    neighborhood: listing.neighborhood ?? '',
  }
}

/** Pins load in pages of this size, and the rest load on request. */
const MAP_PAGE = 100

export default function MapDiscovery({ onNavigate }: MapDiscoveryProps) {
  const [pins, setPins] = useState<MapPin[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedPin, setSelectedPin] = useState<string | null>(null)
  const [view, setView] = useState<'split' | 'map' | 'list'>('split')
  const [priceFilter, setPriceFilter] = useState<string | null>(null)
  const [searchArea, setSearchArea] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [sort, setSort] = useState('newest')
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({})
  const [saveError, setSaveError] = useState('')
  // Every published listing on the server, so the map can say what is not loaded yet.
  const [serverTotal, setServerTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    api.listings
      .list({ limit: MAP_PAGE })
      .then((page) => {
        if (!active) return
        const next = page.items.map(toPin)
        setPins(next)
        setServerTotal(page.total)
        setSelectedPin((current) => (current && next.some((pin) => pin.id === current) ? current : next[0]?.id ?? null))
      })
      .catch((cause) => {
        if (!active) return
        setPins([])
        setError(readStatus(cause, 'Listings could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const loadMorePins = async () => {
    if (loadingMore) return
    setLoadingMore(true)
    try {
      const page = await api.listings.list({ limit: MAP_PAGE, offset: pins.length })
      const next = page.items.map(toPin)
      setPins(current => [...current, ...next.filter(pin => !current.some(existing => existing.id === pin.id))])
      setServerTotal(page.total)
    } catch (cause: unknown) {
      setError(readStatus(cause, 'More listings could not be loaded.'))
    } finally {
      setLoadingMore(false)
    }
  }
  const unloaded = Math.max(0, serverTotal - pins.length)

  const visible = useMemo(() => {
    const query = searchText.trim().toLowerCase()
    const filtered = pins.filter((pin) => {
      if (priceFilter && priceFilter !== 'All') {
        if (priceFilter === 'Free') {
          if (pin.price !== null) return false
        } else if (pin.category.toLowerCase() !== priceFilter.toLowerCase()) {
          return false
        }
      }
      if (searchArea && !isPaintedNeighborhood(pin.neighborhood)) return false
      if (!query) return true
      return `${pin.title} ${pin.category} ${pin.neighborhood}`.toLowerCase().includes(query)
    })
    const sorted = [...filtered]
    sorted.sort((a, b) => {
      if (sort === 'price') return (a.price ?? 0) - (b.price ?? 0) || a.id.localeCompare(b.id)
      return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
    })
    return sorted
  }, [pins, priceFilter, searchArea, searchText, sort])

  const mapRef = useRef<HTMLDivElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const layoutRef = useRef<HTMLDivElement>(null)
  const [surface, setSurface] = useState({ width: 800, height: 600, blocked: [] as Box[] })

  // The search bar and the layout switch lie on top of the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const area = map.getBoundingClientRect()
      if (!area.width || !area.height) return
      const blocked = [controlsRef.current, layoutRef.current].flatMap((element) => {
        if (!element) return []
        const box = element.getBoundingClientRect()
        return [{ left: box.left - area.left, right: box.right - area.left, top: box.top - area.top, bottom: box.bottom - area.top }]
      })
      // Where the "more in the list" note goes.
      blocked.push({ left: area.width - 170, right: area.width, top: area.height - 48, bottom: area.height })
      setSurface({ width: area.width, height: area.height, blocked })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(map)
    return () => observer.disconnect()
  }, [])

  const shown = useMemo(() => spreadPins(visible, surface, surface.blocked), [visible, surface])
  const crowdedOut = visible.length - shown.length

  const selectedListing = visible.find((pin) => pin.id === selectedPin) ?? null

  async function saveSelected() {
    if (!selectedListing) return
    setSaveError('')
    try {
      const result = await api.listings.toggleFavorite(selectedListing.id)
      setSavedIds((current) => ({ ...current, [selectedListing.id]: result.saved }))
    } catch (cause) {
      setSaveError(readStatus(cause, 'Could not save this listing.'))
    }
  }

  return (
    <div className="relative flex flex-col md:flex-row h-[calc(100vh-64px)] pb-14 md:pb-0 bg-[#FAFAF7] overflow-hidden">
      <h1 className="sr-only">Listings on the map</h1>

      {/* Map panel */}
      <div ref={mapRef} className={`relative flex-1 min-h-0 ${view === 'list' ? 'hidden' : 'block'}`}>

        {/* Map controls overlay */}
        <div ref={controlsRef} className="absolute top-4 left-4 right-4 z-30 flex flex-col gap-2">
          {/* Search bar */}
          <div className="flex gap-2">
            <div className="flex-1 relative">
              <Icon name="search" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5C6E8A] pointer-events-none" />
              <input
                type="text"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search these listings..."
                className="w-full h-10 pl-9 pr-4 bg-white border border-[#E8E6DF] rounded-full text-sm text-[#1B2A4A] shadow-md focus:outline-none focus:border-[#2D6A4F]"
              />
            </div>
            <button
              type="button"
              aria-pressed={searchArea}
              onClick={() => setSearchArea(!searchArea)}
              className={`flex items-center gap-1.5 px-4 h-10 rounded-full text-sm font-semibold shadow-md transition-all ${searchArea ? 'bg-[#2D6A4F] text-white' : 'bg-white text-[#1B2A4A]'}`}
            >
              <Icon name="mapPin" size={13} />
              Labeled areas
            </button>
          </div>

          {/* Filter chips */}
          <div
            id="map-filter-chips"
            className="flex gap-2 scroll-x-focusable scrollbar-hide"
            tabIndex={0}
            role="group"
            aria-label="Map filters"
          >
            {['All', 'Furniture', 'Electronics', 'Free', 'Vehicles', 'Housing'].map(f => (
              <button
                key={f}
                onClick={() => setPriceFilter(priceFilter === f ? null : f)}
                className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold shadow-sm transition-all ${priceFilter === f ? 'bg-[#2D6A4F] text-white' : 'bg-white text-[#1B2A4A] border border-[#E8E6DF]'}`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {crowdedOut > 0 && (
          <p className="absolute bottom-4 right-4 z-20 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#1B2A4A] shadow-md">
            {crowdedOut} more in the list
          </p>
        )}

        {/* Map surface */}
        <div className="absolute inset-0 overflow-hidden">
          {/* Grid lines simulating map */}
          <div className="w-full h-full bg-gradient-to-br from-[#E8F4F0] via-[#EEF2E8] to-[#E8F0F4] relative">
            {/* Road network simulation */}
            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
              {/* Major roads - white */}
              <path d="M0 50 L100 50" stroke="white" strokeWidth="2.5" opacity="0.8"/>
              <path d="M50 0 L50 100" stroke="white" strokeWidth="2.5" opacity="0.8"/>
              <path d="M0 30 L100 30" stroke="white" strokeWidth="1.8" opacity="0.7"/>
              <path d="M0 70 L100 70" stroke="white" strokeWidth="1.8" opacity="0.7"/>
              <path d="M30 0 L30 100" stroke="white" strokeWidth="1.8" opacity="0.7"/>
              <path d="M70 0 L70 100" stroke="white" strokeWidth="1.8" opacity="0.7"/>
              {/* Diagonal roads */}
              <path d="M0 0 L60 60" stroke="white" strokeWidth="1.5" opacity="0.5"/>
              <path d="M40 0 L100 60" stroke="white" strokeWidth="1.5" opacity="0.5"/>
              <path d="M0 40 L60 100" stroke="white" strokeWidth="1.5" opacity="0.5"/>
              {/* Minor streets */}
              <path d="M0 20 L100 20" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M0 40 L100 40" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M0 60 L100 60" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M0 80 L100 80" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M20 0 L20 100" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M40 0 L40 100" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M60 0 L60 100" stroke="white" strokeWidth="1" opacity="0.5"/>
              <path d="M80 0 L80 100" stroke="white" strokeWidth="1" opacity="0.5"/>
              {/* Park areas */}
              <rect x="10" y="60" width="15" height="20" fill="#C8E6C9" opacity="0.6" rx="1"/>
              <rect x="60" y="10" width="20" height="12" fill="#C8E6C9" opacity="0.6" rx="1"/>
              <rect x="75" y="65" width="12" height="15" fill="#C8E6C9" opacity="0.6" rx="1"/>
              {/* Water features */}
              <path d="M5 48 Q15 42 25 48 Q35 54 45 48" stroke="#90CAF9" strokeWidth="3" fill="none" opacity="0.7"/>
              {/* BeltLine trail */}
              <path d="M20 25 Q35 32 50 35 Q65 38 75 55 Q80 65 78 80" stroke="#A5D6A7" strokeWidth="3" fill="none" strokeDasharray="2,2" opacity="0.8"/>
              {/* Neighborhood boundary */}
              <circle cx="55" cy="40" r="12" fill="none" stroke="#2D6A4F" strokeWidth="0.8" strokeDasharray="2,2" opacity="0.5"/>
            </svg>

            {/* Road labels */}
            <div className="absolute top-[27%] left-2 text-[8px] text-[#5C6E8A] font-medium bg-white/80 px-1 rounded">I-285</div>
            <div className="absolute top-[47%] left-1 text-[8px] text-[#5C6E8A] font-medium bg-white/80 px-1 rounded">Ponce de Leon Ave</div>
            <div className="absolute top-2 left-[47%] text-[8px] text-[#5C6E8A] font-medium bg-white/80 px-1 rounded">Peachtree St</div>

            {/* BeltLine label */}
            <div className="absolute top-[35%] left-[24%] text-[7px] text-[#2D6A4F] font-semibold bg-[#D8F3DC]/90 px-1 rounded rotate-12">BeltLine Trail</div>

            {/* Neighborhood labels */}
            {PAINTED_NEIGHBORHOODS.map(n => (
              <div
                key={n.name}
                className="absolute text-[9px] font-semibold text-[#5C6E8A] bg-white/80 backdrop-blur-sm px-1.5 py-0.5 rounded-md pointer-events-none"
                style={{ left: `${n.x}%`, top: `${n.y}%`, transform: 'translate(-50%, -50%)' }}
              >
                {n.name}
              </div>
            ))}

            {/* Listing pins */}
            {shown.map(pin => {
              const isSelected = selectedPin === pin.id
              return (
                <button
                  key={pin.id}
                  type="button"
                  aria-label={`${pin.title}, ${pin.isFree ? 'Free' : priceLabel(pin)}`}
                  aria-pressed={isSelected}
                  className="absolute cursor-pointer map-pin"
                  style={{ left: `${pin.x}%`, top: `${pin.y}%`, transform: 'translate(-50%, -100%)' }}
                  onClick={() => setSelectedPin(isSelected ? null : pin.id)}
                >
                  <span className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold shadow-md border-2 transition-all ${
                    isSelected
                      ? 'bg-[#1B2A4A] text-white border-white scale-110'
                      : pin.isFree
                        ? 'bg-[#2D6A4F] text-white border-white'
                        : 'bg-white text-[#1B2A4A] border-white hover:bg-[#1B2A4A] hover:text-white'
                  }`}>
                    {pin.price === null ? 'Ask' : priceLabel(pin)}
                  </span>
                  <span className={`block w-2 h-2 mx-auto rounded-full ${isSelected ? 'bg-[#1B2A4A]' : pin.price === null ? 'bg-[#2D6A4F]' : 'bg-white border border-[#E8E6DF]'}`} />
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Outside both panes, so it is still there when either one is hidden. */}
      <div ref={layoutRef} className="absolute bottom-20 md:bottom-4 left-4 z-30">
        <div role="group" aria-label="Map layout" className="bg-white/90 backdrop-blur-sm border border-[#E8E6DF] rounded-xl shadow-md p-1 flex">
          {(['split', 'map', 'list'] as const).map(v => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all capitalize ${view === v ? 'bg-[#2D6A4F] text-white' : 'text-[#5C6E8A] hover:text-[#1B2A4A]'}`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* Listing panel */}
      <div className={`w-full flex-1 min-h-0 overflow-y-auto md:overflow-hidden flex-col bg-white border-l border-[#E8E6DF] ${view === 'map' ? 'hidden' : 'flex'} ${view === 'split' ? 'md:w-96 md:flex-none' : ''}`}>

        {/* Panel header */}
        <div className="flex-shrink-0 p-4 border-b border-[#E8E6DF]">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="font-semibold text-[#1B2A4A]">{loading ? 'Listings' : `${visible.length} ${visible.length === 1 ? 'listing' : 'listings'}`}</h2>
              <p className="text-xs text-[#5C6E8A]">Illustrated map, not to scale. Pins sit near the neighborhood each seller named.</p>
            </div>
            <div className="flex items-center gap-2">
              {view !== 'list' && <button
                type="button"
                aria-label="Focus map filters"
                onClick={() => document.getElementById('map-filter-chips')?.focus()}
                className="w-8 h-8 rounded-lg bg-[#F5F4EF] flex items-center justify-center"
              >
                <Icon name="sliders" size={14} className="text-[#5C6E8A]" />
              </button>}
            </div>
          </div>
          <select
            aria-label="Sort listings"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="w-full h-9 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none"
          >
            <option value="newest">Sort: Newest first</option>
            <option value="price">Sort: Price low to high</option>
          </select>
        </div>

        {/* Selected listing preview */}
        {selectedListing && (
          <div className="flex-shrink-0 mx-4 mt-4 bg-[#F0FBF3] border-2 border-[#2D6A4F] rounded-2xl overflow-hidden">
            <div className="flex gap-3 p-3">
              <div className="w-20 h-20 rounded-xl overflow-hidden flex-shrink-0 bg-[#E8E6DF]">
                {mediaSrc(selectedListing.image, 'w=160&h=160&fit=crop&auto=format') && (
                  <img
                    src={mediaSrc(selectedListing.image, 'w=160&h=160&fit=crop&auto=format')!}
                    alt={selectedListing.title}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
              <div className="flex-1">
                <p className="font-semibold text-sm text-[#1B2A4A] leading-tight">{selectedListing.title}</p>
                <p className="text-xs text-[#5C6E8A] mt-0.5">{selectedListing.category}</p>
                <div className="flex items-center justify-between mt-2">
                  <span className="font-bold text-[#1B2A4A]">
                    {selectedListing.isFree ? <span className="text-[#2D6A4F]">Free</span> : priceLabel(selectedListing)}
                  </span>
                  <Badge variant="green" size="sm">Active</Badge>
                </div>
              </div>
            </div>
            <div className="flex border-t border-[#74C69D]/30">
              <button onClick={() => void saveSelected()} className="flex-1 py-2.5 text-xs font-semibold text-[#2D6A4F] hover:bg-[#D8F3DC]/50 transition-colors">
                {savedIds[selectedListing.id] ? 'Saved' : 'Save'}
              </button>
              <div className="w-px bg-[#74C69D]/30" />
              <button onClick={() => onNavigate('listing', selectedListing.id)} className="flex-1 py-2.5 text-xs font-semibold text-[#2D6A4F] hover:bg-[#D8F3DC]/50 transition-colors">View listing →</button>
            </div>
            {saveError && <p className="px-3 py-2 text-xs text-[#C4512D]">{saveError}</p>}
          </div>
        )}

        {/* Listings list */}
        <div className="md:flex-1 md:overflow-y-auto p-4 pb-16 space-y-3">
          {(loading || error) && <LoadState loading={loading} error={error} loadingLabel="Loading listings…" />}
          {!loading && !error && visible.length === 0 && (
            <p className="text-sm text-[#5C6E8A] text-center py-8">No listings match.</p>
          )}
          {!loading && !error && unloaded > 0 && (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[#E8E6DF] p-3 text-center">
              <p className="text-xs text-[#5C6E8A]">
                {pins.length} of {serverTotal} listings are on the map.
              </p>
              <button
                type="button"
                onClick={() => void loadMorePins()}
                disabled={loadingMore}
                className="min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-[#2D6A4F] hover:underline disabled:opacity-60"
              >
                {loadingMore ? 'Loading…' : `Load ${Math.min(unloaded, MAP_PAGE)} more`}
              </button>
            </div>
          )}
          {visible.map(pin => {
            const isSelected = selectedPin === pin.id
            const image = mediaSrc(pin.image, 'w=120&h=120&fit=crop&auto=format')
            return (
              <div
                key={pin.id}
                onClick={() => setSelectedPin(isSelected ? null : pin.id)}
                className={`flex gap-3 rounded-2xl border p-3 cursor-pointer transition-all ${isSelected ? 'border-[#2D6A4F] bg-[#F0FBF3]' : 'border-[#E8E6DF] bg-white hover:border-[#2D6A4F]/40'}`}
              >
                <div className="w-16 h-16 rounded-xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]">
                  {image && (
                    <img
                      src={image}
                      alt={pin.title}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm text-[#1B2A4A] line-clamp-1"><button type="button" className="text-left">{pin.title}</button></p>
                  <p className="text-xs text-[#5C6E8A] mt-0.5">{pin.category}</p>
                  <div className="flex items-center justify-between mt-1.5">
                    <span className="font-bold text-sm text-[#1B2A4A]">
                      {pin.isFree ? <span className="text-[#2D6A4F] font-bold">Free</span> : priceLabel(pin)}
                    </span>
                    <button
                      onClick={e => {
                        e.stopPropagation()
                        onNavigate('listing', pin.id)
                      }}
                      aria-label={`View ${pin.title}`}
                      className="text-xs text-[#2D6A4F] font-medium hover:underline"
                    >
                      View →
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
