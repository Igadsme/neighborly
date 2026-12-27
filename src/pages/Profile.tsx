import { useEffect, useState } from 'react'
import { api, readStatus } from '../api/client'
import type { ApiFollow, ApiListing, ProfileReview, PublicProfile } from '../api/types'
import { Avatar, Badge, Button, Icon, ListingCard, LoadState } from '../components/ui'
import FollowButton from '../components/FollowButton'
import ReportDialog from '../components/ReportDialog'
import { useSaved } from '../lib/saved'
import { HOME_CITY } from '../lib/neighborhoods'
import { listingFromApi, memberSince, personName, relativeTime } from '../lib/view'

type Page = 'listing' | 'messages' | 'passport-edit' | 'profile'

interface ProfileProps {
  onNavigate: (p: Page, id?: string) => void
  userId?: string | null
  viewerId?: string | null
}

function profileName(profile: PublicProfile) {
  const named = [profile.firstName, profile.lastName].filter(Boolean).join(' ')
  return profile.displayName || named || 'Neighbor'
}

function ratingLabel(value: number | null) {
  if (value == null) return '—'
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1)
  return `${text}★`
}

function ratingBreakdown(reviews: ProfileReview[]) {
  return [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    percent: reviews.length === 0 ? 0 : Math.round((reviews.filter((review) => review.rating === stars).length / reviews.length) * 100),
  }))
}

/** Listings on a profile load this many at a time. */
const PROFILE_PAGE = 24

export default function Profile({ onNavigate, userId, viewerId }: ProfileProps) {
  // Nobody can message, report or block themselves.
  const own = !userId || userId === viewerId
  const [activeTab, setActiveTab] = useState<'listings' | 'reviews' | 'sold' | 'following'>('listings')
  const [profileNote, setProfileNote] = useState('')
  const [reporting, setReporting] = useState(false)
  const [following, setFollowing] = useState<ApiFollow[]>([])
  const follows = useSaved('neighbor')
  const [blocked, setBlocked] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [profile, setProfile] = useState<PublicProfile | null>(null)
  const [reviews, setReviews] = useState<ProfileReview[]>([])
  const [activeListings, setActiveListings] = useState<ApiListing[]>([])
  const [soldListings, setSoldListings] = useState<ApiListing[]>([])
  // The real counts from the server; the grids load a page at a time.
  const [activeTotal, setActiveTotal] = useState(0)
  const [soldTotal, setSoldTotal] = useState(0)
  const [loadingMore, setLoadingMore] = useState<'listings' | 'sold' | null>(null)
  const [sellerId, setSellerId] = useState<string | null>(null)

  const messageProfile = async () => {
    if (!userId) return
    setProfileNote('')
    try {
      const result = await api.conversations.create({
        participantId: userId,
        body: 'Hi, I saw your profile on Neighborly.',
      })
      onNavigate('messages', result.conversation.id)
    } catch (cause: unknown) {
      setProfileNote(readStatus(cause, 'Unable to message this neighbor.'))
    }
  }

  const toggleBlock = async () => {
    if (!userId) return
    setProfileNote('')
    try {
      if (blocked) {
        await api.safety.unblock(userId)
        setBlocked(false)
        setProfileNote('Profile unblocked.')
      } else {
        await api.safety.block(userId)
        setBlocked(true)
        setProfileNote('Profile blocked. You cannot message this person.')
      }
    } catch (cause: unknown) {
      setProfileNote(readStatus(cause, 'Unable to update this block.'))
    }
  }

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    const load = async () => {
      const id = userId || (await api.auth.me()).id
      if (userId) {
        const blocks = await api.safety.blocks().catch(() => [])
        if (active) setBlocked(blocks.some((row) => row.userId === userId))
      } else if (active) {
        setBlocked(false)
      }
      if (own) {
        // Only the member can see who they follow.
        const rows = await Promise.resolve().then(() => api.users.following()).catch(() => [])
        if (active) setFollowing(Array.isArray(rows) ? rows : [])
      }
      const [nextProfile, nextReviews, published, sold] = await Promise.all([
        api.users.profile(id),
        api.users.reviews(id),
        api.listings.list({ sellerId: id, limit: PROFILE_PAGE }),
        api.listings.list({ sellerId: id, status: 'SOLD', limit: PROFILE_PAGE }),
      ])
      if (!active) return
      setProfile(nextProfile)
      setReviews(nextReviews)
      setActiveListings(published.items ?? [])
      setSoldListings(sold.items ?? [])
      setSellerId(id)
      setActiveTotal(published.total ?? published.items?.length ?? 0)
      setSoldTotal(sold.total ?? sold.items?.length ?? 0)
    }
    load()
      .catch((cause) => {
        if (!active) return
        setProfile(null)
        setError(readStatus(cause, 'Profile could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [userId, own])

  const stillFollowed = follows.ready ? following.filter(({ person }) => follows.has(person.id)) : following
  const name = profile ? profileName(profile) : ''
  // Empty when the member chose not to show it.
  const since = profile?.memberSince ? memberSince(profile.memberSince) : ''
  const area = profile?.neighborhood || profile?.city || HOME_CITY
  const desktopPlace = profile ? [profile.neighborhood, profile.city].filter(Boolean).join(', ') || HOME_CITY : ''


  const loadMoreListings = async (tab: 'listings' | 'sold') => {
    if (!sellerId || loadingMore) return
    setLoadingMore(tab)
    try {
      const current = tab === 'listings' ? activeListings : soldListings
      const page = await api.listings.list({
        sellerId,
        ...(tab === 'sold' ? { status: 'SOLD' as const } : {}),
        limit: PROFILE_PAGE,
        offset: current.length,
      })
      const add = (rows: ApiListing[]) => [...rows, ...(page.items ?? []).filter(row => !rows.some(existing => existing.id === row.id))]
      if (tab === 'listings') {
        setActiveListings(add)
        setActiveTotal(page.total)
      } else {
        setSoldListings(add)
        setSoldTotal(page.total)
      }
    } catch (cause: unknown) {
      setError(readStatus(cause, 'More listings could not be loaded.'))
    } finally {
      setLoadingMore(null)
    }
  }

  const moreListings = (tab: 'listings' | 'sold') => {
    const shown = tab === 'listings' ? activeListings.length : soldListings.length
    const total = tab === 'listings' ? activeTotal : soldTotal
    if (shown === 0 || shown >= total) return null
    return (
      <div className="mt-6 flex flex-col items-center gap-2">
        <p className="text-xs text-[#5C6E8A]">Showing {shown} of {total}</p>
        <Button variant="outline" size="sm" disabled={loadingMore !== null} onClick={() => void loadMoreListings(tab)}>
          {loadingMore === tab ? 'Loading…' : 'Show more'}
        </Button>
      </div>
    )
  }
  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">

      {/* Cover / header */}
      <div className="h-32 md:h-44 bg-gradient-to-br from-[#1B2A4A] via-[#2D6A4F] to-[#40916C] relative">
        <div className="absolute inset-0 opacity-10">
          <svg viewBox="0 0 400 200" className="w-full h-full">
            <circle cx="50" cy="50" r="80" fill="white" />
            <circle cx="350" cy="150" r="100" fill="white" />
            <circle cx="200" cy="200" r="60" fill="white" />
          </svg>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 md:px-6">
        {(loading || error || !profile) && (
          <div className="py-8">
            <LoadState loading={loading} error={error || (!loading ? 'Profile could not be loaded.' : '')} loadingLabel="Loading profile…" />
          </div>
        )}

        {profile && !loading && !error && (
          <>
        {/* Profile header */}
        <div className="relative -mt-16 md:-mt-3 mb-6">
          <div className="flex items-end justify-between">
            <div className="flex items-end gap-4">
              <div className="relative">
                <Avatar
                  name={name}
                  size="xl"
                  className="rounded-full border-4 border-white shadow-lg"
                />
                {profile.emailVerified && (
                  <div className="absolute -bottom-1 -right-1 w-7 h-7 bg-[#2D6A4F] rounded-full flex items-center justify-center border-2 border-white shadow-sm">
                    <Icon name="check" size={12} className="text-white" />
                  </div>
                )}
              </div>
              <div className="pb-2 hidden md:block">
                <div className="flex items-center gap-2 mb-0.5">
                  <h1 className="font-display text-2xl font-semibold text-[#1B2A4A]">{name}</h1>
                </div>
                <p className="text-[#5C6E8A] text-sm">{desktopPlace}{since && ` · Member since ${since}`}</p>
              </div>
            </div>
            <div className="flex gap-2 pb-2">
              {!own && userId && !blocked && <FollowButton userId={userId} name={name} />}
              {own && (
                <Button variant="outline" size="sm" onClick={() => onNavigate('passport-edit')}>Edit profile</Button>
              )}
              {!own && (
                <Button variant="primary" size="sm" onClick={() => void messageProfile()}>
                  <Icon name="message" size={13} />
                  Message
                </Button>
              )}
            </div>
          </div>

          {/* Mobile name */}
          <div className="mt-4 md:hidden">
            <div className="flex items-center gap-2 mb-0.5">
              <h1 className="font-display text-2xl font-semibold text-[#1B2A4A]">{name}</h1>
            </div>
            <p className="text-[#5C6E8A] text-sm">{area}{since && ` · Member since ${since}`}</p>
          </div>
        </div>

        {/* Trust stats */}
        <div className="grid grid-cols-3 gap-4 mb-8">
          {[
            { label: 'Rating', value: ratingLabel(profile.ratingAverage), color: 'text-[#F59E0B]', bg: 'bg-[#FEF3C7]', icon: '⭐' },
            { label: 'Reviews', value: `${profile.reviewCount}`, color: 'text-[#1B2A4A]', bg: 'bg-[#F0FBF3]', icon: '💬' },
            { label: 'Sales', value: `${profile.soldCount}`, color: 'text-[#1B2A4A]', bg: 'bg-[#DDEEFF]', icon: '✅' },
          ].map(stat => (
            <div key={stat.label} className={`${stat.bg} rounded-2xl p-4 text-center`}>
              <div className="text-2xl mb-1">{stat.icon}</div>
              <p className={`font-bold text-lg font-display ${stat.color}`}>{stat.value}</p>
              <p className="text-xs text-[#4F607B] font-medium">{stat.label}</p>
            </div>
          ))}
        </div>

        {/* Verification badges */}
        <div className="flex flex-wrap gap-2 mb-8">
          {profile.emailVerified && <Badge variant="green">✓ Email verified</Badge>}
          <Badge variant="navy">👤 {profile.soldCount} completed sales</Badge>
        </div>

        {/* About */}
        <div className="bg-white rounded-2xl border border-[#E8E6DF] p-5 mb-6">
          <h2 className="font-semibold text-[#1B2A4A] mb-2">About</h2>
          <p className="text-sm text-[#5C6E8A] leading-relaxed">
            {profile.bio?.trim() || 'No bio yet.'}
          </p>
        </div>

        {/* Safety info */}
        <div className="bg-[#F0FBF3] border border-[#74C69D]/30 rounded-2xl p-4 mb-6 flex items-start gap-3">
          <Icon name="shield" size={16} className="text-[#2D6A4F] mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-semibold text-sm text-[#1B2A4A]">{profile.emailVerified ? 'Email verified neighbor' : 'Neighborly member'}</p>
            <p className="text-xs text-[#5C6E8A] mt-0.5">{name} has {profile.reviewCount} {profile.reviewCount === 1 ? 'review' : 'reviews'}{since && ` and has been a member since ${since}`}.</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 overflow-x-auto scrollbar-hide bg-[#F5F4EF] p-1 rounded-xl mb-6">
          {[
            { id: 'listings', label: `Active Listings (${activeTotal})` },
            { id: 'reviews', label: `Reviews (${profile.reviewCount})` },
            { id: 'sold', label: `Sold (${soldTotal})` },
            ...(own ? [{ id: 'following', label: `Following (${stillFollowed.length})` }] : []),
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`flex-1 whitespace-nowrap px-4 py-2 rounded-lg text-sm font-medium transition-all ${activeTab === tab.id ? 'bg-white text-[#1B2A4A] shadow-sm' : 'text-[#5C6E8A] hover:text-[#1B2A4A]'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Listings tab */}
        {activeTab === 'listings' && (
          activeListings.length === 0 ? (
            <p className="text-sm text-[#5C6E8A] text-center py-8">No active listings yet.</p>
          ) : (
            <div className="listing-grid">
              {activeListings.map(listing => (
                <ListingCard key={listing.id} listing={listingFromApi(listing)} onClick={() => onNavigate('listing', listing.id)} />
              ))}
            </div>
          )
        )}
        {activeTab === 'listings' && moreListings('listings')}

        {/* Reviews tab */}
        {activeTab === 'reviews' && (
          <div>
            {/* Rating summary */}
            <div className="bg-white rounded-2xl border border-[#E8E6DF] p-5 mb-6">
              <div className="flex items-center gap-6">
                <div className="text-center">
                  <p className="text-5xl font-bold font-display text-[#1B2A4A]">{profile.ratingAverage ?? '—'}</p>
                  <div className="flex my-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <span key={star} className={profile.ratingAverage != null && star <= Math.round(profile.ratingAverage) ? 'text-[#F59E0B]' : 'text-[#E8E6DF]'}>★</span>
                    ))}
                  </div>
                  <p className="text-xs text-[#5C6E8A]">{profile.reviewCount} reviews</p>
                </div>
                <div className="flex-1">
                  {ratingBreakdown(reviews).map(({ stars, percent }) => (
                    <div key={stars} className="flex items-center gap-2 mb-1">
                      <span className="text-xs text-[#5C6E8A] w-4">{stars}</span>
                      <span className="text-[#F59E0B] text-xs">★</span>
                      <div className="flex-1 h-2 bg-[#F5F4EF] rounded-full overflow-hidden">
                        <div className="h-full bg-[#F59E0B] rounded-full" style={{ width: `${percent}%` }} />
                      </div>
                      <span className="text-xs text-[#5C6E8A] w-8 text-right">{percent}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {reviews.length === 0 ? (
              <p className="text-sm text-[#5C6E8A] text-center py-8">No reviews yet.</p>
            ) : (
              <div className="space-y-4">
                {reviews.map((review) => (
                  <div key={review.id} className="bg-white rounded-2xl border border-[#E8E6DF] p-5">
                    <div className="flex items-start gap-3">
                      <Avatar name={personName(review.author)} size="sm" />
                      <div className="flex-1">
                        <div className="flex items-center justify-between mb-1">
                          <p className="font-semibold text-sm text-[#1B2A4A]">{personName(review.author)}</p>
                          <span className="text-xs text-[#5C6E8A]">{relativeTime(review.createdAt)}</span>
                        </div>
                        <div className="flex items-center gap-2 mb-2">
                          <div className="flex">
                            {[...Array(review.rating)].map((_, j) => <span key={j} className="text-[#F59E0B] text-xs">★</span>)}
                          </div>
                          {review.itemTitle && (
                            <>
                              <span className="text-xs text-[#5C6E8A]">·</span>
                              <span className="text-xs text-[#5C6E8A]">{review.itemTitle}</span>
                            </>
                          )}
                        </div>
                        <p className="text-sm text-[#5C6E8A] leading-relaxed">{review.body}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sold tab */}
        {activeTab === 'sold' && (
          soldListings.length === 0 ? (
            <p className="text-sm text-[#5C6E8A] text-center py-8">No sold listings yet.</p>
          ) : (
            <div className="listing-grid">
              {soldListings.map(listing => (
                <div key={listing.id} className="relative">
                  <ListingCard listing={{ ...listingFromApi(listing), saved: false }} onClick={() => onNavigate('listing', listing.id)} />
                  <div className="pointer-events-none absolute inset-0 bg-white/70 rounded-2xl flex items-center justify-center">
                    <Badge variant="navy">Sold</Badge>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
        {activeTab === 'sold' && moreListings('sold')}

        {/* Following tab */}
        {activeTab === 'following' && (
          stillFollowed.length === 0 ? (
            <p className="text-sm text-[#5C6E8A] text-center py-8">You are not following anyone yet. Follow a neighbor to hear when they list something.</p>
          ) : (
            <ul className="space-y-3">
              {stillFollowed.map(({ person }) => (
                <li key={person.id} className="flex items-center gap-3 rounded-2xl border border-[#E8E6DF] bg-white p-4">
                  <Avatar name={personName(person)} size="md" />
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => onNavigate('profile', person.id)} className="min-h-6 text-sm font-semibold text-[#1B2A4A] hover:underline">
                      {personName(person)}
                    </button>
                    <p className="text-xs text-[#5C6E8A]">{person.profile?.neighborhood}</p>
                  </div>
                  <FollowButton userId={person.id} name={personName(person)} />
                </li>
              ))}
            </ul>
          )
        )}

        {/* Report */}
        <div className="text-center mt-8">
          {!own && (
            <button
              onClick={() => { setProfileNote(''); setReporting(true) }}
              className="text-xs font-medium transition-colors text-[#5C6E8A] hover:text-[#5C6E8A]"
            >
              Report this profile
            </button>
          )}
          {!own && (
            <button
              onClick={() => void toggleBlock()}
              className="block mx-auto mt-2 text-xs font-medium transition-colors text-[#5C6E8A] hover:text-[#5C6E8A]"
            >
              {blocked ? 'Unblock this profile' : 'Block this profile'}
            </button>
          )}
          {reporting && (
            <ReportDialog
              target={{ targetType: 'USER', targetId: profile.id }}
              title="Report this profile"
              onClose={() => setReporting(false)}
              onSent={() => { setReporting(false); setProfileNote('Report submitted.') }}
            />
          )}
          {profileNote && <p className="text-xs text-[#A63D27] mt-2" role="alert">{profileNote}</p>}
        </div>
          </>
        )}
      </div>
    </div>
  )
}
