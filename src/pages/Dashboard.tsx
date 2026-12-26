import { DialogPanel } from '../components/a11y'
import ResendVerification from '../components/ResendVerification'
import { useEffect, useState } from 'react'
import { Card, StatCard, Badge, Button, Icon, SectionHeader, TabBar, EmptyState, LoadState } from '../components/ui'
import { formatDate } from '../components/account-ui'
import CounterForm from '../components/offers/CounterForm'
import { api, readError, readStatus } from '../api/client'
import { acceptLabel, isViewersTurn, theirTerms } from '../lib/offers'
import type { ApiConversation, ApiTransaction, PublicProfile } from '../api/types'
import { activityItems, unreadConversations, type ActivityItem } from '../lib/activity'
import {
  dollars,
  exchangeAmount,
  exchangeTitle,
  firstName,
  listingFromApi,
  matchesOfferChip,
  requestDetailsFromOffers,
  mediaSrc,
  offerBadge,
  offerRowsForUser,
  personName,
  relativeTime,
  type OfferRow,
} from '../lib/view'
import type { Listing } from '../data'
import { MyListingOffers } from './marketplace/ListingOffers'

type Page = 'create' | 'listing' | 'messages' | 'request-create' | 'request-detail' | 'my-listings'

interface DashboardProps {
  onNavigate: (p: Page, id?: string) => void
}

const alertClass = 'rounded-xl border border-[#E8694A]/30 bg-[#FFF5F2] px-4 py-3 text-sm text-[#A63D27]'

type ReviewPrompt = {
  transactionId: string
  subjectId: string
  subjectName: string | null
  title: string
  status: string
}

export default function Dashboard({ onNavigate }: DashboardProps) {
  const [activeTab, setActiveTab] = useState('Overview')
  const [offerChip, setOfferChip] = useState('Received')
  const [userId, setUserId] = useState('')
  const [profileLabel, setProfileLabel] = useState('Neighbor')
  const [offerRows, setOfferRows] = useState<OfferRow[]>([])
  const [transactions, setTransactions] = useState<ApiTransaction[]>([])
  const [conversations, setConversations] = useState<ApiConversation[]>([])
  const [myListings, setMyListings] = useState<Listing[]>([])
  const [offersLoading, setOffersLoading] = useState(true)
  const [offersError, setOffersError] = useState('')
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({})
  const [counteringId, setCounteringId] = useState<string | null>(null)
  const [actingId, setActingId] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [skippedReviews, setSkippedReviews] = useState<string[]>([])
  const [reviewing, setReviewing] = useState<ReviewPrompt | null>(null)
  const [rating, setRating] = useState(0)
  const [reviewBody, setReviewBody] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [reviewSubmitted, setReviewSubmitted] = useState(false)
  const [submittingReview, setSubmittingReview] = useState(false)
  const [trust, setTrust] = useState<PublicProfile | null>(null)
  const [listingStatus, setListingStatus] = useState<Record<string, string>>({})
  const [listingNotes, setListingNotes] = useState<Record<string, string>>({})
  const [actingListingId, setActingListingId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setOffersLoading(true)
    setOffersError('')
    ;(async () => {
      const me = await api.auth.me()
      const [offerFeed, txs, convos, listingRows, profile] = await Promise.all([
        api.requests.offers("all"),
        api.transactions.list(),
        api.conversations.list(),
        api.listings.mine(),
        api.users.profile(me.id).catch(() => null),
      ])
      const details = requestDetailsFromOffers(offerFeed)
      if (!active) return
      const name = [me.profile?.firstName, me.profile?.lastName].filter(Boolean).join(' ')
      const place = me.profile?.neighborhood
      setUserId(me.id)
      setProfileLabel(place ? `${name || 'Neighbor'} · ${place}` : name || 'Neighbor')
      setTransactions(txs)
      setConversations(convos)
      // The public profile hides this when the member hides their trust signals.
      setTrust(profile && typeof profile.reviewCount === 'number' ? { ...profile, emailVerified: Boolean(me.emailVerifiedAt) } : null)
      setListingStatus(Object.fromEntries(listingRows.map((row) => [row.id, row.status ?? 'PUBLISHED'])))
      setMyListings(listingRows.map((row) => listingFromApi(row)))
      setOfferRows(offerRowsForUser(details, me.id))
    })()
      .catch((cause: unknown) => {
        if (!active) return
        setOffersError(readStatus(cause, 'Offers could not be loaded.'))
      })
      .finally(() => {
        if (active) setOffersLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadKey])

  const pendingOffers = offerRows.filter((offer) => isViewersTurn(offer, userId, offer.requester.id))
  const filteredOffers = offerRows.filter((offer) => matchesOfferChip(offer, offerChip, userId))

  const reviewPrompts: ReviewPrompt[] = transactions
    .filter((tx) => tx.status === 'COMPLETED' && tx.participants.some((p) => p.userId === userId))
    .filter((tx) => !tx.reviewedByMe && !skippedReviews.includes(tx.id))
    .map((tx) => {
      const other = tx.participants.find((p) => p.userId !== userId)
      return {
        transactionId: tx.id,
        subjectId: other?.userId ?? '',
        subjectName: other?.user?.profile?.firstName ?? null,
        title: exchangeTitle(tx) ?? 'Completed exchange',
        status: tx.status,
      }
    })

  const meetups = transactions
    .filter((tx) => ['SCHEDULED', 'IN_PROGRESS'].includes(tx.status))
    .flatMap((tx) => {
      const appointment = tx.appointments?.at(-1)
      if (!appointment) return []
      const other = tx.participants.find((p) => p.userId !== userId)
      return [{ tx, appointment, name: personName(other?.user) }]
    })
    .sort((a, b) => a.appointment.startsAt.localeCompare(b.appointment.startsAt))

  // What the member agreed to be paid. Neighbors pay each other directly, so
  // this is never a balance and never proof that money changed hands.
  const earnedCents = transactions
    .filter((tx) => tx.status === 'COMPLETED')
    .filter((tx) => tx.participants.some((p) => p.userId === userId && ['seller', 'offerer'].includes(p.role.toLowerCase())))
    .reduce((sum, tx) => sum + (exchangeAmount(tx) ?? 0), 0)

  const activity: ActivityItem[] = activityItems({
    offers: offerRows,
    transactions,
    conversations,
    userId,
    titles: new Map(offerRows.map((offer) => [offer.offerId, offer.requestTitle])),
  })

  const setOfferError = (offerId: string, message: string) => {
    setCardErrors((prev) => ({ ...prev, [offerId]: message }))
  }

  const runOfferAction = async (offer: OfferRow, action: 'accept' | 'decline') => {
    setActingId(offer.offerId)
    setOfferError(offer.offerId, '')
    try {
      if (action === 'accept') {
        const terms = theirTerms(offer, userId, offer.requester.id)
        await api.requests.acceptOffer(offer.requestId, offer.offerId, terms?.amountCents ?? null)
      } else if (offer.offerer.id === userId) await api.requests.withdrawOffer(offer.offerId)
      else await api.requests.rejectOffer(offer.requestId, offer.offerId)
      setReloadKey((key) => key + 1)
    } catch (cause: unknown) {
      setOfferError(offer.offerId, readError(cause, action === 'accept' ? 'Unable to accept this offer.' : 'Unable to decline this offer.'))
    } finally {
      setActingId(null)
    }
  }

  const openReview = (prompt: ReviewPrompt) => {
    setReviewing(prompt)
    setRating(0)
    setReviewBody('')
    setReviewError('')
    setReviewSubmitted(false)
  }

  const submitReview = async () => {
    if (!reviewing || !rating || !reviewBody.trim()) return
    if (reviewing.status !== 'COMPLETED') {
      setReviewError('Reviews are only allowed when the transaction is COMPLETED')
      return
    }
    if (!reviewing.subjectId) {
      setReviewError('Unable to submit this review. Please try again.')
      return
    }
    setSubmittingReview(true)
    setReviewError('')
    try {
      await api.reviews.create({
        transactionId: reviewing.transactionId,
        subjectId: reviewing.subjectId,
        rating,
        body: reviewBody.trim(),
      })
      setReviewSubmitted(true)
      const finishedId = reviewing.transactionId
      window.setTimeout(() => {
        setSkippedReviews((ids) => [...ids, finishedId])
        setReviewing(null)
        setSubmittingReview(false)
      }, 1600)
    } catch (cause: unknown) {
      setReviewError(readError(cause, 'Unable to submit this review. Please try again.'))
      setSubmittingReview(false)
    }
  }

  // A draft or paused listing has no public page, so it opens where its owner
  // can manage it instead.
  const isPublic = (id: string) => listingStatus[id] === 'PUBLISHED' || listingStatus[id] === 'SOLD'
  const openListing = (id: string) => (isPublic(id) ? onNavigate('listing', id) : onNavigate('my-listings'))

  const noteListing = (id: string, message: string) => {
    setListingNotes((prev) => ({ ...prev, [id]: message }))
  }

  const runListingAction = async (id: string, action: 'pause' | 'resume' | 'sold') => {
    setActingListingId(id)
    noteListing(id, '')
    try {
      if (action === 'pause') await api.listings.pause(id)
      else if (action === 'resume') await api.listings.publish(id)
      else await api.listings.markSold(id)
      setReloadKey((key) => key + 1)
    } catch (cause: unknown) {
      const fallback = action === 'sold' ? 'Unable to mark this listing sold.' : action === 'resume' ? 'Unable to resume this listing.' : 'Unable to pause this listing.'
      noteListing(id, readStatus(cause, fallback))
    } finally {
      setActingListingId(null)
    }
  }

  const completedExchanges = transactions.filter(
    (tx) => tx.status === 'COMPLETED' && tx.participants.some((p) => p.userId === userId),
  ).length
  const ratingLabel = trust?.ratingAverage == null ? 'No reviews yet' : `${trust.ratingAverage} from ${trust.reviewCount} review${trust.reviewCount === 1 ? '' : 's'}`
  const emailLabel = trust ? (trust.emailVerified ? 'Email confirmed' : 'Email not confirmed') : offersLoading ? '…' : 'Email status unavailable'
  const soldLabel = trust ? `${trust.soldCount} sold` : offersLoading ? '…' : '—'

  const offerThumb = (offer: OfferRow) => (
    <div className="w-14 h-14 rounded-xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]">
      {offer.imageUrl && <img src={offer.imageUrl} alt="" className="w-full h-full object-cover" />}
    </div>
  )

  const offerAlert = (offerId: string) =>
    cardErrors[offerId] ? (
      <div className={alertClass} role="alert">{cardErrors[offerId]}</div>
    ) : null

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      <div className="max-w-7xl mx-auto px-4 md:px-6 py-8">

        <div className="flex items-start justify-between mb-8">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#1B2A4A]">My dashboard</h1>
            <p className="text-[#5C6E8A] mt-1">{profileLabel}</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => onNavigate('create')}>
            <Icon name="plus" size={13} />
            Post listing
          </Button>
        </div>

        <div className="mb-8">
          <TabBar
            tabs={['Overview', 'My Listings', 'Offers', 'Activity']}
            active={activeTab}
            onChange={setActiveTab}
          />
        </div>

        {activeTab === 'Overview' && (
          <>
            <div className="bg-gradient-to-r from-[#1B2A4A] to-[#2D6A4F] rounded-3xl p-6 mb-8 text-white">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-white/70 mb-1 uppercase tracking-wide font-semibold">Account trust level</p>
                  <h2 className="font-display text-3xl font-semibold mb-2">Your record</h2>
                  <p className="text-white/70 text-sm">{emailLabel} · {completedExchanges} completed {completedExchanges === 1 ? 'exchange' : 'exchanges'} · {ratingLabel}</p>
                </div>
                <div className="text-right hidden md:block">
                  <div className="w-20 h-20 rounded-full border-4 border-white/30 flex items-center justify-center bg-white/10 text-2xl font-bold">
                    {trust?.ratingAverage == null ? '—' : trust.ratingAverage}
                  </div>
                  <p className="text-xs text-white/60 mt-1">Avg rating</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-4">
                <Badge variant={trust?.emailVerified ? 'green' : 'gray'}>{trust == null ? 'Email status unavailable' : trust.emailVerified ? '✓ Email confirmed' : 'Email not confirmed'}</Badge>
                {trust?.emailVerified === false && (
                  <ResendVerification className="min-h-8 rounded-lg bg-white px-3 text-xs font-semibold text-[#1B4332] disabled:opacity-60" />
                )}
                <Badge variant="blue">{trust?.ratingAverage == null ? 'No reviews yet' : `⭐ ${trust.ratingAverage} star rating`}</Badge>
                <Badge variant="amber">🏅 {soldLabel}</Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
              <StatCard label="Active Listings" value={offersLoading ? '…' : String(Object.values(listingStatus).filter((status) => status === 'PUBLISHED').length)} sub="Published" icon={<Icon name="tag" size={18} />} color="green" />
              <StatCard label="Offers to answer" value={offersLoading ? '…' : String(pendingOffers.length)} sub="Waiting for your reply" icon={<Icon name="dollar" size={18} />} color="blue" />
              <StatCard label="Messages" value={offersLoading ? '…' : String(conversations.length)} sub={offersLoading ? 'In your inbox' : `${unreadConversations(conversations, userId)} unread`} icon={<Icon name="message" size={18} />} color="coral" />
              <StatCard label="Earned" value={offersLoading ? '…' : `$${dollars(earnedCents)}`} sub={`Agreed prices, ${completedExchanges} completed`} icon={<Icon name="check" size={18} />} color="amber" />
            </div>

            <SectionHeader title="Pending offers" subtitle="Offers and counteroffers waiting for your answer" />
            <div className="space-y-3 mb-8">
              {offersLoading ? (
                <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 text-center text-sm text-[#5C6E8A]">Loading offers…</div>
              ) : offersError ? (
                <div className="bg-[#FFF5F2] border border-[#E8694A]/20 rounded-2xl p-5 text-sm text-[#C4512D]">
                  Offers could not be loaded. {offersError}
                </div>
              ) : pendingOffers.length === 0 ? (
                <EmptyState
                  title={offerRows.length === 0 ? 'No offers yet' : 'Nothing to answer'}
                  description="When neighbors respond to a request you posted, their offers will show up here."
                  action={() => onNavigate('request-create')}
                  actionLabel="Post a request"
                  icon={<Icon name="dollar" size={24} />}
                />
              ) : (
                pendingOffers.map((offer) => {
                  const terms = theirTerms(offer, userId, offer.requester.id)
                  const received = offer.requester.id === userId
                  if (!terms) return null
                  return (
                  <Card key={offer.offerId} className="flex flex-col gap-3">
                    <div className="flex items-center gap-4">
                      {offerThumb(offer)}
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm text-[#1B2A4A] line-clamp-1">{offer.requestTitle}</p>
                        <p className="text-xs text-[#5C6E8A]">
                          {firstName(received ? offer.offerer : offer.requester)} {terms.countered ? 'countered' : 'offered'}{' '}
                          {terms.amountCents == null ? (
                            terms.message
                          ) : (
                            <strong className="text-[#1B2A4A]">${dollars(terms.amountCents)}</strong>
                          )}
                          {offer.budgetCents != null && <> · budget ${dollars(offer.budgetCents)}</>}
                          {' · '}
                          {relativeTime(offer.createdAt)}
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button disabled={actingId === offer.offerId} onClick={() => void runOfferAction(offer, 'accept')} className="px-3 py-1.5 bg-[#2D6A4F] text-white text-xs font-semibold rounded-lg hover:bg-[#1B4332] transition-colors disabled:opacity-40">{acceptLabel(terms)}</button>
                        <button disabled={actingId === offer.offerId} onClick={() => setCounteringId(counteringId === offer.offerId ? null : offer.offerId)} className="px-3 py-1.5 bg-white border border-[#E8E6DF] text-[#5C6E8A] text-xs font-semibold rounded-lg hover:bg-[#F5F4EF] transition-colors disabled:opacity-40">Counter</button>
                        <button disabled={actingId === offer.offerId} onClick={() => void runOfferAction(offer, 'decline')} className="px-3 py-1.5 bg-white border border-[#E8E6DF] text-[#B94C2A] text-xs font-semibold rounded-lg hover:bg-[#FDE8E0] transition-colors disabled:opacity-40">{received ? 'Decline' : 'Withdraw'}</button>
                      </div>
                    </div>
                    {offerAlert(offer.offerId)}
                    {counteringId === offer.offerId && (
                      <CounterForm
                        offerId={offer.offerId}
                        onCancel={() => setCounteringId(null)}
                        onSent={() => {
                          setCounteringId(null)
                          setReloadKey((key) => key + 1)
                        }}
                      />
                    )}
                  </Card>
                  )
                })
              )}
            </div>

            {meetups.length > 0 && (
              <>
                <SectionHeader title="Upcoming meetups" />
                <div className="grid md:grid-cols-2 gap-4 mb-8">
                  {meetups.map(({ tx, appointment, name }) => (
                    <Card key={tx.id} className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[#DDEEFF] flex items-center justify-center flex-shrink-0">
                        <Icon name="calendar" size={18} className="text-[#2B5F8E]" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm text-[#1B2A4A]">{name}</p>
                        <p className="text-xs text-[#5C6E8A] mt-0.5">{formatDate(appointment.startsAt)}</p>
                        {appointment.locationNote && (
                          <p className="flex items-center gap-1 text-xs text-[#5C6E8A] mt-1">
                            <Icon name="mapPin" size={10} className="text-[#B94C2A]" />
                            {appointment.locationNote}
                          </p>
                        )}
                        <p className="text-xs text-[#5C6E8A] mt-0.5">Re: {exchangeTitle(tx) ?? 'Exchange'}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('messages', tx.conversationId ?? undefined)}
                        className="min-h-6 text-xs font-semibold text-[#2B5F8E] flex-shrink-0"
                      >
                        Message
                      </button>
                    </Card>
                  ))}
                </div>
              </>
            )}

            <SectionHeader title="Reviews to complete" subtitle="Leave reviews for recent transactions" />
            <div className="space-y-3">
              {offersLoading ? (
                <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 text-center text-sm text-[#5C6E8A]">Loading offers…</div>
              ) : reviewPrompts.length === 0 ? (
                <EmptyState
                  title="No reviews waiting"
                  description="After a completed exchange, you can rate your neighbor from here."
                  action={() => setActiveTab('Offers')}
                  actionLabel="View offers"
                  icon={<Icon name="star" size={24} />}
                />
              ) : (
                reviewPrompts.map((prompt) => (
                  <Card key={prompt.transactionId} className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]" />
                    <div className="flex-1">
                      <p className="text-xs text-[#5C6E8A]">Transaction complete</p>
                      <p className="font-semibold text-sm text-[#1B2A4A]">{prompt.title}</p>
                    </div>
                    <div className="flex items-center gap-4">
                      <Button variant="soft" size="xs" onClick={() => openReview(prompt)}>
                        {prompt.subjectName ? `Rate ${prompt.subjectName}` : 'Rate neighbor'}
                      </Button>
                      <button
                        onClick={() => setSkippedReviews((ids) => [...ids, prompt.transactionId])}
                        className="text-sm text-[#5C6E8A] hover:text-[#1B2A4A]"
                      >
                        Skip
                      </button>
                    </div>
                  </Card>
                ))
              )}
            </div>
          </>
        )}

        {activeTab === 'My Listings' && (
          <div className="space-y-4">
            {offersLoading ? (
              <LoadState loading loadingLabel="Loading listings…" />
            ) : offersError ? (
              <LoadState error={offersError} loadingLabel="Loading listings…" />
            ) : myListings.length === 0 ? (
              <EmptyState
                title="No listings yet"
                description="Listings you publish will show up here."
                action={() => onNavigate('create')}
                actionLabel="Post a listing"
                icon={<Icon name="tag" size={24} />}
              />
            ) : myListings.map(listing => {
              const photo = mediaSrc(listing.images[0], 'w=160&h=160&fit=crop&auto=format')
              return (
              <Card key={listing.id} padding="none">
                <div className="flex gap-4 p-4">
                  {/* The title opens the same page, so this stays out of the tab order. */}
                  <button type="button" tabIndex={-1} aria-hidden="true" className="w-20 h-20 rounded-2xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]" onClick={() => openListing(listing.id)}>
                    {photo && <img src={photo} alt={listing.title} className="w-full h-full object-cover" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-sm text-[#1B2A4A] line-clamp-1 hover:text-[#2D6A4F]"><button type="button" className="text-left" onClick={() => openListing(listing.id)}>{listing.title}</button></p>
                      <span className="font-bold text-[#1B2A4A] flex-shrink-0">{listing.isFree ? 'Free' : listing.price == null ? '—' : `$${listing.price.toLocaleString()}`}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-1 mb-3">
                      <Badge variant={listingStatus[listing.id] === 'SOLD' ? 'gray' : ['ARCHIVED', 'RESERVED'].includes(listingStatus[listing.id]) ? 'amber' : listingStatus[listing.id] === 'DRAFT' ? 'blue' : 'green'} size="sm">
                        {listingStatus[listing.id] === 'ARCHIVED' ? 'Paused' : listingStatus[listing.id] === 'SOLD' ? 'Sold' : listingStatus[listing.id] === 'DRAFT' ? 'Draft' : listingStatus[listing.id] === 'RESERVED' ? 'Reserved' : 'Active'}
                      </Badge>
                      <span className="text-xs text-[#5C6E8A]">Posted {listing.postedAt} · {listing.savedCount} {listing.savedCount === 1 ? 'save' : 'saves'}</span>
                    </div>
                  </div>
                </div>
                <div className="border-t border-[#F5F4EF] px-4 py-3">
                  <div className="flex gap-2">
                    <Button variant="outline" size="xs" onClick={() => openListing(listing.id)}>{isPublic(listing.id) ? 'View' : 'Manage'}</Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={actingListingId === listing.id || listingStatus[listing.id] === 'SOLD' || listingStatus[listing.id] === 'DRAFT'}
                      onClick={() => void runListingAction(listing.id, listingStatus[listing.id] === 'ARCHIVED' ? 'resume' : 'pause')}
                    >
                      {listingStatus[listing.id] === 'ARCHIVED' ? 'Resume' : 'Pause'}
                    </Button>
                    <button
                      disabled={actingListingId === listing.id || listingStatus[listing.id] === 'SOLD' || listingStatus[listing.id] === 'DRAFT'}
                      onClick={() => void runListingAction(listing.id, 'sold')}
                      className="ml-auto text-xs text-[#5C6E8A] hover:text-[#B94C2A] transition-colors disabled:opacity-40"
                    >
                      {listingStatus[listing.id] === 'SOLD' ? 'Sold' : 'Mark sold'}
                    </button>
                  </div>
                  {listingNotes[listing.id] && <p className="text-xs text-[#A63D27] mt-2" role="alert">{listingNotes[listing.id]}</p>}
                </div>
              </Card>
              )
            })}
            <button onClick={() => onNavigate('create')} className="w-full py-4 border-2 border-dashed border-[#E8E6DF] rounded-2xl text-sm text-[#5C6E8A] hover:border-[#2D6A4F] hover:text-[#2D6A4F] transition-all flex items-center justify-center gap-2">
              <Icon name="plus" size={16} />
              Post a new listing
            </button>
          </div>
        )}

        {activeTab === 'Offers' && (
          <div className="space-y-4">
            <div className="flex gap-2 mb-2">
              {['Received', 'Sent', 'Accepted', 'Declined'].map(t => (
                <button
                  key={t}
                  onClick={() => setOfferChip(t)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${offerChip === t ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'border-[#E8E6DF] text-[#5C6E8A] hover:border-[#2D6A4F] hover:text-[#2D6A4F] bg-white'}`}
                >
                  {t}
                </button>
              ))}
            </div>
            {offersLoading ? (
              <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 text-center text-sm text-[#5C6E8A]">Loading offers…</div>
            ) : offersError ? (
              <div className="bg-[#FFF5F2] border border-[#E8694A]/20 rounded-2xl p-5 text-sm text-[#C4512D]">
                Offers could not be loaded. {offersError}
              </div>
            ) : filteredOffers.length === 0 ? (
              <EmptyState
                title="No offers yet"
                description="When neighbors respond to a request you posted, their offers will show up here."
                action={() => onNavigate('request-create')}
                actionLabel="Post a request"
                icon={<Icon name="dollar" size={24} />}
              />
            ) : (
              filteredOffers.map((offer) => {
                const badge = offerBadge(offer.status)
                return (
                  <Card key={offer.offerId} className="flex items-center gap-4">
                    {offerThumb(offer)}
                    <div className="flex-1">
                      <p className="font-semibold text-sm text-[#1B2A4A]">{offer.requestTitle}</p>
                      <p className="text-xs text-[#5C6E8A]">{firstName(offer.offerer)} · {relativeTime(offer.createdAt)}</p>
                      {offer.amountCents == null ? (
                        <p className="text-xs text-[#5C6E8A] mt-1">{offer.message}</p>
                      ) : (
                        <div className="flex items-center gap-2 mt-1">
                          <span className="font-bold text-[#1B2A4A]">${dollars(offer.amountCents)}</span>
                          {offer.budgetCents != null && (
                            <>
                              <span className="text-xs text-[#5C6E8A]">of</span>
                              <span className="text-sm text-[#5C6E8A]">${dollars(offer.budgetCents)}</span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                    <Button variant="outline" size="xs" onClick={() => onNavigate('request-detail', offer.requestId)}>View request</Button>
                  </Card>
                )
              })
            )}
            <MyListingOffers onNavigate={onNavigate} />
          </div>
        )}

        {activeTab === 'Activity' && (
          <div className="space-y-3">
            {offersLoading ? (
              <LoadState loading loadingLabel="Loading activity…" />
            ) : offersError ? (
              <LoadState error={offersError} loadingLabel="Loading activity…" />
            ) : activity.length === 0 ? (
              <EmptyState
                title="No activity yet"
                description="Messages, offers, and exchanges will show up here."
                action={() => onNavigate('request-create')}
                actionLabel="Post a request"
                icon={<Icon name="trendingUp" size={24} />}
              />
            ) : activity.map((item) => (
              <div key={item.id} className="flex items-start gap-3 p-4 bg-white rounded-2xl border border-[#E8E6DF]">
                <span className="text-xl flex-shrink-0">{item.icon}</span>
                <div className="flex-1">
                  <p className="text-sm text-[#1B2A4A]">{item.text}</p>
                  <p className="text-xs text-[#5C6E8A] mt-0.5">{item.time}</p>
                </div>
                {item.type === 'message' && <button onClick={() => onNavigate('messages')} className="text-xs text-[#2B5F8E] font-medium flex-shrink-0">Reply →</button>}
                {item.conversationId && <button onClick={() => onNavigate('messages', item.conversationId)} className="text-xs text-[#2D6A4F] font-medium flex-shrink-0">Open exchange →</button>}
                {item.type === 'offer' && <button onClick={() => setActiveTab('Offers')} className="text-xs text-[#2D6A4F] font-medium flex-shrink-0">View offer →</button>}
              </div>
            ))}
          </div>
        )}
      </div>

      {reviewing && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end md:items-center justify-center p-4">
          <DialogPanel label={`Rate ${reviewing.subjectName ?? 'neighbor'}`} onClose={() => setReviewing(null)} className="bg-white rounded-3xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">Rate {reviewing.subjectName ?? 'neighbor'}</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setReviewing(null)}
                className="w-8 h-8 rounded-full bg-[#F5F4EF] flex items-center justify-center hover:bg-[#E8E6DF] transition-colors"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            <div className="flex gap-3 p-3 bg-[#F5F4EF] rounded-xl mb-4">
              <div className="w-12 h-12 rounded-lg bg-[#E8E6DF] flex-shrink-0" />
              <div>
                <p className="text-xs font-semibold text-[#1B2A4A] line-clamp-1">{reviewing.title}</p>
                <p className="text-xs text-[#5C6E8A]">Transaction complete</p>
              </div>
            </div>
            {reviewSubmitted ? (
              <div className="text-center py-4">
                <div className="text-3xl mb-2">✅</div>
                <p className="font-semibold text-[#1B2A4A]">Review submitted</p>
                <p className="text-sm text-[#5C6E8A]">Thanks for rating your neighbor.</p>
              </div>
            ) : (
              <>
                <div className="flex gap-2 mb-3">
                  {[1, 2, 3, 4, 5].map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-label={`${value} star${value === 1 ? '' : 's'}`}
                      aria-pressed={rating === value}
                      onClick={() => setRating(value)}
                      className={`text-2xl ${rating >= value ? 'text-[#F59E0B]' : 'text-[#E8E6DF]'}`}
                    >
                      ★
                    </button>
                  ))}
                </div>
                {reviewError && (
                  <div className={`${alertClass} mb-3`} role="alert">{reviewError}</div>
                )}
                <textarea
                  aria-label="Your review"
                  value={reviewBody}
                  onChange={(event) => setReviewBody(event.target.value)}
                  placeholder="How did the exchange go?"
                  rows={3}
                  className="w-full p-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] resize-none focus:outline-none focus:border-[#2D6A4F] focus:bg-white transition-all"
                />
                <div className="flex justify-end mt-3">
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => void submitReview()}
                    disabled={!rating || !reviewBody.trim() || submittingReview}
                  >
                    Submit review
                  </Button>
                </div>
              </>
            )}
          </DialogPanel>
        </div>
      )}
    </div>
  )
}
