import { useEffect, useState, type FormEvent } from "react"
import { DialogPanel } from "../components/a11y"
import { Button, Badge, Avatar, Icon } from "../components/ui"
import type { Listing } from "../data"
import { api, ApiError } from "../api/client"
import { exploreSearchString } from "../lib/explore-link"
import { listingFromApi, mediaSrc } from "../lib/view"

type Page = "landing" | "onboarding" | "home" | "explore" | "categories" | "map" | "listing" | "create" | "messages" | "saved" | "profile" | "dashboard" | "housing" | "services" | "jobs" | "community" | "forgot-password"

interface LandingProps {
  onNavigate: (p: Page) => void
  onSignIn: (page?: string, id?: string) => void
  /** Opens the sign-in dialog straight away, for a visitor sent here to sign in. */
  openSignIn?: boolean
  onSignInShown?: () => void
}

const categories = [
  { icon: "🛋️", label: "For Sale", color: "#D8F3DC", page: "explore" },
  { icon: "🏠", label: "Housing", color: "#DDEEFF", page: "housing" },
  { icon: "💼", label: "Jobs", color: "#FEF3C7", page: "jobs" },
  { icon: "🔧", label: "Services", color: "#FDE8E0", page: "services" },
  { icon: "🚗", label: "Vehicles", color: "#EEF0F5", page: "explore", search: exploreSearchString({ category: "Vehicles" }) },
  { icon: "🎁", label: "Free Items", color: "#D8F3DC", page: "explore", search: exploreSearchString({ free: true }) },
  { icon: "🙋", label: "Requests", color: "#FDE8E0", page: "requests" },
  { icon: "🎭", label: "Events", color: "#DDEEFF", page: "community" },
]

const howItWorks = [
  {
    step: "01",
    icon: "🔍",
    title: "Find it, or ask for it",
    desc: "Search what neighbors have posted by category, price and neighborhood. If it isn't there, post what you need and let neighbors make you an offer.",
  },
  {
    step: "02",
    icon: "🤝",
    title: "Agree on the details",
    desc: "Compare offers, send a counteroffer, and message each other in the app. Profiles show the name and neighborhood the member chose to share.",
  },
  {
    step: "03",
    icon: "✅",
    title: "Meet and exchange",
    desc: "Agree on a time and place, pay each other directly, and confirm when it's done. An exchange is complete only when you both say so.",
  },
]

/*
 * Every line here describes something the product does today. A capability that
 * is only planned stays off this list until it works.
 */
const trustPoints = [
  {
    icon: "🏅",
    title: "Neighborly Passport",
    desc: "See a neighbor's completed exchanges and reviews before you decide.",
  },
  {
    icon: "⭐",
    title: "Two-Way Reviews",
    desc: "Both people can review each other, and only after an exchange is complete.",
  },
  {
    icon: "💬",
    title: "In-App Messaging",
    desc: "Arrange everything without handing out your phone number or email address.",
  },
  {
    icon: "📍",
    title: "Neighborhood, Not Address",
    desc: "Listings show the neighborhood you choose, never your street address.",
  },
  {
    icon: "🚫",
    title: "Block Anyone",
    desc: "Block a neighbor from their profile and they can no longer message you.",
  },
  {
    icon: "🚩",
    title: "Report a Problem",
    desc: "Report a listing, message or profile and it goes to a review queue.",
  },
]

const goodToKnow = [
  {
    icon: "💵",
    title: "You pay each other directly",
    text: "Neighborly doesn't take, hold or refund money. Check the item before you pay, and don't send money to someone you haven't met.",
  },
  {
    icon: "🪪",
    title: "We don't check IDs",
    text: "Nobody's identity or background is verified by Neighborly. Look at a neighbor's reviews and completed exchanges, and ask questions first.",
  },
  {
    icon: "🏙️",
    title: "Meet somewhere public",
    text: "Pick a busy, well-lit place for your first exchange, tell someone where you're going, and leave if something feels off.",
  },
]

export default function Landing({ onNavigate, onSignIn, openSignIn: openOnArrival = false, onSignInShown }: LandingProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [signInOpen, setSignInOpen] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [signInError, setSignInError] = useState("")
  const [signingIn, setSigningIn] = useState(false)
  const [pending, setPending] = useState<{ page: string; id?: string }>({ page: "home" })
  const [preview, setPreview] = useState<Listing[]>([])
  const [previewState, setPreviewState] = useState<"loading" | "ready" | "empty" | "error">("loading")
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number> | null>(null)

  useEffect(() => {
    let active = true
    api.listings
      .list({ status: "PUBLISHED", limit: 4 })
      .then((page) => {
        if (!active) return
        const rows = page.items ?? []
        if (rows.length === 0) {
          setPreview([])
          setPreviewState("empty")
          return
        }
        setPreview(rows.slice(0, 4).map((row) => listingFromApi(row)))
        setPreviewState("ready")
      })
      .catch(() => {
        if (active) setPreviewState("error")
      })
    api.categories
      .list()
      .then((items) => {
        if (!active || !Array.isArray(items)) return
        const next: Record<string, number> = {}
        for (const item of items) next[item.name] = item.listingCount ?? 0
        setCategoryCounts(next)
      })
      .catch(() => {
        if (active) setCategoryCounts({})
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!openOnArrival) return
    setPending({ page: "home" })
    setSignInError("")
    setSignInOpen(true)
    onSignInShown?.()
  }, [openOnArrival, onSignInShown])

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    openSignIn("explore", exploreSearchString({ query: searchQuery }) || undefined)
  }

  const openSignIn = (page = "home", id?: string) => {
    setPending({ page, id })
    setSignInError("")
    setSignInOpen(true)
  }

  const totalNearbyListings = categoryCounts
    ? Object.values(categoryCounts).reduce((total, count) => total + count, 0)
    : null

  // Only tiles the category list can count carry a number.
  const tileCount = (label: string) => {
    if (label === "Free Items") return "Give and take"
    if (label === "Requests") return "Ask your neighbors"
    if (label === "Events") return "See what's on"
    if (!categoryCounts) return "…"
    const count = label === "For Sale" ? totalNearbyListings ?? 0 : categoryCounts[label] ?? 0
    return `${count.toLocaleString()} ${count === 1 ? "listing" : "listings"}`
  }

  const submitSignIn = async () => {
    setSigningIn(true)
    setSignInError("")
    try {
      await api.auth.login({ email, password })
      onSignIn(pending.page, pending.id)
    } catch (cause) {
      setSignInError(
        cause instanceof ApiError
          ? cause.message
          : "Unable to sign in. Please try again.",
      )
    } finally {
      setSigningIn(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFAF7]">
      {/* Header */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-b border-[#E8E6DF]">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#2D6A4F] flex items-center justify-center">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <path
                  d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
                  fill="white"
                  stroke="white"
                  strokeWidth="1"
                />
                <polyline
                  points="9,22 9,13 15,13 15,22"
                  fill="none"
                  stroke="#D8F3DC"
                  strokeWidth="1.5"
                />
              </svg>
            </div>
            <span className="font-display font-semibold text-[#1B2A4A] text-lg">
              Neighborly
            </span>
          </div>
          <nav className="hidden md:flex items-center gap-6">
            {/*
              These read as inline text links, so they carry no visual
              padding. Vertical padding gives each one a 44px hit area for
              touch without changing how the row looks.
            */}
            <button
              type="button"
              onClick={() => openSignIn("explore")}
              className="py-3 text-sm font-medium text-[#5C6E8A] hover:text-[#1B2A4A]"
            >
              Browse
            </button>
            <button
              type="button"
              onClick={() => openSignIn("services")}
              className="py-3 text-sm font-medium text-[#5C6E8A] hover:text-[#1B2A4A]"
            >
              Services
            </button>
            <button
              type="button"
              onClick={() => openSignIn("housing")}
              className="py-3 text-sm font-medium text-[#5C6E8A] hover:text-[#1B2A4A]"
            >
              Housing
            </button>
            <button
              type="button"
              onClick={() => openSignIn("jobs")}
              className="py-3 text-sm font-medium text-[#5C6E8A] hover:text-[#1B2A4A]"
            >
              Jobs
            </button>
            <button
              type="button"
              onClick={() => openSignIn("home")}
              className="py-3 text-sm font-semibold text-[#1B2A4A] hover:text-[#2D6A4F]"
            >
              Sign in
            </button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("onboarding")}
            >
              Get started
            </Button>
          </nav>
          {/* The links above are hidden on phones, so phones keep the two
              that matter most. */}
          <div className="flex md:hidden items-center gap-2">
            <button
              type="button"
              onClick={() => openSignIn("home")}
              className="min-h-11 px-3 text-sm font-semibold text-[#1B2A4A] hover:text-[#2D6A4F]"
            >
              Sign in
            </button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("onboarding")}
            >
              Sign up
            </Button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="pt-16 min-h-screen relative overflow-hidden">
        <div className="absolute inset-0">
          <img
            src="https://images.unsplash.com/photo-1571068316344-75bc76f77890?w=1600&h=900&fit=crop&auto=format"
            alt="Friendly Atlanta neighborhood"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#1B2A4A]/90 via-[#1B2A4A]/60 to-transparent" />
        </div>

        <div className="relative max-w-7xl mx-auto px-6 py-24 md:py-36 flex flex-col md:flex-row items-center gap-12">
          <div className="flex-1 text-white">
            <div className="inline-flex items-center gap-2 bg-white/15 backdrop-blur-sm px-3 py-1.5 rounded-full text-sm font-medium mb-6 text-white border border-white/20">
              <span className="w-2 h-2 rounded-full bg-[#74C69D] animate-pulse" />
              {/*
                The count is the real number of listings the API reports,
                not a marketing figure. It used to read a hardcoded
                "3,200+ active listings in Atlanta", which on a real
                launch would be a number the product could not stand
                behind and that did not change no matter what was listed.
                While the count loads the badge says nothing numeric, so
                it never shows a stale or invented total.
              */}
              {totalNearbyListings === null
                ? "Listings from your neighbors"
                : `${totalNearbyListings.toLocaleString()} published ${totalNearbyListings === 1 ? "listing" : "listings"}`}
            </div>

            <h1 className="font-display text-5xl md:text-6xl lg:text-7xl font-semibold leading-[1.05] mb-6">
              Your neighborhood
              <br />
              <em className="not-italic text-[#74C69D]">has more</em>
              <br />
              to offer.
            </h1>

            <p className="text-lg md:text-xl text-white/80 mb-10 max-w-xl leading-relaxed">
              Buy, sell, rent, hire, borrow, give away, and ask for what you
              need, with neighbors around Atlanta.
            </p>

            {/* Search */}
            <form role="search" onSubmit={submitSearch} className="flex flex-col sm:flex-row gap-3 max-w-xl">
              <div className="relative flex-1">
                <Icon
                  name="search"
                  size={18}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5C6E8A] pointer-events-none"
                />
                <input
                  type="text"
                  aria-label="Search"
                  placeholder="What are you looking for?"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full h-13 pl-11 pr-4 bg-white text-[#1B2A4A] rounded-xl text-sm placeholder:text-[#5C6E8A] focus:outline-none focus:ring-2 focus:ring-[#2D6A4F]/30 shadow-lg"
                />
              </div>
              <button
                type="submit"
                className="h-13 px-7 bg-white text-[#1B2A4A] rounded-xl text-sm font-semibold hover:bg-[#F5F4EF] transition-colors shadow-lg"
              >
                Search
              </button>
            </form>

            <div className="flex items-center gap-4 mt-6">
              <Button
                variant="primary"
                size="lg"
                onClick={() => openSignIn("explore")}
                className="shadow-lg"
              >
                Explore Neighborly
              </Button>
              <Button
                size="lg"
                onClick={() => openSignIn("create")}
                className="bg-white/15 text-white border border-white/30 hover:bg-white/25 rounded-full px-7 py-3 h-12 text-base font-semibold transition-colors"
              >
                Post a Listing
              </Button>
            </div>

            {/* Trust indicators */}
            <div className="flex flex-wrap items-center gap-5 mt-8 text-white/70 text-sm">
              <span className="flex items-center gap-1.5">
                <span className="text-[#74C69D]">✓</span> Free to join
              </span>
              <span className="flex items-center gap-1.5">
                <span className="text-[#74C69D]">✓</span> Around Atlanta
              </span>
              <span className="flex items-center gap-1.5">
                <span className="text-[#74C69D]">✓</span> In-app messaging
              </span>
              <span className="flex items-center gap-1.5">
                <span className="text-[#74C69D]">✓</span> No fees
              </span>
            </div>
          </div>

          {/* Listing preview card */}
          {/*
            The badge is positioned against this wrapper. It was previously
            `absolute` with no positioned ancestor, so it resolved against a
            distant section and rendered over the page header. It also sits
            outside the `overflow-hidden` panel so the offset is not clipped.
          */}
          <div className="hidden lg:block w-80 flex-shrink-0 relative">
            <div className="bg-white rounded-3xl shadow-2xl overflow-hidden">
              {preview[0] && mediaSrc(preview[0].images[0], "w=600&h=400&fit=crop&auto=format") ? (
                <img
                  src={mediaSrc(preview[0].images[0], "w=600&h=400&fit=crop&auto=format")!}
                  alt={preview[0].title}
                  className="w-full h-44 object-cover"
                />
              ) : (
                <div className="w-full h-44 bg-[#F5F4EF]" />
              )}
              <div className="p-4">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <p className="font-semibold text-[#1B2A4A] text-sm leading-tight">
                      {previewState === "loading" ? "Loading listings…" : preview[0]?.title ?? "No published listings yet"}
                    </p>
                    <p className="text-xs text-[#5C6E8A] mt-0.5">
                      {preview[0] ? preview[0].neighborhood : previewState === "error" ? "Listings could not be loaded." : "Published listings will show up here"}
                    </p>
                  </div>
                  <span className="text-lg font-bold text-[#1B2A4A]">
                    {preview[0] ? (preview[0].isFree ? "Free" : preview[0].price == null ? "" : `$${preview[0].price.toLocaleString()}`) : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2 mb-3">
                  {preview[0]?.condition && (
                    <Badge variant="blue" size="sm">
                      {preview[0].condition}
                    </Badge>
                  )}
                  {preview[0] && (
                    <Badge variant="green" size="sm">
                      Published
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2 pt-3 border-t border-[#F5F4EF]">
                  <Avatar
                    // `listingFromApi` normalises the API seller into
                    // {name, avatar, rating}, so these fields are populated
                    // for real listings rather than falling back to
                    // placeholders.
                    src={preview[0]?.seller.avatar || ""}
                    name={preview[0]?.seller.name || "Neighbor"}
                    size="sm"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#1B2A4A]">
                      {preview[0]?.seller.name || "Neighbor"}
                    </p>
                    {/*
                      A rating is only stated when the data provides one.
                      A hardcoded "No rating yet" would assert something about
                      a real member that the app cannot verify.
                    */}
                    {typeof preview[0]?.seller.rating === "number" &&
                      preview[0].seller.rating > 0 && (
                        <p className="text-[11px] text-[#5C6E8A]">
                          Rated {preview[0].seller.rating.toFixed(1)}
                        </p>
                      )}
                  </div>
                  <button
                    onClick={() => openSignIn(preview[0] ? "listing" : "explore", preview[0]?.id)}
                    className="ml-auto bg-[#2D6A4F] text-white text-xs font-semibold px-3 py-1.5 rounded-full hover:bg-[#1B4332] transition-colors"
                  >
                    {preview[0] ? "View" : "Browse"}
                  </button>
                </div>
              </div>
              </div>
            {/*
              #B94C2A on this peach reads at 3.9:1, under the 4.5:1 minimum.
              #9C3A1B is the same hue carried far enough to clear it at 5.9:1.
            */}
            <div className="absolute -top-3 -right-3 bg-[#FDE8E0] rounded-2xl px-3 py-2 text-xs font-semibold text-[#9C3A1B] shadow-md">
              {preview[0] ? "Just listed" : "Your listing here"}
            </div>
          </div>
        </div>
      </section>

      {/* Categories */}
      <section className="py-20 max-w-7xl mx-auto px-6">
        <div className="text-center mb-12">
          <h2 className="font-display text-4xl font-semibold text-[#1B2A4A] mb-3">
            Everything local. All in one place.
          </h2>
          <p className="text-[#5C6E8A] text-lg max-w-2xl mx-auto">
            Furniture and electronics, homes and jobs, home services, events and
            things to borrow.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {categories.map((cat) => (
            <button
              key={cat.label}
              onClick={() => openSignIn(cat.page, cat.search)}
              className="group p-5 rounded-2xl border border-[#E8E6DF] bg-white hover:border-[#2D6A4F] hover:shadow-md transition-all text-left card-hover"
              style={{ backgroundColor: cat.color + "30" }}
            >
              <span className="text-3xl mb-3 block">{cat.icon}</span>
              <p className="font-semibold text-[#1B2A4A] text-sm">
                {cat.label}
              </p>
              <p className="text-xs text-[#5C6E8A] mt-0.5">
                {tileCount(cat.label)}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="py-20 bg-[#1B2A4A]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-14">
            <Badge variant="green" className="mb-4">
              How it works
            </Badge>
            <h2 className="font-display text-4xl font-semibold text-white mb-3">
              Simple. Clear. Local.
            </h2>
            {/*
              Body text on the navy section. #5C6E8A is the muted slate used
              across the light sections, where it clears AA. On #1B2A4A it
              measures 2.74:1, which fails the 4.5:1 minimum and leaves this
              copy genuinely hard to read. #A9B7CC keeps the same muted
              intent at 7.0:1.
            */}
            <p className="text-[#A9B7CC] text-lg">
              Three steps to find, connect, and exchange with neighbors.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-8">
            {howItWorks.map((step) => (
              <div key={step.step} className="relative">
                <div className="text-7xl font-display font-bold text-white/5 absolute -top-4 left-0">
                  {step.step}
                </div>
                <div className="relative pt-4">
                  <div className="text-4xl mb-4">{step.icon}</div>
                  <h3 className="font-display text-xl font-semibold text-white mb-3">
                    {step.title}
                  </h3>
                  <p className="text-[#A9B7CC] leading-relaxed">{step.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Trust & Safety */}
      <section className="py-20 bg-[#F5F4EF]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid lg:grid-cols-2 gap-16 items-center">
            <div>
              <Badge variant="coral" className="mb-4">
                Safety First
              </Badge>
              <h2 className="font-display text-4xl font-semibold text-[#1B2A4A] mb-5">
                &quot;Everything local.
                <br />
                <span className="text-[#2D6A4F]">Everyone accountable.</span>&quot;
              </h2>
              <p className="text-[#5C6E8A] text-lg leading-relaxed mb-8">
                Neighborly was built on the belief that local commerce should be
                open and human. You can see who you&apos;re dealing with, and
                what other neighbors said about them.
              </p>
              <Button
                variant="primary"
                size="lg"
                onClick={() => onNavigate("onboarding")}
              >
                Join Neighborly Free →
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {trustPoints.map((point) => (
                <div
                  key={point.title}
                  className="bg-white p-5 rounded-2xl border border-[#E8E6DF]"
                >
                  <div className="text-2xl mb-3">{point.icon}</div>
                  {/* h3, not h4: these sit directly under this section's h2, and skipping a
                      level breaks the heading outline a screen reader relies
                      on to navigate. */}
                  <h3 className="font-semibold text-[#1B2A4A] text-sm mb-1">
                    {point.title}
                  </h3>
                  <p className="text-xs text-[#5C6E8A] leading-relaxed">
                    {point.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Recently published */}
      <section className="py-20 max-w-7xl mx-auto px-6">
        <div className="flex items-end justify-between mb-8">
          <div>
            <h2 className="font-display text-3xl font-semibold text-[#1B2A4A]">
              New around Atlanta
            </h2>
            <p className="text-[#5C6E8A] mt-1">
              Recently published listings
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => openSignIn("explore")}>
            See all →
          </Button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
          {previewState === "loading" && <p className="text-sm text-[#5C6E8A] col-span-full">Loading listings…</p>}
          {previewState === "error" && <p className="text-sm text-[#A63D27] col-span-full" role="alert">Listings could not be loaded.</p>}
          {previewState === "empty" && <p className="text-sm text-[#5C6E8A] col-span-full">No published listings yet.</p>}
          {preview.map((listing) => {
            const photo = mediaSrc(listing.images[0], "w=400&h=300&fit=crop&auto=format")
            return (
            <div
              key={listing.id}
              onClick={() => openSignIn("listing", listing.id)}
              className="group cursor-pointer bg-white rounded-2xl border border-[#E8E6DF] overflow-hidden card-hover"
            >
              <div className="h-40 overflow-hidden bg-[#F5F4EF]">
                {photo && (
                  <img
                    src={photo}
                    alt={listing.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                )}
              </div>
              <div className="p-3">
                <p className="text-sm font-semibold text-[#1B2A4A] line-clamp-1">
                  <button type="button" className="text-left">{listing.title}</button>
                </p>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-sm font-bold text-[#1B2A4A]">
                    {listing.isFree ? (
                      <span className="text-[#2D6A4F]">Free</span>
                    ) : listing.price == null ? (
                      "Ask"
                    ) : (
                      `$${listing.price.toLocaleString()}`
                    )}
                  </span>
                  <span className="text-xs text-[#5C6E8A]">
                    {listing.neighborhood}
                  </span>
                </div>
              </div>
            </div>
            )
          })}
        </div>
      </section>

      {/* Good to know */}
      <section className="py-20 bg-gradient-to-br from-[#1B4332] to-[#2D6A4F]">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-12">
            <h2 className="font-display text-4xl font-semibold text-white mb-3">
              Good to know first
            </h2>
            <p className="text-[#B7E4C7] text-lg">
              What Neighborly does not do, so you can decide for yourself.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-6">
            {goodToKnow.map((item) => (
              <div
                key={item.title}
                className="bg-white/10 backdrop-blur-sm border border-white/20 p-6 rounded-2xl"
              >
                <div className="text-3xl mb-3" aria-hidden="true">{item.icon}</div>
                <h3 className="text-white font-semibold mb-2">{item.title}</h3>
                <p className="text-white/90 text-sm leading-relaxed">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-24 max-w-7xl mx-auto px-6 text-center">
        <div className="max-w-2xl mx-auto">
          <h2 className="font-display text-5xl font-semibold text-[#1B2A4A] mb-5">
            Start with
            <br />
            your neighborhood.
          </h2>
          <p className="text-[#5C6E8A] text-xl mb-10">
            Post something you don&apos;t need, or ask for something you do.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Button
              variant="primary"
              size="lg"
              onClick={() => onNavigate("onboarding")}
              className="px-10"
            >
              Join for free →
            </Button>
            <Button variant="outline" size="lg" onClick={() => openSignIn("explore")}>
              Browse listings
            </Button>
          </div>
          <p className="text-xs text-[#5C6E8A] mt-6">
            Free to join and browse.
          </p>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E8E6DF] bg-white py-12">
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-8 mb-10">
            <div className="col-span-2">
              <div className="flex items-center gap-2 mb-3">
                <div className="w-7 h-7 rounded-lg bg-[#2D6A4F] flex items-center justify-center">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
                      fill="white"
                    />
                  </svg>
                </div>
                <span className="font-display font-semibold text-[#1B2A4A]">
                  Neighborly
                </span>
              </div>
              <p className="text-sm text-[#5C6E8A] leading-relaxed max-w-xs">
                Everything local. Everyone accountable. A neighborhood
                marketplace for Atlanta.
              </p>
            </div>
            {/*
              Every entry goes somewhere. Company, help and legal pages are
              added here when they exist, not before.
            */}
            {[
              {
                title: "Browse",
                links: [
                  { label: "Listings", open: () => openSignIn("explore") },
                  { label: "Requests", open: () => openSignIn("requests") },
                  { label: "Housing", open: () => openSignIn("housing") },
                ],
              },
              {
                title: "Community",
                links: [
                  { label: "Services", open: () => openSignIn("services") },
                  { label: "Jobs", open: () => openSignIn("jobs") },
                  { label: "Discussions", open: () => openSignIn("community") },
                ],
              },
              {
                title: "Account",
                links: [
                  { label: "Log in", open: () => openSignIn("home") },
                  { label: "Create an account", open: () => onNavigate("onboarding") },
                  { label: "Reset your password", open: () => onNavigate("forgot-password") },
                ],
              },
            ].map((col) => (
              <div key={col.title}>
                {/* h3 for the same reason: the footer columns sit under the last h2. */}
                <h3 className="font-semibold text-[#1B2A4A] text-sm mb-3">
                  {col.title}
                </h3>
                <ul className="space-y-2">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      <button
                        type="button"
                        onClick={link.open}
                        className="inline-block py-1 text-sm text-[#5C6E8A] hover:text-[#1B2A4A] text-left"
                      >
                        {link.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="pt-8 border-t border-[#E8E6DF] flex flex-col md:flex-row items-center justify-between gap-4">
            <p className="text-xs text-[#5C6E8A]">
              © 2026 Neighborly. Atlanta, GA.
            </p>
            <div className="flex items-center gap-4 text-xs text-[#5C6E8A]">
              <span>🌎 Atlanta</span>
              <span>·</span>
              <span>{categoryCounts ? `${Object.values(categoryCounts).reduce((total, count) => total + count, 0).toLocaleString()} published listings` : "Listing counts loading"}</span>
            </div>
          </div>
        </div>
      </footer>

      {signInOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[#1B2A4A]/50 backdrop-blur-sm flex items-center justify-center px-4"
        >
          <DialogPanel label="Sign in to Neighborly" onClose={() => setSignInOpen(false)} className="w-full max-w-md bg-white rounded-3xl border border-[#E8E6DF] shadow-2xl p-6">
            <div className="flex items-start justify-between mb-6">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#1B2A4A]">
                  Welcome back
                </h2>
                <p className="text-sm text-[#5C6E8A] mt-1">
                  Sign in to continue to Neighborly.
                </p>
              </div>
              <button
                onClick={() => setSignInOpen(false)}
                className="text-[#5C6E8A] hover:text-[#1B2A4A]"
                aria-label="Close sign in"
              >
                ×
              </button>
            </div>
            <div className="space-y-4">
              {/*
                These fields carry a visible label rather than relying on the
                placeholder alone. A placeholder disappears on focus and is
                not reliably announced as the accessible name, so a screen
                reader user had no way to know which field was which.
              */}
              <div>
                <label
                  htmlFor="signin-email"
                  className="block text-sm font-medium text-[#1B2A4A] mb-1.5"
                >
                  Email address
                </label>
                <input
                  id="signin-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-12 px-4 bg-[#F5F4EF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:ring-2 focus:ring-[#2D6A4F]/20"
                />
              </div>
              <div>
                <label
                  htmlFor="signin-password"
                  className="block text-sm font-medium text-[#1B2A4A] mb-1.5"
                >
                  Password
                </label>
                <input
                  id="signin-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your password"
                  onKeyDown={(e) => e.key === "Enter" && submitSignIn()}
                  className="w-full h-12 px-4 bg-[#F5F4EF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:ring-2 focus:ring-[#2D6A4F]/20"
                />
              </div>
              {signInError && (
                <p className="text-sm text-[#B94C2A]" role="alert">
                  {signInError}
                </p>
              )}
              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={submitSignIn}
                disabled={signingIn}
              >
                {signingIn ? "Signing in..." : "Sign in"}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setSignInOpen(false)
                  onNavigate("forgot-password")
                }}
                className="w-full min-h-11 text-sm text-[#5A6B85] hover:underline"
              >
                Forgot your password?
              </button>
              <button
                type="button"
                onClick={() => {
                  setSignInOpen(false)
                  onNavigate("onboarding")
                }}
                className="w-full min-h-11 text-sm text-[#2D6A4F] font-medium hover:underline"
              >
                New to Neighborly? Create an account
              </button>
            </div>
          </DialogPanel>
        </div>
      )}
    </div>
  )
}
