import { useEffect, useState } from 'react'
import { Avatar, StarRating, Badge, Button, Icon, InlineAlert, LoadState, SaveButton } from '../components/ui'
import { DialogPanel, Modal } from '../components/a11y'
import PostEditor from '../components/PostEditor'
import ShareButton from '../components/ShareButton'
import type { ApiServiceListing } from '../api/types'
import { hasDisplayableRating } from '../lib/ratings'
import { api, readStatus } from '../api/client'
import { mediaSrc } from '../lib/view'
import { serviceCard, type ServiceCard } from '../lib/verticals'
import { ShowMore, useLoadMore } from '../lib/load-more'
import { ReportButton, useReport } from '../components/ReportDialog'
import PhotoPicker, { uploadEach } from '../components/PhotoPicker'

interface ServicesProps {
  /** `open=<id>` shows one service, as linked from a share or a saved item. */
  query?: string | null
  viewerId?: string | null
  onNavigate: (p: 'messages' | 'service-quotes' | 'profile', id?: string) => void
}

const serviceCategories = [
  { emoji: '🧹', label: 'Cleaning' },
  { emoji: '📦', label: 'Moving' },
  { emoji: '📚', label: 'Tutoring' },
  { emoji: '🔧', label: 'Repair' },
  { emoji: '📷', label: 'Photography' },
  { emoji: '🌱', label: 'Lawn Care' },
  { emoji: '💻', label: 'Tech Help' },
  { emoji: '🏋️', label: 'Fitness' },
  { emoji: '🎨', label: 'Design' },
  { emoji: '🍳', label: 'Cooking' },
]

export default function Services({ query: routeQuery, viewerId = null, onNavigate }: ServicesProps) {
  const [selected, setSelected] = useState<ApiServiceListing | null>(null)
  const [editing, setEditing] = useState<ApiServiceListing | null>(null)
  const [notice, setNotice] = useState('')
  const reporting = useReport(setNotice)
  const [activeCategory, setActiveCategory] = useState<string | null>(null)
  const [searchDraft, setSearchDraft] = useState('')
  const [query, setQuery] = useState('')
  const [showBooking, setShowBooking] = useState(false)
  const [bookingService, setBookingService] = useState<ServiceCard | null>(null)
  const [bookingDate, setBookingDate] = useState('')
  const [bookingTime, setBookingTime] = useState('')
  const [bookingNotes, setBookingNotes] = useState('')
  const [bookingAddress, setBookingAddress] = useState('')
  const [bookingSent, setBookingSent] = useState(false)
  const [bookingError, setBookingError] = useState('')
  const [sending, setSending] = useState(false)
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({})
  const [actionNote, setActionNote] = useState('')
  const [messagingId, setMessagingId] = useState<string | null>(null)
  const [providerOpen, setProviderOpen] = useState(false)
  const [providerTitle, setProviderTitle] = useState('')
  const [providerBusiness, setProviderBusiness] = useState('')
  const [providerDescription, setProviderDescription] = useState('')
  const [providerCategory, setProviderCategory] = useState('Cleaning')
  const [providerPrice, setProviderPrice] = useState('')
  const [providerLocation, setProviderLocation] = useState('')
  const [providerAvailability, setProviderAvailability] = useState('')
  const [providerPhotos, setProviderPhotos] = useState<File[]>([])
  const [providerNote, setProviderNote] = useState('')
  const [providerError, setProviderError] = useState('')
  const [providerSending, setProviderSending] = useState(false)
  const [providerSent, setProviderSent] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const id = new URLSearchParams(routeQuery ?? '').get('open')
    if (!id) return
    let active = true
    api.services
      .get(id)
      .then((row) => {
        if (active) setSelected(row)
      })
      .catch((cause: unknown) => {
        if (active) setActionNote(readStatus(cause, 'That service is no longer listed.'))
      })
    return () => {
      active = false
    }
  }, [routeQuery])

  // Counted on the server across every published service, not the first page.
  useEffect(() => {
    let active = true
    api.services
      .categoryCounts()
      .then(counts => {
        if (active) setCategoryCounts(counts)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [reloadKey])

  const list = useLoadMore<ApiServiceListing>(
    async (offset, limit) => ({
      items: await api.services.list({
        query: query.trim() || undefined,
        category: activeCategory || undefined,
        limit,
        offset,
      }),
    }),
    [activeCategory, query, reloadKey],
    { errorMessage: 'Services could not be loaded.' }
  )
  const rows = list.items
  const loading = list.loading
  const error = list.error

  const messageProvider = async (svc: ServiceCard) => {
    setMessagingId(svc.id)
    setActionNote('')
    try {
      const result = await api.conversations.create({
        participantId: svc.ownerId,
        body: `Hi, I'm interested in "${svc.title}".`,
      })
      onNavigate('messages', result.conversation.id)
    } catch (cause: unknown) {
      setActionNote(readStatus(cause, 'Unable to message this provider.'))
    } finally {
      setMessagingId(null)
    }
  }

  const openBooking = (svc: ServiceCard) => {
    setBookingService(svc)
    setBookingDate('')
    setBookingTime('')
    setBookingNotes('')
    setBookingAddress('')
    setBookingError('')
    setBookingSent(false)
    setShowBooking(true)
  }

  const sendRequest = async () => {
    if (!bookingService || sending) return
    if (bookingNotes.trim().length < 2) {
      setBookingError('Tell them a bit more about what you need.')
      return
    }
    setSending(true)
    setBookingError('')
    try {
      await api.services.requestQuote(bookingService.id, {
        notes: bookingNotes.trim(),
        preferredDate: bookingDate || undefined,
        preferredTime: bookingTime || undefined,
        address: bookingAddress.trim() || undefined,
      })
      setBookingSent(true)
      window.setTimeout(() => {
        setShowBooking(false)
        setBookingSent(false)
        setSending(false)
      }, 1800)
    } catch (cause: unknown) {
      setBookingError(readStatus(cause, 'Unable to send this quote request.'))
      setSending(false)
    }
  }

  const publishService = async () => {
    const dollars = Number(providerPrice)
    if (providerTitle.trim().length < 3 || providerBusiness.trim().length < 2 || providerDescription.trim().length < 10) {
      setProviderError('Add a title, business name, and a description of at least 10 characters.')
      return
    }
    if (!Number.isFinite(dollars) || dollars < 0) {
      setProviderError('Enter a starting price.')
      return
    }
    if (providerLocation.trim().length < 2 || providerAvailability.trim().length < 2) {
      setProviderError('Add a location and availability.')
      return
    }
    setProviderSending(true)
    setProviderError('')
    try {
      const created = await api.services.create({
        title: providerTitle.trim(),
        businessName: providerBusiness.trim(),
        description: providerDescription.trim(),
        category: providerCategory,
        startingPriceCents: Math.round(dollars * 100),
        location: providerLocation.trim(),
        availability: providerAvailability.trim(),
      })
      const note = await uploadEach(providerPhotos, (file) => api.services.setPhoto(created.id, file))
      setProviderNote(note ?? '')
      setProviderPhotos([])
      setProviderSent(true)
      // A photo that did not upload is said, and stays said until it is closed.
      if (note) return
      window.setTimeout(() => {
        setProviderOpen(false)
        setProviderSent(false)
        setProviderSending(false)
        setReloadKey((key) => key + 1)
      }, 1200)
    } catch (cause: unknown) {
      setProviderError(readStatus(cause, 'Unable to publish this service.'))
      setProviderSending(false)
    }
  }

  function closeProvider() {
    setProviderOpen(false)
    if (!providerSent) return
    setProviderSent(false)
    setProviderSending(false)
    setProviderNote('')
    setReloadKey((key) => key + 1)
  }

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      {reporting.dialog}

      {/* Hero */}
      <div className="bg-gradient-to-br from-[#1B2A4A] to-[#2D6A4F] py-12 px-4 md:px-6 text-center">
        <h1 className="font-display text-4xl md:text-5xl font-semibold text-white mb-3">Local services</h1>
        <p className="text-white/70 text-lg mb-6 max-w-xl mx-auto">Find neighbors who offer cleaning, moving, tutoring, repairs, and more.</p>
        <div className="relative max-w-lg mx-auto">
          <Icon name="search" size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5C6E8A]" />
          <input
            type="text"
            value={searchDraft}
            onChange={e => setSearchDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') setQuery(searchDraft) }}
            placeholder="What service do you need?"
            className="w-full h-13 pl-12 pr-36 bg-white rounded-2xl text-sm text-[#1B2A4A] placeholder:text-[#5C6E8A] focus:outline-none shadow-md"
          />
          <button
            onClick={() => setQuery(searchDraft)}
            className="absolute right-2 top-1/2 -translate-y-1/2 bg-[#C4512D] text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-[#A63D27] transition-colors"
          >
            Search
          </button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-6 py-8">

        <div className="mb-4 flex justify-end">
          <Button variant="outline" size="sm" onClick={() => onNavigate('service-quotes')}>Quote requests</Button>
        </div>

        {/* Category pills */}
        <div className="flex flex-wrap gap-2 mb-8">
          <button
            onClick={() => setActiveCategory(null)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition-all ${!activeCategory ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF] hover:border-[#2D6A4F]/30'}`}
          >
            All services
          </button>
          {serviceCategories.map(cat => (
            <button
              key={cat.label}
              onClick={() => setActiveCategory(activeCategory === cat.label ? null : cat.label)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition-all ${activeCategory === cat.label ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF] hover:border-[#2D6A4F]/30'}`}
            >
              {cat.emoji} {cat.label}
              <span className={`text-xs ${activeCategory === cat.label ? 'text-white/70' : 'text-[#5C6E8A]'}`}>({categoryCounts[cat.label] ?? 0})</span>
            </button>
          ))}
        </div>

        <InlineAlert message={actionNote} />
        {notice && <p role="status" className="mb-4 text-sm font-semibold text-[#2D6A4F]">{notice}</p>}

        {loading ? (
          <LoadState loading loadingLabel="Loading services…" />
        ) : error ? (
          <LoadState error={error} loadingLabel="Loading services…" />
        ) : rows.length === 0 ? (
          <div className="py-20 text-center">
            <div className="text-5xl mb-4">🔧</div>
            <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">No services match your search</h2>
            <p className="text-[#5C6E8A]">Try another category or keyword.</p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {rows.map(row => {
              const svc = serviceCard(row)
              const mine = svc.ownerId === viewerId
              const photo = mediaSrc(svc.image, 'w=600&h=400&fit=crop&auto=format')
              return (
                <div
                  key={svc.id}
                  className="bg-white rounded-3xl border border-[#E8E6DF] overflow-hidden card-hover"
                >
                  {/* Service image */}
                  <div className="relative h-44 bg-[#F5F4EF] overflow-hidden">
                    {photo && (
                      <img
                        src={photo}
                        alt={svc.title}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <SaveButton
                      kind="service"
                      id={svc.id}
                      name={svc.title}
                      className="absolute top-3 right-3 w-8 h-8 bg-white/90 backdrop-blur-sm shadow-sm"
                    />
                    {svc.backgroundCheck && (
                      <div className="absolute top-3 left-3">
                        <Badge variant="green">🔍 BG Check</Badge>
                      </div>
                    )}
                  </div>

                  {/* Content */}
                  <div className="p-4">
                    {/* Provider */}
                    <div className="flex items-center gap-3 mb-3">
                      <Avatar src={svc.avatar} name={svc.providerName} size="sm" verified={svc.providerVerified} />
                      <div>
                        <p className="font-semibold text-sm text-[#1B2A4A]">{svc.providerName}</p>
                        <p className="text-xs text-[#5C6E8A]">{svc.location}</p>
                      </div>
                    </div>

                    <h2 className="font-display text-lg font-semibold text-[#1B2A4A] mb-1">
                      <button type="button" className="text-left hover:underline" onClick={() => setSelected(row)}>{svc.title}</button>
                    </h2>

                    <div className="flex items-center gap-2 mb-3">
                      {hasDisplayableRating(svc.rating, svc.reviews) && (
                        <>
                          <StarRating rating={svc.rating} count={svc.reviews ?? undefined} size="sm" />
                          <span className="text-[#5C6E8A]">·</span>
                        </>
                      )}
                      <span className="text-xs text-[#5C6E8A]">{svc.availability}</span>
                    </div>

                    {/* Tags */}
                    <div className="flex flex-wrap gap-1.5 mb-4">
                      {svc.tags.map(tag => (
                        <Badge key={tag} variant="gray" size="sm">{tag}</Badge>
                      ))}
                    </div>

                    {/* Price + CTA */}
                    <div className="flex items-center justify-between pt-3 border-t border-[#F5F4EF]">
                      <div>
                        <span className="text-xs text-[#5C6E8A]">Starting at</span>
                        <p className="font-bold text-[#1B2A4A]">${svc.startingPrice.toLocaleString()}</p>
                      </div>
                      {mine ? (
                        <Button variant="soft" size="sm" onClick={() => setEditing(row)}>Edit</Button>
                      ) : (
                      <div className="flex gap-2">
                        <button
                          disabled={messagingId === svc.id}
                          onClick={() => void messageProvider(svc)}
                          className="text-xs font-semibold text-[#5C6E8A] bg-[#F5F4EF] px-3 py-2 rounded-xl hover:bg-[#EEF0F5] transition-colors disabled:opacity-40"
                        >
                          {messagingId === svc.id ? 'Sending...' : 'Message'}
                        </button>
                        <Button variant="primary" size="sm" onClick={() => openBooking(svc)}>
                          Request quote
                        </Button>
                      </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <ShowMore state={list} label="Show more services" />

        {/* Become a provider CTA */}
        <div className="mt-10 bg-gradient-to-r from-[#FDE8E0] to-[#FFF5F2] border border-[#E8694A]/20 rounded-3xl p-8 text-center">
          <div className="text-4xl mb-3">🔧</div>
          <h2 className="font-display text-2xl font-semibold text-[#1B2A4A] mb-2">Offer your services on Neighborly</h2>
          <p className="text-[#5C6E8A] mb-5 max-w-md mx-auto">List a service neighbors can request. Set your own rate, location, and availability.</p>
          <Button variant="secondary" size="lg" onClick={() => { setProviderError(''); setProviderSent(false); setProviderOpen(true) }}>Become a provider →</Button>
        </div>
      </div>

      {selected && (() => {
        const svc = serviceCard(selected)
        const photo = mediaSrc(svc.image, 'w=1000&h=600&fit=crop&auto=format')
        return (
          <Modal open onClose={() => setSelected(null)} title={svc.title}>
            <div className="space-y-4">
              {photo && <img src={photo} alt={svc.title} className="h-52 w-full rounded-2xl object-cover" />}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-display text-2xl font-semibold text-[#1B2A4A]">
                    <span className="text-sm font-normal text-[#5C6E8A]">From </span>${svc.startingPrice.toLocaleString()}
                  </p>
                  <p className="text-sm text-[#5C6E8A]">{svc.location} · {svc.availability}</p>
                </div>
                <div className="relative flex items-center gap-2">
                  <SaveButton kind="service" id={svc.id} name={svc.title} className="h-10 w-10 bg-[#F5F4EF]" />
                  <ShareButton path={`/services?open=${svc.id}`} name={svc.title} />
                </div>
              </div>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#5C6E8A]">{svc.description}</p>
              {svc.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {svc.tags.map(tag => <Badge key={tag} variant="gray" size="sm">{tag}</Badge>)}
                </div>
              )}
              <p className="text-sm text-[#5C6E8A]">
                {svc.provider}, offered by{' '}
                <button type="button" onClick={() => onNavigate('profile', svc.ownerId)} className="font-semibold text-[#2D6A4F] hover:underline">
                  {svc.providerName}
                </button>
              </p>
              {svc.ownerId === viewerId ? (
                <Button variant="primary" fullWidth onClick={() => { setEditing(selected); setSelected(null) }}>Edit your service</Button>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <Button variant="outline" fullWidth onClick={() => void messageProvider(svc)}>Message</Button>
                  <Button variant="primary" fullWidth onClick={() => { setSelected(null); openBooking(svc) }}>Request quote</Button>
                </div>
              )}
              {svc.ownerId !== viewerId && (
                <ReportButton
                  label={`Report this service: ${svc.title}`}
                  onClick={() => {
                    setNotice('')
                    reporting.report({ targetType: 'SERVICE', targetId: selected.id }, 'Report this service')
                    setSelected(null)
                  }}
                />
              )}
            </div>
          </Modal>
        )
      })()}
      {editing && (
        <PostEditor
          post={{ kind: 'service', row: editing }}
          onClose={() => setEditing(null)}
          onDone={message => { setEditing(null); setNotice(message); setReloadKey(key => key + 1) }}
        />
      )}

      {/* Booking modal */}
      {showBooking && bookingService && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end md:items-center justify-center p-4">
          <DialogPanel label="Request a quote" onClose={() => setShowBooking(false)} className="bg-white rounded-3xl w-full max-w-md p-6 animate-fade-in-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl font-semibold text-[#1B2A4A]">Request a quote</h2>
              <button onClick={() => setShowBooking(false)} aria-label="Close" className="w-8 h-8 rounded-full bg-[#F5F4EF] flex items-center justify-center">
                <Icon name="x" size={14} />
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 bg-[#F5F4EF] rounded-xl mb-5">
              <Avatar src={bookingService.avatar} name={bookingService.providerName} size="sm" verified={bookingService.providerVerified} />
              <div>
                <p className="font-semibold text-sm text-[#1B2A4A]">{bookingService.providerName}</p>
                <p className="text-xs text-[#5C6E8A]">{bookingService.title} · from ${bookingService.startingPrice.toLocaleString()}</p>
              </div>
            </div>

            {bookingSent ? (
              <div className="text-center py-8">
                <div className="text-4xl mb-3">✅</div>
                <p className="font-semibold text-[#1B2A4A]">Request sent!</p>
                <p className="text-sm text-[#5C6E8A]">{bookingService.providerName} can see it now. The answer will show up in your quote requests.</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="quote-date" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">Preferred date</label>
                    <input
                      id="quote-date"
                      type="date"
                      value={bookingDate}
                      onChange={e => setBookingDate(e.target.value)}
                      className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                    />
                  </div>
                  <div>
                    <label htmlFor="quote-time" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">Time</label>
                    <select id="quote-time" value={bookingTime} onChange={e => setBookingTime(e.target.value)} className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]">
                      <option value="">Select time</option>
                      {['8:00 AM', '10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM'].map(t => <option key={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="quote-needs" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">Tell them about your needs</label>
                  <textarea
                    id="quote-needs"
                    value={bookingNotes}
                    onChange={e => setBookingNotes(e.target.value)}
                    rows={3}
                    placeholder="e.g. 2BR apartment, deep clean needed before move-in..."
                    className="w-full p-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] resize-none focus:outline-none focus:border-[#2D6A4F] transition-all"
                  />
                </div>
                <div>
                  <label htmlFor="quote-address" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">Your address</label>
                  <input
                    id="quote-address"
                    type="text"
                    value={bookingAddress}
                    onChange={e => setBookingAddress(e.target.value)}
                    placeholder="Street address (only shared once they accept)"
                    className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                  />
                </div>
                <p className="text-xs text-[#5C6E8A] flex items-center gap-1.5">
                  <Icon name="shield" size={11} className="text-[#2D6A4F]" />
                  Your address is only shared after the provider accepts your request.
                </p>
                <InlineAlert message={bookingError} />
                <Button variant="primary" size="lg" fullWidth disabled={sending} onClick={() => void sendRequest()}>
                  {sending ? 'Sending...' : 'Send request →'}
                </Button>
              </div>
            )}
          </DialogPanel>
        </div>
      )}

      {providerOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end md:items-center justify-center p-4">
          <DialogPanel label="Become a provider" onClose={closeProvider} className="bg-white rounded-3xl w-full max-w-md p-6 animate-fade-in-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl font-semibold text-[#1B2A4A]">Become a provider</h2>
              <button onClick={closeProvider} aria-label="Close" className="w-8 h-8 rounded-full bg-[#F5F4EF] flex items-center justify-center">
                <Icon name="x" size={14} />
              </button>
            </div>
            {providerSent ? (
              <div className="text-center py-8">
                <div className="text-4xl mb-3">🎉</div>
                <p className="font-semibold text-[#1B2A4A]">Service published</p>
                <p className="text-sm text-[#5C6E8A]">Neighbors can request a quote.</p>
                {providerNote && <div className="mt-3 text-left"><InlineAlert message={providerNote} /></div>}
              </div>
            ) : (
              <div className="space-y-3">
                <input value={providerTitle} onChange={(event) => setProviderTitle(event.target.value)} aria-label="Service title" placeholder="Service title" className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm" />
                <input value={providerBusiness} onChange={(event) => setProviderBusiness(event.target.value)} aria-label="Business name" placeholder="Business name" className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm" />
                <select aria-label="Service category" value={providerCategory} onChange={(event) => setProviderCategory(event.target.value)} className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm">
                  {serviceCategories.map((cat) => <option key={cat.label}>{cat.label}</option>)}
                </select>
                <textarea value={providerDescription} onChange={(event) => setProviderDescription(event.target.value)} rows={3} aria-label="Description" placeholder="What do you offer?" className="w-full p-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm resize-none" />
                <input value={providerPrice} onChange={(event) => setProviderPrice(event.target.value)} aria-label="Starting price in dollars" placeholder="Starting price in dollars" className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm" />
                <input value={providerLocation} onChange={(event) => setProviderLocation(event.target.value)} aria-label="Location" placeholder="Location" className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm" />
                <input value={providerAvailability} onChange={(event) => setProviderAvailability(event.target.value)} aria-label="Availability" placeholder="Availability" className="w-full h-11 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm" />
                <PhotoPicker label="A photo of your work (optional)" max={1} files={providerPhotos} onChange={setProviderPhotos} />
                <InlineAlert message={providerError} />
                <Button variant="primary" size="lg" fullWidth disabled={providerSending} onClick={() => void publishService()}>
                  {providerSending ? 'Publishing...' : 'Publish service'}
                </Button>
              </div>
            )}
          </DialogPanel>
        </div>
      )}
    </div>
  )
}
