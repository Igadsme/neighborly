import { useEffect, useState } from "react"
import {
  ListingCard,
  Badge,
  Button,
  Icon,
  EmptyState,
  LoadState,
  SectionHeader,
  TabBar,
} from "../components/ui"
import type { Listing } from "../data"
import { api, ApiError } from "../api/client"
import type { ApiFavorite, ApiSavedSearch } from "../api/types"
import { savedSearchString } from "../lib/explore-link"
import { useSaved } from "../lib/saved"
import { conditionLabel, listingFromApi, mediaSrc, priceLabel } from "../lib/view"
import SavedPosts, { type SavedPostKind } from "./saved/SavedPosts"

type Page = "explore" | "listing" | "saved-searches" | "housing" | "services" | "jobs"

const POST_TABS: Record<string, SavedPostKind> = { Homes: "housing", Services: "service", Jobs: "job" }

interface SavedItemsProps {
  onNavigate: (p: Page, id?: string) => void
}

export default function SavedItems({ onNavigate }: SavedItemsProps) {
  const [activeTab, setActiveTab] = useState("Saved Listings")
  const [comparingIds, setComparingIds] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)
  const [favorites, setFavorites] = useState<ApiFavorite[]>([])
  const [collection, setCollection] = useState("All saved")
  const saves = useSaved("listing")
  const [savedSearches, setSavedSearches] = useState<ApiSavedSearch[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    Promise.all([api.listings.favorites(), api.listings.savedSearches()])
      .then(([rows, searches]) => {
        if (!active) return
        setFavorites(rows)
        setSavedSearches(searches)
      })
      .catch((cause: unknown) => {
        if (!active) return
        setError(
          cause instanceof ApiError
            ? cause.message
            : "Saved items could not be loaded.",
        )
      })
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [])

  // Unsaving from any screen takes the item off this one too.
  const kept = saves.ready ? favorites.filter((favorite) => saves.has(favorite.listing.id)) : favorites
  const savedListings: Listing[] = kept.map((favorite) => listingFromApi(favorite.listing, true))
  const categories = [...new Set(savedListings.map((listing) => listing.category).filter(Boolean))].sort()
  const collections = [
    { label: "All saved", count: savedListings.length },
    ...categories.map((label) => ({
      label,
      count: savedListings.filter((listing) => listing.category === label).length,
    })),
  ]
  // A collection can empty while it is open.
  const activeCollection = categories.includes(collection) ? collection : "All saved"
  const shownListings =
    activeCollection === "All saved"
      ? savedListings
      : savedListings.filter((listing) => listing.category === activeCollection)
  const drops = kept.flatMap(({ listing, priceWhenSavedCents }) =>
    priceWhenSavedCents != null && listing.priceCents != null && listing.priceCents < priceWhenSavedCents
      ? [{ listing: listingFromApi(listing, true), was: priceWhenSavedCents, now: listing.priceCents }]
      : [],
  )

  const toggleCompare = (id: string) => {
    setComparingIds((prev) =>
      prev.includes(id)
        ? prev.filter((i) => i !== id)
        : prev.length < 3
          ? [...prev, id]
          : prev,
    )
  }

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      <div className="max-w-7xl mx-auto px-4 md:px-6 py-8">
        {/* Header */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#1B2A4A]">
              Saved items
            </h1>
            <p className="text-[#5C6E8A] mt-1">
              {savedListings.length} items saved · {savedSearches.length} saved
              searches
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onNavigate("explore")}
          >
            <Icon name="plus" size={13} />
            <span className="whitespace-nowrap">Browse more</span>
          </Button>
        </div>

        {/* Tabs */}
        <div className="mb-6">
          <TabBar
            tabs={["Saved Listings", "Saved Searches", "Price Alerts", ...Object.keys(POST_TABS)]}
            active={activeTab}
            onChange={setActiveTab}
          />
        </div>

        {/* Saved Listings tab */}
        {activeTab === "Saved Listings" && (
          <>
            {/* Collections: one for each category the member has saved from */}
            {categories.length > 1 && (
              <div
                className="flex gap-2 mb-6 scroll-x-focusable scrollbar-hide pb-1"
                tabIndex={0}
                role="group"
                aria-label="Saved collections"
              >
                {collections.map(({ label, count }) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={activeCollection === label}
                    onClick={() => setCollection(label)}
                    className={`flex items-center gap-2 flex-shrink-0 px-4 py-2 rounded-full text-sm font-medium border transition-all ${
                      activeCollection === label
                        ? "bg-[#2D6A4F] text-white border-[#2D6A4F]"
                        : "bg-white text-[#5C6E8A] border-[#E8E6DF] hover:border-[#2D6A4F]/30"
                    }`}
                  >
                    {label}
                    <span
                      className={`text-xs px-1.5 py-0.5 rounded-full font-semibold ${
                        activeCollection === label ? "bg-white/20 text-white" : "bg-[#F5F4EF] text-[#5C6E8A]"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Compare bar */}
            {comparingIds.length > 0 && (
              <div className="bg-[#1B2A4A] text-white rounded-2xl p-4 mb-6 flex items-center justify-between animate-fade-in">
                <div>
                  <p className="font-semibold text-sm">
                    Comparing {comparingIds.length} item
                    {comparingIds.length > 1 ? "s" : ""}
                  </p>
                  <p className="text-xs text-white/60">
                    Select up to 3 items to compare side-by-side
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setComparingIds([])
                      setCompareOpen(false)
                    }}
                    className="text-xs text-white/60 hover:text-white"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareOpen(true)}
                    className="bg-[#2D6A4F] text-white text-xs font-semibold px-4 py-2 rounded-xl hover:bg-[#40916C] transition-colors"
                  >
                    Compare →
                  </button>
                </div>
              </div>
            )}

            {compareOpen && comparingIds.length > 0 && (
              <section
                aria-label="Saved listing comparison"
                className="mb-6 overflow-x-auto rounded-2xl border border-[#E8E6DF] bg-white"
              >
                <table className="w-full text-sm text-left">
                  <caption className="px-4 py-3 text-left font-semibold text-[#1B2A4A]">
                    Saved listing comparison
                  </caption>
                  <thead className="text-xs uppercase tracking-wide text-[#5C6E8A]">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Title</th>
                      <th className="px-4 py-2 font-semibold">Price</th>
                      <th className="px-4 py-2 font-semibold">Condition</th>
                      <th className="px-4 py-2 font-semibold">Neighborhood</th>
                    </tr>
                  </thead>
                  <tbody>
                    {savedListings
                      .filter((listing) => comparingIds.includes(listing.id))
                      .map((listing) => (
                        <tr key={listing.id} className="border-t border-[#F5F4EF]">
                          <td className="px-4 py-3 text-[#1B2A4A]">{listing.title}</td>
                          <td className="px-4 py-3 text-[#1B2A4A]">
                            {priceLabel(listing)}
                          </td>
                          <td className="px-4 py-3 text-[#5C6E8A]">{listing.condition || "—"}</td>
                          <td className="px-4 py-3 text-[#5C6E8A]">{listing.neighborhood}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </section>
            )}

            {loading ? (
              <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 text-center text-sm text-[#5C6E8A]">
                Loading saved items…
              </div>
            ) : error ? (
              <div className="bg-[#FFF5F2] border border-[#E8694A]/20 rounded-2xl p-5 text-sm text-[#C4512D]">
                {error}
              </div>
            ) : savedListings.length > 0 ? (
              <div className="listing-grid">
                {shownListings.map((listing) => (
                  <div key={listing.id} className="relative">
                    <ListingCard
                      listing={listing}
                      hideCondition
                      onClick={() => onNavigate("listing", listing.id)}
                    />
                    <button
                      type="button"
                      aria-pressed={comparingIds.includes(listing.id)}
                      aria-label={`Compare: ${listing.title}`}
                      onClick={() => toggleCompare(listing.id)}
                      className={`absolute top-2 left-2 text-xs font-semibold px-2 py-1 rounded-lg border transition-all ${
                        comparingIds.includes(listing.id)
                          ? "bg-[#1B2A4A] text-white border-[#1B2A4A]"
                          : "bg-white/90 text-[#5C6E8A] border-[#E8E6DF] hover:border-[#1B2A4A]"
                      }`}
                    >
                      {comparingIds.includes(listing.id)
                        ? "✓ Compare"
                        : "Compare"}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title="No saved listings yet"
                description="Browse listings and tap the heart icon to save items you love. They'll appear here."
                action={() => onNavigate("explore")}
                actionLabel="Browse listings"
                icon={<Icon name="heart" size={24} />}
              />
            )}
          </>
        )}

        {/* Saved Searches tab */}
        {activeTab === "Saved Searches" && (
          <div className="space-y-3">
            {loading ? (
              <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 text-center text-sm text-[#5C6E8A]">
                Loading saved searches…
              </div>
            ) : savedSearches.length === 0 ? (
              <EmptyState
                title="No saved searches yet"
                description="Save a search from Explore to receive matching listings."
                action={() => onNavigate("explore")}
                actionLabel="Browse listings"
                icon={<Icon name="search" size={24} />}
              />
            ) : (
              savedSearches.map((search) => (
                <div
                  key={search.id}
                  className="bg-white rounded-2xl border border-[#E8E6DF] p-5"
                >
                  <div className="flex items-start justify-between gap-4 mb-3">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <Icon
                          name="search"
                          size={13}
                          className="text-[#5C6E8A]"
                        />
                        <p className="font-semibold text-sm text-[#1B2A4A]">
                          &quot;{search.query}&quot;
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-[#5C6E8A]">
                        <span className="flex items-center gap-1">
                          <Icon name="mapPin" size={10} />
                          {typeof search.filters.neighborhood === "string"
                            ? search.filters.neighborhood
                            : "All neighborhoods"}
                        </span>
                        {typeof search.filters.condition === "string" && (
                          <span>{conditionLabel(search.filters.condition)}</span>
                        )}
                        <span>
                          Saved{" "}
                          {new Date(search.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Badge variant="green" size="sm">
                        <Icon name="bell" size={9} /> Saved
                      </Badge>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={() => onNavigate("explore", savedSearchString(search.query, search.filters))}
                    >
                      View results →
                    </Button>
                  </div>
                </div>
              ))
            )}

            <div className="text-center pt-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("saved-searches")}
              >
                <Icon name="bell" size={14} />
                See alerts
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("explore")}
              >
                <Icon name="plus" size={14} />
                Save a new search
              </Button>
            </div>
          </div>
        )}

        {/* Price Alerts tab */}
        {activeTab === "Price Alerts" && (
          <div>
            <SectionHeader title="Price drops" subtitle="Saved items that cost less now than when you saved them" />
            {loading ? (
              <LoadState loading loadingLabel="Loading price drops…" />
            ) : error ? (
              <LoadState error={error} loadingLabel="" />
            ) : drops.length === 0 ? (
              <EmptyState
                title="No price drops yet"
                description="Save something you like. If the seller lowers the price, it shows up here and we notify you."
                action={() => onNavigate("explore")}
                actionLabel="Browse listings"
                icon={<Icon name="bell" size={24} />}
              />
            ) : (
              <div className="space-y-4">
                {drops.map(({ listing, was, now }) => {
                  const photo = mediaSrc(listing.images[0], "w=160&h=160&fit=crop&auto=format")
                  return (
                    <div
                      key={listing.id}
                      onClick={() => onNavigate("listing", listing.id)}
                      className="flex gap-4 bg-white rounded-2xl border border-[#E8E6DF] p-4 cursor-pointer card-hover"
                    >
                      <div className="w-20 h-20 rounded-xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]">
                        {photo && <img src={photo} alt="" className="w-full h-full object-cover" />}
                      </div>
                      <div className="flex-1">
                        <button type="button" className="font-semibold text-sm text-left text-[#1B2A4A] line-clamp-1">
                          {listing.title}
                        </button>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-lg font-bold text-[#1B2A4A]">{priceLabel(listing)}</span>
                          <span className="text-sm text-[#5C6E8A] line-through">${(was / 100).toLocaleString()}</span>
                          <Badge variant="coral" size="sm">↓ ${((was - now) / 100).toLocaleString()} off</Badge>
                        </div>
                        <p className="text-xs text-[#5C6E8A] mt-1">{listing.neighborhood}</p>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <SectionHeader
              title="New listing alerts"
              subtitle="We notify you when a new listing matches a search you saved"
              className="mt-8"
              action={() => onNavigate("saved-searches")}
              actionLabel="See alerts"
            />
          </div>
        )}

        {POST_TABS[activeTab] && (
          <SavedPosts key={activeTab} kind={POST_TABS[activeTab]} onNavigate={onNavigate} />
        )}
      </div>
    </div>
  )
}
