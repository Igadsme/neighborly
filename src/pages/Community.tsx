import { useEffect, useRef, useState } from 'react'
import { DialogPanel } from '../components/a11y'
import { Avatar, Badge, Button, Icon, SectionHeader, InlineAlert, LoadState } from '../components/ui'
import { api, readStatus } from '../api/client'
import type { ApiCommunityComment, ApiCommunityEvent, ApiCommunityPost, ApiGiveaway, ApiLostFound } from '../api/types'
import PostEditor, { type EditablePost } from '../components/PostEditor'
import ReportDialog, { ReportButton, type ReportTarget } from '../components/ReportDialog'
import ShareButton from '../components/ShareButton'
import EventComposer from './community/EventComposer'
import NeighborhoodSelect, { useNeighborhoodChoice } from '../components/NeighborhoodSelect'
import { HOME_CITY } from '../lib/neighborhoods'
import { mediaSrc, personName } from '../lib/view'
import {
  communityEventCard,
  communityPostCard,
  giveawayCard,
  lostFoundCard,
} from '../lib/verticals'

const typeConfig: Record<string, { label: string; badge: 'gray' | 'blue' | 'amber' | 'green' | 'coral' | 'navy'; emoji: string }> = {
  discussion: { label: 'Discussion', badge: 'gray', emoji: '💬' },
  announcement: { label: 'Announcement', badge: 'blue', emoji: '📢' },
  lost_found: { label: 'Lost & Found', badge: 'amber', emoji: '🔍' },
  recommendation: { label: 'Recommendation', badge: 'green', emoji: '⭐' },
  event: { label: 'Event', badge: 'coral', emoji: '🎭' },
  giveaway: { label: 'Giveaway', badge: 'green', emoji: '🎁' },
}

/** Puts a linked row first, whether or not the list already had it. */
function linkedFirst<T extends { id: string }>(rows: T[], linked: T | null | undefined): T[] {
  return linked ? [linked, ...rows.filter(row => row.id !== linked.id)] : rows
}

const reactionEmojis = ['👍', '❤️', '😮'] as const

type Tab = 'feed' | 'events' | 'lost_found' | 'giveaways'

/** Each tab loads this many at a time, with Show more for the rest. */
const COMMUNITY_PAGE = 24
const NO_MORE: Record<Tab, boolean> = { feed: false, events: false, lost_found: false, giveaways: false }

/** Names each emoji button, which would otherwise announce only the picture. */
const reactionNames: Record<(typeof reactionEmojis)[number], string> = { '👍': 'Like', '❤️': 'Love', '😮': 'Wow' }

interface CommunityProps {
  /** `tab=` picks a tab, and `open=<id>` puts one post or event first. */
  query?: string | null
  viewerId?: string | null
  onNavigate?: (page: 'messages' | 'profile', id?: string) => void
}

export default function Community({ query, viewerId = null, onNavigate }: CommunityProps) {
  const link = new URLSearchParams(query ?? '')
  const openId = link.get('open')
  const linkedTab = (['events', 'lost_found', 'giveaways'] as const).find(tab => tab === link.get('tab')) ?? 'feed'
  // Post Listing sends "new=event" or "new=lost_found" so the form opens at once.
  const startWith = link.get('new')
  const [activeTab, setActiveTab] = useState<Tab>(linkedTab)
  const [editing, setEditing] = useState<EditablePost | null>(null)
  const [notice, setNotice] = useState('')
  const [reporting, setReporting] = useState<ReportTarget | null>(null)
  const [filterType, setFilterType] = useState<string | null>(null)
  const [postOpen, setPostOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newPost, setNewPost] = useState('')
  const [newPostType, setNewPostType] = useState('discussion')
  const [reactions, setReactions] = useState<Record<string, string>>({})
  const [attending, setAttending] = useState<string[]>([])
  const [postSent, setPostSent] = useState(false)
  const [posting, setPosting] = useState(false)
  const [postError, setPostError] = useState('')
  const [actionError, setActionError] = useState('')
  const [initial, setInitial] = useState('N')
  const [posts, setPosts] = useState<ApiCommunityPost[]>([])
  const [events, setEvents] = useState<ApiCommunityEvent[]>([])
  const [lostFound, setLostFound] = useState<ApiLostFound[]>([])
  const [giveaways, setGiveaways] = useState<ApiGiveaway[]>([])
  // Who is taking each of the viewer's giveaways, and the conversation for each
  // giveaway the viewer gives or takes. Only the people involved see this.
  const [handoffs, setHandoffs] = useState<Record<string, { conversationId: string | null; takerName?: string; takerId?: string }>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [neighbors, setNeighbors] = useState<number | null>(null)
  const [replyFor, setReplyFor] = useState<string | null>(null)
  const [comments, setComments] = useState<Record<string, ApiCommunityComment[]>>({})
  const [replyDraft, setReplyDraft] = useState('')
  const [replySending, setReplySending] = useState(false)
  const [composer, setComposer] = useState<null | 'lost' | 'giveaway'>(
    startWith === 'lost_found' ? 'lost' : startWith === 'giveaway' ? 'giveaway' : null,
  )
  const [composerType, setComposerType] = useState<'lost' | 'found'>('lost')
  const [composerItem, setComposerItem] = useState('')
  const [neighborhood, setNeighborhood] = useNeighborhoodChoice()
  const [composerError, setComposerError] = useState('')
  const [composerSending, setComposerSending] = useState(false)
  const [composerSent, setComposerSent] = useState(false)
  const [eventOpen, setEventOpen] = useState(startWith === 'event')
  const [contactingId, setContactingId] = useState<string | null>(null)
  const [more, setMore] = useState<Record<Tab, boolean>>(NO_MORE)
  const [loadingMore, setLoadingMore] = useState<Tab | null>(null)
  // Rows fetched from each list, not counting a linked post put first.
  const fetched = useRef<Record<Tab, number>>({ feed: 0, events: 0, lost_found: 0, giveaways: 0 })

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    Promise.all([
      api.community.posts({ limit: COMMUNITY_PAGE }),
      api.community.events({ limit: COMMUNITY_PAGE }),
      api.community.lostFound({ limit: COMMUNITY_PAGE }),
      api.community.giveaways({ limit: COMMUNITY_PAGE }),
      api.auth.me().catch(() => null),
      api.community.summary().catch(() => null),
      api.community.attending().catch(() => []),
      // Kept inside a promise so a failure here never takes the page with it.
      Promise.resolve().then(() => api.community.myReactions()).catch(() => []),
      openId && linkedTab === 'feed' ? api.community.post(openId).catch(() => null) : null,
      openId && linkedTab === 'events' ? api.community.event(openId).catch(() => null) : null,
    ])
      .then(([postRows, eventRows, lostRows, giveawayRows, me, summary, going, mine, linkedPost, linkedEvent]) => {
        if (!active) return
        if (Array.isArray(going)) setAttending(going)
        if (summary && typeof summary.neighbors === 'number') setNeighbors(summary.neighbors)
        if (Array.isArray(mine)) setReactions(Object.fromEntries(mine.map(row => [row.postId, row.emoji])))
        setPosts(linkedFirst(postRows, linkedPost))
        setEvents(linkedFirst(eventRows, linkedEvent))
        setLostFound(lostRows)
        setGiveaways(giveawayRows)
        fetched.current = {
          feed: postRows.length,
          events: eventRows.length,
          lost_found: lostRows.length,
          giveaways: giveawayRows.length,
        }
        setMore({
          feed: postRows.length >= COMMUNITY_PAGE,
          events: eventRows.length >= COMMUNITY_PAGE,
          lost_found: lostRows.length >= COMMUNITY_PAGE,
          giveaways: giveawayRows.length >= COMMUNITY_PAGE,
        })
        if (openId && ((linkedTab === 'feed' && !linkedPost) || (linkedTab === 'events' && !linkedEvent))) {
          setActionError('That post is no longer here.')
        }
        const letter = me?.profile?.firstName?.trim()?.[0]
        if (letter) setInitial(letter.toUpperCase())
      })
      .catch((cause: unknown) => {
        if (active) setError(readStatus(cause, 'Community could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadKey, openId, linkedTab])

  const loadMore = async (tab: Tab) => {
    if (loadingMore) return
    setLoadingMore(tab)
    const page = { limit: COMMUNITY_PAGE, offset: fetched.current[tab] }
    const append = <T extends { id: string }>(current: T[], next: T[]) => [
      ...current,
      ...next.filter(row => !current.some(existing => existing.id === row.id)),
    ]
    try {
      let count = 0
      if (tab === 'feed') {
        const next = await api.community.posts(page)
        count = next.length
        setPosts(current => append(current, next))
      } else if (tab === 'events') {
        const next = await api.community.events(page)
        count = next.length
        setEvents(current => append(current, next))
      } else if (tab === 'lost_found') {
        const next = await api.community.lostFound(page)
        count = next.length
        setLostFound(current => append(current, next))
      } else {
        const next = await api.community.giveaways(page)
        count = next.length
        setGiveaways(current => append(current, next))
      }
      fetched.current = { ...fetched.current, [tab]: fetched.current[tab] + count }
      setMore(current => ({ ...current, [tab]: count >= COMMUNITY_PAGE }))
    } catch (cause: unknown) {
      setActionError(readStatus(cause, 'More posts could not be loaded.'))
    } finally {
      setLoadingMore(null)
    }
  }

  const moreButton = (tab: Tab) =>
    more[tab] && !loading && !error ? (
      <div className="mt-6 flex justify-center">
        <button
          type="button"
          onClick={() => void loadMore(tab)}
          disabled={loadingMore !== null}
          className="min-h-11 rounded-xl border border-[#E8E6DF] bg-white px-5 text-sm font-semibold text-[#1B2A4A] hover:border-[#2D6A4F] disabled:opacity-60"
        >
          {loadingMore === tab ? 'Loading…' : 'Show more'}
        </button>
      </div>
    ) : null

  useEffect(() => {
    if (!viewerId) {
      setHandoffs({})
      return
    }
    let active = true
    Promise.all([
      Promise.resolve().then(() => api.community.myGiveaways()).catch(() => []),
      Promise.resolve().then(() => api.community.myClaims()).catch(() => []),
    ]).then(([given, taken]) => {
      if (!active) return
      const next: Record<string, { conversationId: string | null; takerName?: string; takerId?: string }> = {}
      for (const row of Array.isArray(taken) ? taken : []) next[row.id] = { conversationId: row.conversationId }
      for (const row of Array.isArray(given) ? given : []) {
        if (row.claimedBy) {
          next[row.id] = { conversationId: row.conversationId, takerName: personName(row.claimedBy), takerId: row.claimedBy.id }
        }
      }
      setHandoffs(next)
    })
    return () => {
      active = false
    }
  }, [reloadKey, viewerId])

  const filteredPosts = posts.filter(p => {
    if (filterType && p.type !== filterType) return false
    return true
  })

  const toggleReaction = async (postId: string, emoji: '👍' | '❤️' | '😮') => {
    setActionError('')
    const previous = reactions[postId]
    setReactions(prev => ({ ...prev, [postId]: prev[postId] === emoji ? '' : emoji }))
    try {
      const updated = await api.community.react(postId, emoji)
      setPosts(prev => prev.map(post => post.id === postId ? updated : post))
    } catch (cause: unknown) {
      setReactions(prev => ({ ...prev, [postId]: previous ?? '' }))
      setActionError(readStatus(cause, 'Unable to react to this post.'))
    }
  }

  const toggleAttending = async (eventId: string) => {
    setActionError('')
    try {
      const result = await api.community.rsvp(eventId)
      setEvents(prev => prev.map(event => event.id === eventId ? { ...event, attending: result.attendingCount } : event))
      setAttending(prev => result.attending ? (prev.includes(eventId) ? prev : [...prev, eventId]) : prev.filter(id => id !== eventId))
    } catch (cause: unknown) {
      setActionError(readStatus(cause, 'Unable to update your RSVP.'))
    }
  }

  const claimGiveaway = async (id: string) => {
    setActionError('')
    try {
      const result = await api.community.claim(id)
      setGiveaways(prev => prev.map(item => item.id === id ? { ...result.giveaway, claimed: result.claimed } : item))
      if (result.claimed) setHandoffs(prev => ({ ...prev, [id]: { conversationId: result.conversationId ?? null } }))
    } catch (cause: unknown) {
      setActionError(readStatus(cause, 'Unable to claim this giveaway.'))
    }
  }

  const openReplies = async (postId: string) => {
    setActionError('')
    setReplyFor(replyFor === postId ? null : postId)
    setReplyDraft('')
    if (comments[postId]) return
    try {
      const rows = await api.community.comments(postId)
      setComments((prev) => ({ ...prev, [postId]: rows }))
    } catch (cause: unknown) {
      setActionError(readStatus(cause, 'Replies could not be loaded.'))
    }
  }

  const submitReply = async (postId: string) => {
    if (replyDraft.trim().length < 1) {
      setActionError('Write a reply before sending it.')
      return
    }
    setReplySending(true)
    setActionError('')
    try {
      const created = await api.community.comment(postId, replyDraft.trim())
      setComments((prev) => ({ ...prev, [postId]: [...(prev[postId] ?? []), created] }))
      setPosts((prev) => prev.map((post) => post.id === postId ? { ...post, replies: post.replies + 1 } : post))
      setReplyDraft('')
    } catch (cause: unknown) {
      setActionError(readStatus(cause, 'Unable to post this reply.'))
    } finally {
      setReplySending(false)
    }
  }

  const openComposer = (kind: 'lost' | 'giveaway') => {
    setComposer(kind)
    setComposerType('lost')
    setComposerItem('')
    setComposerError('')
    setComposerSent(false)
  }

  const submitComposer = async () => {
    if (composerItem.trim().length < 3) {
      setComposerError('Describe the item in at least 3 characters.')
      return
    }
    if (!neighborhood) {
      setComposerError('Choose a neighborhood.')
      return
    }
    setComposerSending(true)
    setComposerError('')
    try {
      if (composer === 'lost') {
        await api.community.createLostFound({
          type: composerType,
          item: composerItem.trim(),
          neighborhood,
          city: HOME_CITY,
        })
      } else {
        await api.community.createGiveaway({
          item: composerItem.trim(),
          neighborhood,
          city: HOME_CITY,
        })
      }
      setComposerSent(true)
      window.setTimeout(() => {
        setComposer(null)
        setComposerSent(false)
        setComposerSending(false)
        setReloadKey((key) => key + 1)
      }, 1200)
    } catch (cause: unknown) {
      setComposerError(readStatus(cause, 'Unable to publish this.'))
      setComposerSending(false)
    }
  }

  const contactAuthor = async (id: string, authorId: string, item: string) => {
    setContactingId(id)
    setActionError('')
    try {
      const result = await api.conversations.create({
        participantId: authorId,
        body: `Hi, I'm reaching out about "${item}".`,
      })
      if (onNavigate) onNavigate('messages', result.conversation.id)
      else setActionError('Message sent. Open Messages to continue.')
    } catch (cause: unknown) {
      setActionError(readStatus(cause, 'Unable to start this conversation.'))
    } finally {
      setContactingId(null)
    }
  }

  const submitPost = async () => {
    if (!newTitle.trim() || newTitle.trim().length < 3) {
      setPostError('Add a title of at least 3 characters.')
      return
    }
    if (newPost.trim().length < 10) {
      setPostError('Add a post of at least 10 characters.')
      return
    }
    if (!neighborhood) {
      setPostError('Choose a neighborhood.')
      return
    }
    setPosting(true)
    setPostError('')
    try {
      await api.community.createPost({
        type: newPostType,
        title: newTitle.trim(),
        body: newPost.trim(),
        neighborhood,
        city: HOME_CITY,
      })
      setPostSent(true)
      window.setTimeout(() => {
        setPostOpen(false)
        setPostSent(false)
        setPosting(false)
        setNewPost('')
        setNewTitle('')
        setReloadKey(key => key + 1)
      }, 1500)
    } catch (cause: unknown) {
      setPostError(readStatus(cause, 'Unable to publish this post.'))
      setPosting(false)
    }
  }

  const editButton = (post: EditablePost, title: string) => (
    <button
      type="button"
      aria-label={`Edit: ${title}`}
      onClick={() => { setNotice(''); setEditing(post) }}
      className="min-h-8 px-2 text-xs font-semibold text-[#2D6A4F] hover:underline"
    >
      Edit
    </button>
  )

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      {reporting && (
        <ReportDialog
          target={reporting}
          title={reporting.targetType === 'COMMUNITY_EVENT' ? 'Report this event' : reporting.targetType === 'LOST_FOUND' ? 'Report this lost and found post' : reporting.targetType === 'GIVEAWAY' ? 'Report this giveaway' : 'Report this post'}
          onClose={() => setReporting(null)}
          onSent={() => { setReporting(null); setNotice('Report submitted.') }}
        />
      )}
      {editing && (
        <PostEditor
          post={editing}
          onClose={() => setEditing(null)}
          onDone={message => { setEditing(null); setNotice(message); setReloadKey(key => key + 1) }}
        />
      )}
      <div className="max-w-4xl mx-auto px-4 md:px-6 py-8">

        {/* Header */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[#1B2A4A]">Community</h1>
            <div className="flex items-center gap-1.5 mt-1 text-sm text-[#5C6E8A]">
              <Icon name="mapPin" size={12} className="text-[#B94C2A]" />
              Posts from across {HOME_CITY}
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => { setPostError(''); setPostOpen(true) }}>
            <Icon name="plus" size={13} />
            Post
          </Button>
        </div>

        {/* Stats bar */}
        <div className="grid grid-cols-3 gap-3 mb-6">
          <div className="bg-white rounded-2xl border border-[#E8E6DF] p-3 text-center">
            <p className="font-bold font-display text-[#1B2A4A] text-xl">{loading ? '…' : neighbors == null ? '—' : neighbors.toLocaleString()}</p>
            <p className="text-xs text-[#5C6E8A]">Neighbors</p>
          </div>
          <div className="bg-white rounded-2xl border border-[#E8E6DF] p-3 text-center">
            <p className="font-bold font-display text-[#2D6A4F] text-xl">{loading ? '…' : posts.length}</p>
            <p className="text-xs text-[#5C6E8A]">Recent posts</p>
          </div>
          <div className="bg-white rounded-2xl border border-[#E8E6DF] p-3 text-center">
            <p className="font-bold font-display text-[#B94C2A] text-xl">{loading ? '…' : events.length}</p>
            <p className="text-xs text-[#5C6E8A]">Events</p>
          </div>
        </div>

        {/* Navigation tabs */}
        <div
          className="flex gap-2 mb-6 scroll-x-focusable scrollbar-hide pb-1"
          tabIndex={0}
          role="group"
          aria-label="Community filters"
        >
          {[
            { id: 'feed', label: '📰 Feed' },
            { id: 'events', label: '🎭 Events' },
            { id: 'lost_found', label: '🔍 Lost & Found' },
            { id: 'giveaways', label: '🎁 Giveaways' },
          ].map(tab => (
            <button
              key={tab.id}
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as Tab)}
              className={`flex-shrink-0 px-4 py-2 rounded-full text-sm font-medium border transition-all ${activeTab === tab.id ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF] hover:border-[#2D6A4F]/30'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <LoadState loading loadingLabel="Loading community…" />
        ) : error ? (
          <LoadState error={error} loadingLabel="Loading community…" />
        ) : (
          <>
            <InlineAlert message={actionError} />
            {notice && <p role="status" className="mb-4 text-sm font-semibold text-[#2D6A4F]">{notice}</p>}

            {/* Feed tab */}
            {activeTab === 'feed' && (
              <div>
                {/* Post type filters */}
                <div className="flex flex-wrap gap-2 mb-5">
                  <button
                    onClick={() => setFilterType(null)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${!filterType ? 'bg-[#1B2A4A] text-white border-[#1B2A4A]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF]'}`}
                  >
                    All posts
                  </button>
                  {Object.entries(typeConfig).map(([type, { label, emoji }]) => (
                    <button
                      key={type}
                      onClick={() => setFilterType(filterType === type ? null : type)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${filterType === type ? 'bg-[#1B2A4A] text-white border-[#1B2A4A]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF]'}`}
                    >
                      {emoji} {label}
                    </button>
                  ))}
                </div>

                {/* Post prompt */}
                <button
                  type="button"
                  onClick={() => { setPostError(''); setPostOpen(true) }}
                  className="flex w-full text-left items-center gap-3 bg-white border border-[#E8E6DF] rounded-2xl p-4 mb-5 cursor-pointer hover:border-[#2D6A4F]/40 transition-colors"
                >
                  <span className="w-9 h-9 rounded-full bg-[#D8F3DC] flex items-center justify-center text-sm font-bold text-[#2D6A4F] flex-shrink-0">{initial}</span>
                  <span className="text-sm text-[#5C6E8A]">Share something with your neighborhood...</span>
                  <span className="ml-auto flex gap-2" aria-hidden="true">
                    {['📢', '🎭', '🔍', '🎁'].map(emoji => (
                      <span key={emoji} className="text-base">{emoji}</span>
                    ))}
                  </span>
                </button>

                {filteredPosts.length === 0 ? (
                  <div className="py-16 text-center">
                    <div className="text-4xl mb-3">💬</div>
                    <p className="font-semibold text-[#1B2A4A]">No posts yet</p>
                    <p className="text-sm text-[#5C6E8A] mt-1">Be the first to share something with the neighborhood.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredPosts.map(row => {
                      const post = communityPostCard(row)
                      const config = typeConfig[post.type] || typeConfig.discussion
                      return (
                        <div key={post.id} className={`bg-white rounded-2xl border p-5 ${post.id === openId ? 'border-[#2D6A4F]' : 'border-[#E8E6DF]'}`}>
                          {/* Author */}
                          <div className="flex items-start gap-3 mb-3">
                            <Avatar src={post.author.avatar} name={post.author.name} size="sm" verified={post.author.verified} />
                            <div className="flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <button type="button" onClick={() => onNavigate?.('profile', row.author.id)} className="font-semibold text-sm text-[#1B2A4A] hover:underline">{post.author.name}</button>
                                <span className="text-[#5C6E8A] text-xs">·</span>
                                <span className="text-xs text-[#5C6E8A]">{post.author.neighborhood}</span>
                                <span className="text-[#5C6E8A] text-xs">·</span>
                                <span className="text-xs text-[#5C6E8A]">{post.postedAt}</span>
                              </div>
                              <div className="mt-0.5">
                                <Badge variant={config.badge} size="sm">{config.emoji} {config.label}</Badge>
                              </div>
                            </div>
                          </div>

                          {/* Content */}
                          <h2 className="font-semibold text-[#1B2A4A] mb-2">{post.title}</h2>
                          <p className="text-sm text-[#5C6E8A] leading-relaxed mb-4">{post.body}</p>

                          {/* Actions */}
                          <div className="flex items-center gap-3 pt-3 border-t border-[#F5F4EF]">
                            <div className="flex items-center gap-1">
                              {reactionEmojis.map(emoji => (
                                <button
                                  key={emoji}
                                  aria-label={`${reactionNames[emoji]}: ${post.title}`}
                                  aria-pressed={reactions[post.id] === emoji}
                                  onClick={() => void toggleReaction(post.id, emoji)}
                                  className={`text-sm px-2 py-1 rounded-lg transition-colors ${reactions[post.id] === emoji ? 'bg-[#F0FBF3]' : 'hover:bg-[#F5F4EF]'}`}
                                >
                                  {emoji}
                                </button>
                              ))}
                              <span className="text-xs text-[#5C6E8A] ml-1">{post.reactions.like + post.reactions.love + post.reactions.wow}</span>
                            </div>

                            <button onClick={() => void openReplies(post.id)} className="flex items-center gap-1.5 text-xs text-[#5C6E8A] hover:text-[#1B2A4A] transition-colors ml-2">
                              <Icon name="message" size={13} />
                              {post.replies} replies
                            </button>
                            <span className="ml-auto flex items-center gap-1">
                              {row.author.id === viewerId ? editButton({ kind: 'post', row }, post.title) : (
                                <button
                                  type="button"
                                  aria-label={`Report: ${post.title}`}
                                  onClick={() => { setNotice(''); setReporting({ targetType: 'COMMUNITY_POST', targetId: post.id }) }}
                                  className="min-h-8 px-2 text-xs text-[#5C6E8A] hover:text-[#1B2A4A]"
                                >
                                  Report
                                </button>
                              )}
                              <ShareButton compact path={`/community?open=${post.id}`} name={post.title} />
                            </span>

                          </div>
                          {replyFor === post.id && (
                            <div className="mt-3 pt-3 border-t border-[#F5F4EF] space-y-2">
                              {(comments[post.id] ?? []).length === 0 && <p className="text-xs text-[#5C6E8A]">No replies yet.</p>}
                              {(comments[post.id] ?? []).map((comment) => (
                                <p key={comment.id} className="text-sm text-[#5C6E8A]">
                                  <span className="font-semibold text-[#1B2A4A]">{personName(comment.author)}</span> {comment.body}
                                </p>
                              ))}
                              <div className="flex gap-2">
                                <input
                                  aria-label="Your reply"
                                  value={replyDraft}
                                  onChange={(event) => setReplyDraft(event.target.value)}
                                  placeholder="Write a reply..."
                                  className="flex-1 h-10 px-3 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                                />
                                <Button variant="primary" size="sm" disabled={replySending || !replyDraft.trim()} onClick={() => void submitReply(post.id)}>
                                  {replySending ? 'Sending...' : 'Reply'}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Events tab */}
            {activeTab === 'events' && (
              <div>
                <div className="flex items-center justify-between mb-5">
                  <SectionHeader title="Community events" subtitle="What's happening in your neighborhoods" />
                  <Button variant="secondary" size="sm" onClick={() => setEventOpen(true)}>+ Create event</Button>
                </div>
                {eventOpen && (
                  <EventComposer
                    onClose={() => setEventOpen(false)}
                    onCreated={() => {
                      setEventOpen(false)
                      setReloadKey(key => key + 1)
                    }}
                  />
                )}
                {events.length === 0 ? (
                  <div className="py-16 text-center">
                    <div className="text-4xl mb-3">🎭</div>
                    <p className="font-semibold text-[#1B2A4A]">No events yet</p>
                    <p className="text-sm text-[#5C6E8A] mt-1">Neighborhood events will show up here.</p>
                  </div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-5">
                    {events.map(row => {
                      const event = communityEventCard(row)
                      const photo = mediaSrc(event.image, 'w=500&h=300&fit=crop&auto=format')
                      const going = attending.includes(event.id)
                      return (
                        <div key={event.id} className={`bg-white rounded-2xl border overflow-hidden ${event.id === openId ? 'border-[#2D6A4F]' : 'border-[#E8E6DF]'}`}>
                          <div className="relative h-40 bg-[#F5F4EF] overflow-hidden">
                            {photo && <img src={photo} alt={event.title} className="w-full h-full object-cover" />}
                            <div className="absolute inset-0 bg-gradient-to-t from-[#1B2A4A]/60 to-transparent" />
                            <div className="absolute bottom-3 left-3 text-white">
                              <p className="font-semibold text-sm">{event.title}</p>
                              <p className="text-xs text-white/70">{event.neighborhood}</p>
                            </div>
                          </div>
                          <div className="p-4">
                            <div className="flex items-center justify-between mb-3">
                              <div>
                                <p className="text-sm font-semibold text-[#B94C2A]">{event.date}</p>
                                <p className="text-xs text-[#5C6E8A]">{event.time}</p>
                              </div>
                              <div className="text-right">
                                <p className="text-sm font-semibold text-[#1B2A4A]">{event.attending}</p>
                                <p className="text-xs text-[#5C6E8A]">attending</p>
                              </div>
                            </div>
                            {event.description && <p className="mb-3 text-sm text-[#5C6E8A]">{event.description}</p>}
                            <button
                              onClick={() => void toggleAttending(event.id)}
                              className={`w-full py-2 rounded-xl text-sm font-semibold transition-all ${
                                going
                                  ? 'bg-[#D8F3DC] text-[#2D6A4F]'
                                  : 'bg-[#2D6A4F] text-white hover:bg-[#1B4332]'
                              }`}
                            >
                              {going ? '✓ Going!' : 'RSVP'}
                            </button>
                            <div className="mt-2 flex items-center justify-end gap-1">
                              {row.organizer.id === viewerId ? editButton({ kind: 'event', row }, event.title) : (
                                <ReportButton compact label={`Report: ${event.title}`} onClick={() => { setNotice(''); setReporting({ targetType: 'COMMUNITY_EVENT', targetId: event.id }) }} />
                              )}
                              <ShareButton compact path={`/community?tab=events&open=${event.id}`} name={event.title} />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Lost & Found tab */}
            {activeTab === 'lost_found' && (
              <div>
                <div className="flex items-center justify-between mb-5">
                  <SectionHeader title="Lost & Found" subtitle="Help reunite people with their lost items" />
                  <Button variant="secondary" size="sm" onClick={() => openComposer('lost')}>+ Post lost/found</Button>
                </div>

                {lostFound.length === 0 ? (
                  <div className="py-16 text-center">
                    <div className="text-4xl mb-3">🔍</div>
                    <p className="font-semibold text-[#1B2A4A]">Nothing lost or found</p>
                    <p className="text-sm text-[#5C6E8A] mt-1">Reports from neighbors will show up here.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {lostFound.map((row) => {
                      const item = lostFoundCard(row)
                      const photo = mediaSrc(item.image, 'w=160&h=160&fit=crop&auto=format')
                      return (
                        <div key={item.id} className="bg-white rounded-2xl border border-[#E8E6DF] p-5 flex gap-4">
                          <div className="w-20 h-20 rounded-xl overflow-hidden flex-shrink-0 bg-[#F5F4EF]">
                            {photo && <img src={photo} alt={item.item} className="w-full h-full object-cover" />}
                          </div>
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <Badge variant={item.type === 'lost' ? 'coral' : 'green'} size="sm">
                                {item.type === 'lost' ? '❌ Lost' : '✅ Found'}
                              </Badge>
                              <span className="text-xs text-[#5C6E8A]">{item.posted}</span>
                            </div>
                            <p className="font-semibold text-sm text-[#1B2A4A] mb-1">{item.item}</p>
                            <p className="text-xs text-[#5C6E8A] mb-3">
                              <Icon name="mapPin" size={10} className="inline text-[#B94C2A]" /> {item.neighborhood} · Posted by {item.contact}
                            </p>
                            {item.authorId === viewerId ? editButton({ kind: 'lostFound', row }, item.item) : (
                            <div className="flex items-center gap-1">
                              <Button variant="outline" size="xs" disabled={contactingId === item.id} onClick={() => void contactAuthor(item.id, item.authorId, item.item)}>
                                {contactingId === item.id ? 'Contacting...' : `Contact ${item.contact}`}
                              </Button>
                              <ReportButton compact label={`Report: ${item.item}`} onClick={() => { setNotice(''); setReporting({ targetType: 'LOST_FOUND', targetId: item.id }) }} />
                            </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab !== 'giveaways' && moreButton(activeTab)}

            {/* Giveaways tab */}
            {activeTab === 'giveaways' && (
              <div>
                <div className="flex items-center justify-between mb-5">
                  <SectionHeader title="Neighborhood giveaways" subtitle="Free items — first come first served" />
                  <Button variant="primary" size="sm" onClick={() => openComposer('giveaway')}>+ Give something</Button>
                </div>

                {giveaways.length === 0 ? (
                  <div className="py-16 text-center">
                    <div className="text-4xl mb-3">🎁</div>
                    <p className="font-semibold text-[#1B2A4A]">No giveaways right now</p>
                    <p className="text-sm text-[#5C6E8A] mt-1">Free items from neighbors will show up here.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {giveaways.map((row) => {
                      const giveaway = giveawayCard(row)
                      const mine = row.author.id === viewerId
                      const handoff = handoffs[row.id]
                      return (
                      <div key={giveaway.id} className={`rounded-2xl border p-5 ${giveaway.claimed ? 'border-[#E8E6DF] bg-[#FAFAF7]' : 'border-[#D8F3DC] bg-white'}`}>
                        <div className="flex items-start gap-3">
                          <Avatar src={giveaway.poster.avatar} name={giveaway.poster.name} size="sm" verified={giveaway.poster.verified} />
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-0.5">
                              <p className="font-semibold text-sm text-[#1B2A4A]">{giveaway.poster.name}</p>
                              <span className="text-xs text-[#5C6E8A]">·</span>
                              <span className="text-xs text-[#5C6E8A]">{giveaway.neighborhood} · {giveaway.time}</span>
                            </div>
                            <p className="text-sm text-[#5C6E8A] mb-3">{giveaway.item}</p>
                            <div className="flex items-center gap-2">
                              <Badge variant="green" size="sm">🎁 Free</Badge>
                              {giveaway.claimed && <Badge variant="gray" size="sm">Claimed</Badge>}
                              {mine ? editButton({ kind: 'giveaway', row }, giveaway.item) : (
                                <ReportButton compact label={`Report: ${giveaway.item}`} onClick={() => { setNotice(''); setReporting({ targetType: 'GIVEAWAY', targetId: giveaway.id }) }} />
                              )}
                              {!mine && !giveaway.claimed && (
                                <button onClick={() => void claimGiveaway(giveaway.id)} className="ml-2 text-sm font-semibold text-[#2D6A4F] hover:underline">
                                  I&apos;ll take it! →
                                </button>
                              )}
                            </div>
                            {handoff && (
                              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[#F0FAF3] px-3 py-2 text-sm text-[#1B2A4A]" role="status">
                                <span>
                                  {mine
                                    ? <>Claimed by <strong>{handoff.takerName}</strong>. Agree a pickup time with them.</>
                                    : <>It&apos;s yours. {giveaway.poster.name} has your message, so agree a pickup time.</>}
                                </span>
                                {handoff.conversationId && onNavigate && (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate('messages', handoff.conversationId ?? undefined)}
                                    className="font-semibold text-[#2D6A4F] hover:underline"
                                  >
                                    {mine ? `Message ${handoff.takerName}` : 'Open conversation'} →
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                      )
                    })}
                  </div>
                )}

                {moreButton('giveaways')}

                {/* Tips */}
                <div className="mt-6 bg-[#F0FBF3] border border-[#74C69D]/30 rounded-2xl p-4 text-sm text-[#5C6E8A]">
                  <p className="font-semibold text-[#1B2A4A] mb-1">💚 Giveaway tips</p>
                  <ul className="space-y-1">
                    <li>• Say what condition it is in</li>
                    <li>• Arrange pickup somewhere public</li>
                    <li>• The first neighbor to claim it takes it off the list</li>
                  </ul>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* New post modal */}
      {postOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end md:items-center justify-center p-4">
          <DialogPanel label="New community post" onClose={() => setPostOpen(false)} className="bg-white rounded-3xl w-full max-w-lg p-6 animate-fade-in-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl font-semibold text-[#1B2A4A]">New community post</h2>
              <button type="button" aria-label="Close" onClick={() => setPostOpen(false)} className="w-8 h-8 rounded-full bg-[#F5F4EF] flex items-center justify-center">
                <Icon name="x" size={14} />
              </button>
            </div>

            {/* Post type */}
            <div className="flex flex-wrap gap-2 mb-4">
              {Object.entries(typeConfig).map(([type, { label, emoji }]) => (
                <button
                  key={type}
                  aria-pressed={newPostType === type}
                  onClick={() => setNewPostType(type)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${newPostType === type ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF]'}`}
                >
                  {emoji} {label}
                </button>
              ))}
            </div>

            {postSent ? (
              <div className="text-center py-8">
                <div className="text-4xl mb-3">🎉</div>
                <p className="font-semibold text-[#1B2A4A]">Post published!</p>
                <p className="text-sm text-[#5C6E8A]">Your neighbors will see it in their feed.</p>
              </div>
            ) : (
              <>
                <input
                  type="text"
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  aria-label="Title"
                  placeholder="Give your post a title..."
                  className="w-full h-11 px-4 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] mb-3"
                />
                <textarea
                  value={newPost}
                  onChange={e => setNewPost(e.target.value)}
                  rows={4}
                  aria-label="Post"
                  placeholder="What do you want to share with your neighborhood?"
                  className="w-full p-4 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] resize-none focus:outline-none focus:border-[#2D6A4F] transition-all mb-3"
                />
                <label htmlFor="post-neighborhood" className="block text-xs font-semibold text-[#5C6E8A] mb-1.5">Neighborhood</label>
                <NeighborhoodSelect
                  id="post-neighborhood"
                  value={neighborhood}
                  onChange={setNeighborhood}
                  className="w-full h-11 px-4 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] mb-3"
                />
                <InlineAlert message={postError} />
                <div className="flex justify-end mt-3">
                  <Button variant="primary" size="sm" onClick={() => void submitPost()} disabled={!newPost.trim() || posting}>
                    {posting ? 'Posting...' : 'Post'}
                  </Button>
                </div>
              </>
            )}
          </DialogPanel>
        </div>
      )}

      {composer && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end md:items-center justify-center p-4">
          <DialogPanel label={composer === 'lost' ? 'Post lost or found' : 'Give something away'} onClose={() => setComposer(null)} className="bg-white rounded-3xl w-full max-w-lg p-6 animate-fade-in-up max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-xl font-semibold text-[#1B2A4A]">
                {composer === 'lost' ? 'Post lost or found' : 'Give something away'}
              </h2>
              <button type="button" aria-label="Close" onClick={() => setComposer(null)} className="w-8 h-8 rounded-full bg-[#F5F4EF] flex items-center justify-center">
                <Icon name="x" size={14} />
              </button>
            </div>
            {composerSent ? (
              <div className="text-center py-8">
                <div className="text-4xl mb-3">🎉</div>
                <p className="font-semibold text-[#1B2A4A]">Published</p>
                <p className="text-sm text-[#5C6E8A]">Neighbors can see it now.</p>
              </div>
            ) : (
              <>
                {composer === 'lost' && (
                  <div className="flex gap-2 mb-3">
                    {(['lost', 'found'] as const).map((kind) => (
                      <button
                        key={kind}
                        aria-pressed={composerType === kind}
                        onClick={() => setComposerType(kind)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium border ${composerType === kind ? 'bg-[#2D6A4F] text-white border-[#2D6A4F]' : 'bg-white text-[#5C6E8A] border-[#E8E6DF]'}`}
                      >
                        {kind === 'lost' ? 'Lost' : 'Found'}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  value={composerItem}
                  onChange={(event) => setComposerItem(event.target.value)}
                  aria-label="Item"
                  placeholder={composer === 'lost' ? 'What was lost or found?' : 'What are you giving away?'}
                  className="w-full h-11 px-4 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] mb-3"
                />
                <label htmlFor="composer-neighborhood" className="block text-xs font-semibold text-[#5C6E8A] mb-1.5">Neighborhood</label>
                <NeighborhoodSelect
                  id="composer-neighborhood"
                  value={neighborhood}
                  onChange={setNeighborhood}
                  className="w-full h-11 px-4 bg-[#F5F4EF] border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] mb-3"
                />
                <InlineAlert message={composerError} />
                <div className="flex justify-end mt-3">
                  <Button variant="primary" size="sm" disabled={composerSending} onClick={() => void submitComposer()}>
                    {composerSending ? 'Publishing...' : 'Publish'}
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
