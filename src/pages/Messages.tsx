import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeRealtime } from '../lib/realtime'
import { Avatar, Badge, EmptyState, Icon } from '../components/ui'
import ReportDialog, { type ReportTarget } from '../components/ReportDialog'
import { api, readError } from '../api/client'
import type { ApiConversation, ApiMessage, ApiTransaction } from '../api/types'
import ExchangePanel from './messages/ExchangePanel'
import { unreadConversations } from '../lib/activity'
import {
  exchangeAmount,
  exchangeTitle,
  dollars,
  offerBadge,
  personName,
  relativeTime,
  transactionStepIndex,
} from '../lib/view'

interface MessagesProps {
  conversationId?: string | null
  onNavigate?: (page: 'dashboard' | 'messages' | 'profile', id?: string) => void
}

const alertClass = 'rounded-xl border border-[#E8694A]/30 bg-[#FFF5F2] px-4 py-3 text-sm text-[#A63D27]'

export default function Messages({ conversationId, onNavigate }: MessagesProps) {
  const [userId, setUserId] = useState('')
  const [conversations, setConversations] = useState<ApiConversation[]>([])
  const [transactions, setTransactions] = useState<ApiTransaction[]>([])
  const [selected, setSelected] = useState('')
  const [messages, setMessages] = useState<ApiMessage[]>([])
  const [filter, setFilter] = useState<'all' | 'unread' | 'transactions'>('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [newMessage, setNewMessage] = useState('')
  const [reporting, setReporting] = useState<ReportTarget | null>(null)
  const [notice, setNotice] = useState('')
  const [sendError, setSendError] = useState('')
  const [acting, setActing] = useState(false)
  const MESSAGE_PAGE = 50
  const [reloadKey, setReloadKey] = useState(0)
  const paneRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const userIdRef = useRef('')
  // The conversation the URL last asked for. It is applied once: a refresh
  // must not pull someone back to it after they opened a different one.
  const appliedConversation = useRef<string | null>(null)
  const [hasMoreMessages, setHasMoreMessages] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  // Refetch trigger. A plain counter keeps the existing load effect intact.
  const bumpReload = useCallback(() => setReloadKey(current => current + 1), [])

  /**
   * Loads the page of history older than what is on screen. Keyed on the
   * oldest message id rather than an offset, so a message arriving while
   * someone is scrolling cannot make the next page skip or repeat a row.
   */
  const loadOlder = useCallback(async () => {
    if (!selected || loadingOlder || !hasMoreMessages) return
    setLoadingOlder(true)
    try {
      const oldest = messages[0]
      const older = await api.conversations.messages(selected, {
        limit: MESSAGE_PAGE,
        before: oldest?.id
      })
      // De-duplicate by id: an event delivered between the page request and
      // the response must not render the same row twice.
      setMessages(current => {
        const seen = new Set(current.map(row => row.id))
        return [...older.filter(row => !seen.has(row.id)), ...current]
      })
      // Asked about the oldest row now on screen, not the one before this page.
      const page = older[0]
        ? await api.conversations.hasMoreMessages(selected, older[0].id)
        : { hasMore: false }
      setHasMoreMessages(page.hasMore)
    } catch (cause) {
      setSendError(readError(cause, 'Earlier messages could not be loaded.'))
    } finally {
      setLoadingOlder(false)
    }
  }, [selected, loadingOlder, hasMoreMessages, messages])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError('')
    ;(async () => {
      const me = await api.auth.me()
      const [threads, txs] = await Promise.all([
        api.conversations.list(),
        api.transactions.list(),
      ])
      if (!active) return
      setUserId(me.id)
      userIdRef.current = me.id
      setConversations(threads)
      setTransactions(txs)
    })()
      .catch((cause: unknown) => {
        if (active) setLoadError(readError(cause, 'Messages could not be loaded.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadKey])

  // Realtime is a *signal*, never the source of truth: an incoming message or
  // a reconnect triggers a refetch of persisted state. That is what prevents
  // a duplicate message after a reconnect or an event delivered twice.
  //
  // It subscribes once per visit. Resubscribing whenever the list reloaded
  // closed the shared socket on screens with no other subscriber, and the new
  // connection asked for another reload, without end.
  useEffect(() => {
    const subscription = subscribeRealtime({
      onMessage: bumpReload,
      onUnread: payload => {
        if (payload.unreadCount > 0) {
          bumpReload()
          return
        }
        // Zero is the server confirming that this member read the
        // conversation. Loading it marks it read, so reloading here would
        // repeat forever.
        setConversations(current =>
          current.map(conv =>
            conv.id === payload.conversationId
              ? {
                  ...conv,
                  unreadCount: 0,
                  participants: conv.participants.map(person =>
                    person.userId === userIdRef.current
                      ? { ...person, lastReadAt: new Date().toISOString() }
                      : person,
                  ),
                }
              : conv,
          ),
        )
      },
      // The other person scheduled, started, confirmed or ended an exchange.
      onNotification: payload => {
        if ((payload as { type?: string }).type === 'transaction_updated') bumpReload()
      },
      onReconnect: bumpReload,
    })
    return () => subscription.disconnect()
  }, [bumpReload])

  useEffect(() => {
    if (!conversations.length) {
      setSelected('')
      return
    }
    const requested = conversationId ?? ''
    const isNew = appliedConversation.current !== requested
    if (isNew && conversations.some((item) => item.id === requested)) {
      appliedConversation.current = requested
      setSelected(requested)
      return
    }
    // Opens the newest conversation on arrival only, so a refresh does not
    // reopen one after "Back to conversations".
    const arriving = appliedConversation.current === null
    if (arriving) appliedConversation.current = requested
    setSelected((current) => {
      if (current && conversations.some((item) => item.id === current)) return current
      return arriving ? conversations[0].id : ''
    })
  }, [conversations, conversationId])

  useEffect(() => {
    if (!selected) {
      setMessages([])
      setHasMoreMessages(false)
      return
    }
    let active = true
    api.conversations
      .messages(selected, { limit: MESSAGE_PAGE })
      .then(async (rows) => {
        if (!active) return
        setMessages(rows)
        // Without an id the API answers whether there are any messages at
        // all, which offered "Load earlier messages" on a complete thread.
        const page = rows[0]
          ? await api.conversations.hasMoreMessages(selected, rows[0].id).catch(() => null)
          : { hasMore: false }
        if (active && page) setHasMoreMessages(page.hasMore)
      })
      .catch((cause: unknown) => {
        if (active) setSendError(readError(cause, 'Messages could not be loaded.'))
      })
    api.conversations.markRead(selected).catch(() => undefined)
    return () => {
      active = false
    }
  }, [selected, reloadKey])

  const txByConversation = new Map(
    transactions.filter((tx) => tx.conversationId).map((tx) => [tx.conversationId as string, tx]),
  )

  const otherOf = (conv: ApiConversation) =>
    conv.participants.find((participant) => participant.userId !== userId) ?? conv.participants[0]

  const filteredConversations = conversations.filter((conv) => {
    if (filter === 'unread' && !(selected !== conv.id && unreadConversations([conv], userId) > 0)) return false
    if (filter === 'transactions' && !txByConversation.has(conv.id)) return false
    const needle = search.trim().toLowerCase()
    if (!needle) return true
    const title = exchangeTitle(txByConversation.get(conv.id)) ?? ''
    return `${personName(otherOf(conv)?.user)} ${title} ${conv.messages[0]?.body ?? ''}`.toLowerCase().includes(needle)
  })

  const activeConversation = conversations.find((conv) => conv.id === selected)
  const transaction = selected ? txByConversation.get(selected) : undefined
  const offer = transaction?.offer
  const amount = exchangeAmount(transaction)
  const filledStep = transactionStepIndex(transaction?.status)
  const transactionSteps = ['Offer sent', 'Offer accepted', 'Meetup scheduled', 'Exchange started', 'Completed']

  const sendMessage = async () => {
    const text = newMessage.trim()
    if (!text || !selected) return
    setActing(true)
    setSendError('')
    try {
      const created = await api.conversations.send(selected, text)
      // A refresh that landed first already shows it.
      setMessages((current) =>
        current.some((row) => row.id === created.id) ? current : [...current, created],
      )
      setNewMessage('')
    } catch (cause: unknown) {
      setSendError(readError(cause, 'Unable to send this message.'))
    } finally {
      setActing(false)
    }
  }

  // A reminder, not a block: neighbors pay each other directly, so how they do
  // it is theirs to discuss.
  const mentionsPayment = /venmo|zelle|paypal|cash ?app|gift ?card|wire/i.test(newMessage)

  const reportConversation = () => {
    if (!activeConversation) return
    const other = otherOf(activeConversation)
    const otherId = other?.userId
    if (!otherId || otherId === userId) {
      setSendError('There is no one to report in this conversation.')
      return
    }
    const incoming = [...messages].reverse().find((message) => message.senderId === otherId)
    setSendError('')
    setNotice('')
    setReporting(
      incoming ? { targetType: 'MESSAGE', targetId: incoming.id } : { targetType: 'USER', targetId: otherId },
    )
  }

  const openConversation = (id: string) => {
    setSelected(id)
    setSendError('')
    setNotice('')
    // The list is hidden on a narrow screen once a conversation opens, so
    // focus moves into the conversation instead of being lost with it.
    window.requestAnimationFrame(() => paneRef.current?.focus())
  }

  const closeConversation = () => {
    const closing = selected
    setSelected('')
    window.requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLButtonElement>(`[data-conversation="${closing}"]`)?.focus(),
    )
  }

  return (
    <div className="h-[calc(100vh-64px)] flex pb-14 md:pb-0 bg-[#FAFAF7]">
      {/*
        One heading for the whole screen, outside both panes. The two panes
        swap on a narrow screen - the list is hidden while a conversation is
        open - so a heading inside either pane comes and goes with it and the
        page is sometimes left with no level-one heading at all. Keeping it
        here means there is always exactly one, and it names whichever view
        is showing. The visible text in the list header is a styled div so it
        does not become a second heading.
      */}
      <h1 className="sr-only">
        {activeConversation && selected
          ? `Conversation with ${personName(otherOf(activeConversation)?.user)}`
          : 'Messages'}
      </h1>
      <div className={`w-full md:w-80 md:flex-shrink-0 flex flex-col bg-white border-r border-[#E8E6DF] ${selected ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-4 border-b border-[#E8E6DF]">
          <div className="flex items-center justify-between mb-3">
            <div className="font-display text-xl font-semibold text-[#1B2A4A]">Messages</div>
            {/*
              There is no "start a new conversation" endpoint, so the previous
              "+" button did nothing at all. It is removed rather than left as
              a control that looks actionable and is inert.
            */}
          </div>
          <div className="relative">
            <Icon name="search" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5C6E8A]" />
            <label htmlFor="message-search" className="sr-only">
              Search messages
            </label>
            <input
              id="message-search"
              type="text"
              placeholder="Search by name or message..."
              value={search}
              onChange={event => setSearch(event.target.value)}
              className="w-full h-9 pl-9 pr-3 bg-[#F5F4EF] rounded-xl text-sm text-[#1B2A4A] placeholder:text-[#5C6E8A] focus:outline-none"
            />
          </div>
          <div className="flex gap-1 mt-3">
            {(['all', 'unread', 'transactions'] as const).map(f => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${filter === f ? 'bg-[#2D6A4F] text-white' : 'text-[#5C6E8A] hover:text-[#1B2A4A]'}`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto">
          {loading && conversations.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E8E6DF] p-8 m-4 text-center text-sm text-[#5C6E8A]">Loading messages…</div>
          ) : loadError ? (
            <div className="bg-[#FFF5F2] border border-[#E8694A]/20 rounded-2xl p-5 m-4 text-sm text-[#C4512D]">{loadError}</div>
          ) : conversations.length === 0 ? (
            <EmptyState
              title="No messages yet"
              description="When you and a neighbor start a thread, it will show up here."
              action={() => onNavigate?.('dashboard')}
              actionLabel="Back to dashboard"
              icon={<Icon name="message" size={24} />}
            />
          ) : filteredConversations.length === 0 ? (
            <p className="p-8 text-center text-sm text-[#5C6E8A]">No conversations match.</p>
          ) : (
            filteredConversations.map(conv => {
              const other = otherOf(conv)
              const name = personName(other?.user)
              const latest = conv.messages[0]
              const title = exchangeTitle(txByConversation.get(conv.id))
              // The open conversation has just been marked read.
              const unread = selected !== conv.id && unreadConversations([conv], userId) > 0
              return (
                <button
                  key={conv.id}
                  type="button"
                  data-conversation={conv.id}
                  aria-current={selected === conv.id ? 'true' : undefined}
                  onClick={() => openConversation(conv.id)}
                  className={`w-full text-left flex items-start gap-3 p-4 cursor-pointer border-b border-[#F5F4EF] hover:bg-[#F5F4EF] transition-colors ${selected === conv.id ? 'bg-[#F0FBF3]' : ''}`}
                >
                  <span className="relative flex-shrink-0">
                    <Avatar name={name} size="md" />
                  </span>
                  <span className="block flex-1 min-w-0">
                    <span className="flex items-center justify-between mb-0.5">
                      <span className="block font-semibold text-sm text-[#1B2A4A]">{name}</span>
                      <span className="text-xs text-[#5C6E8A] flex-shrink-0">{relativeTime(latest?.createdAt ?? conv.updatedAt)}</span>
                    </span>
                    <span className="block text-xs text-[#5C6E8A] mb-1 truncate">Re: {title ?? 'Conversation'}</span>
                    <span className={`block text-xs truncate ${unread ? 'font-semibold text-[#1B2A4A]' : 'text-[#5C6E8A]'}`}>{latest?.body ?? 'No messages yet'}</span>
                  </span>
                  {unread && (
                    <span className="min-w-5 h-5 px-1 bg-[#E8694A] text-white text-[10px] font-bold rounded-full flex items-center justify-center flex-shrink-0"><span className="sr-only">Unread messages: </span>{Math.max(1, conv.unreadCount ?? 1)}</span>
                  )}
                </button>
              )
            })
          )}
        </div>
      </div>

      {reporting && (
        <ReportDialog
          target={reporting}
          title="Report this conversation"
          onClose={() => setReporting(null)}
          onSent={() => { setReporting(null); setNotice('Report submitted.') }}
        />
      )}

      {activeConversation && (
        // min-w-0 lets this pane shrink below the intrinsic width of its
        // contents. Without it a flex item keeps min-width:auto, so a wide
        // message row pushed the whole screen past a 390px viewport and every
        // later page inherited the resulting horizontal scrollbar.
        <div
          ref={paneRef}
          tabIndex={-1}
          role="region"
          aria-label={`Conversation with ${personName(otherOf(activeConversation)?.user)}`}
          className={`flex-1 min-w-0 flex flex-col focus:outline-none ${selected ? 'flex' : 'hidden md:flex'}`}
        >
          <div className="flex items-center gap-3 p-4 bg-white border-b border-[#E8E6DF] min-w-0">
            <button
              aria-label="Back to conversations"
              className="md:hidden flex items-center justify-center min-h-11 min-w-11 -ml-2 text-[#5C6E8A] mr-1"
              onClick={closeConversation}
            >
              <Icon name="chevronRight" size={18} className="rotate-180" />
            </button>
            <Avatar name={personName(otherOf(activeConversation)?.user)} size="md" />
            <div className="flex-1 min-w-0">
              <button
                type="button"
                onClick={() => onNavigate?.('profile', otherOf(activeConversation)?.userId)}
                className="block max-w-full truncate text-left font-semibold text-sm text-[#1B2A4A] hover:underline"
              >
                {personName(otherOf(activeConversation)?.user)}
              </button>
              {otherOf(activeConversation)?.user?.profile?.neighborhood && (
                <p className="text-xs text-[#5C6E8A]">{otherOf(activeConversation)?.user?.profile?.neighborhood}</p>
              )}
            </div>
            {transaction && (
              <div className="hidden md:block px-3 py-2 bg-[#F5F4EF] rounded-xl">
                <p className="text-xs font-semibold text-[#1B2A4A] line-clamp-1 max-w-[160px]">{exchangeTitle(transaction)}</p>
                {amount != null && (
                  <p className="text-xs text-[#2D6A4F] font-semibold">${dollars(amount)}</p>
                )}
              </div>
            )}
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Report this conversation"
                onClick={reportConversation}
                className="w-8 h-8 rounded-full hover:bg-[#F5F4EF] flex items-center justify-center text-[#5C6E8A] transition-colors"
              >
                <Icon name="shield" size={16} />
              </button>
            </div>
          </div>

          {/* Only a live or finished exchange has progress to show. */}
          {filledStep > 0 && (
          <div className="bg-[#F0FBF3] border-b border-[#74C69D]/20 px-4 py-3">
            <p className="text-xs font-semibold text-[#2D6A4F] mb-2 uppercase tracking-wide">Transaction progress</p>
            <div className="flex items-center justify-between">
              {transactionSteps.map((step, i) => (
                <div key={step} className="flex items-center">
                  <div className={`flex flex-col items-center ${i < transactionSteps.length - 1 ? 'flex-1' : ''}`}>
                    <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold border-2 ${
                      i <= filledStep ? 'bg-[#2D6A4F] border-[#2D6A4F] text-white' : 'bg-white border-[#E8E6DF] text-[#5C6E8A]'
                    }`}>
                      {i <= filledStep ? '✓' : i + 1}
                    </div>
                    <p className="text-[8px] text-[#5C6E8A] mt-0.5 text-center hidden md:block leading-tight max-w-[60px]">{step}</p>
                  </div>
                  {i < transactionSteps.length - 1 && (
                    <div className={`flex-1 h-0.5 mx-1 ${i < filledStep ? 'bg-[#2D6A4F]' : 'bg-[#E8E6DF]'}`} />
                  )}
                </div>
              ))}
            </div>
          </div>
          )}

          {transaction && (
            <ExchangePanel
              key={transaction.id}
              transaction={transaction}
              userId={userId}
              onChanged={bumpReload}
            />
          )}

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#F5F4EF]">
            {hasMoreMessages && (
              <div className="flex justify-center pb-3">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => void loadOlder()}
                  className="rounded-xl border border-[#D8DED8] px-4 py-1.5 text-sm text-[#1B2A4A] hover:bg-[#F4F6F2] disabled:opacity-50"
                >
                  {loadingOlder ? 'Loading…' : 'Load earlier messages'}
                </button>
              </div>
            )}
            {messages.map(msg => {
              const mine = msg.senderId === userId
              return (
                <div key={msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'} gap-2`}>
                  {!mine && (
                    <Avatar name={personName(otherOf(activeConversation)?.user)} size="xs" className="mt-auto" />
                  )}
                  <div className={`max-w-[75%] flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div className={`px-4 py-2.5 text-sm leading-relaxed ${mine ? 'msg-bubble-sent' : 'msg-bubble-recv'}`}>
                      {msg.body}
                    </div>
                    <span className="text-[10px] text-[#5C6E8A] mt-1 px-1">
                      {relativeTime(msg.createdAt)}
                      {/* Read receipt, shown only on messages the viewer sent. */}
                      {mine && msg.readAt && (
                        <span className="ml-1 text-[#2D6A4F]" title="Read">
                          <span aria-hidden="true">✓✓</span>
                          <span className="sr-only">Read</span>
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              )
            })}

            {offer && (
              <div className="flex justify-center">
                <div className="bg-white rounded-2xl border border-[#E8E6DF] p-4 max-w-xs w-full shadow-sm">
                  <div className="flex items-center gap-2 mb-3">
                    <Icon name="dollar" size={14} className="text-[#B94C2A]" />
                    <span className="text-xs font-semibold text-[#1B2A4A] uppercase tracking-wide">{offer.offererId === userId ? 'Your offer' : 'Offer received'}</span>
                  </div>
                  {offer.amountCents == null ? (
                    <p className="text-sm text-[#5C6E8A] mb-1">{offer.message}</p>
                  ) : (
                    <p className="text-xl font-bold text-[#1B2A4A] mb-1">${dollars(offer.amountCents)}</p>
                  )}
                  <p className="text-xs text-[#5C6E8A] mb-3">For: {offer.request.title}</p>
                  <Badge variant={offerBadge(offer.status).variant}>{offerBadge(offer.status).label}</Badge>
                </div>
              </div>
            )}
          </div>

          {mentionsPayment && (
            <div className="mx-4 mb-2 p-3 bg-[#FEF3C7] border border-[#F59E0B]/30 rounded-xl animate-fade-in" role="note">
              <div className="flex items-start gap-2">
                <span className="text-yellow-600 mt-0.5" aria-hidden="true">⚠️</span>
                <div className="flex-1">
                  <p className="text-xs font-semibold text-[#92400E]">Before you pay</p>
                  <p className="text-xs text-[#78350F] mt-0.5">Meet and check the item first. App payments, transfers and gift cards usually can&apos;t be reversed, and Neighborly can&apos;t refund them.</p>
                </div>
              </div>
            </div>
          )}
          {sendError && (
            <div className={`mx-4 mb-2 ${alertClass}`} role="alert">{sendError}</div>
          )}
          {notice && (
            <div className="mx-4 mb-2 rounded-xl border border-[#B9D8C7] bg-[#EEF6F1] px-4 py-3 text-sm text-[#1E4A36]" role="status">{notice}</div>
          )}

          <div className="p-4 bg-white border-t border-[#E8E6DF]">
            <div
              className="flex gap-2 mb-3 scroll-x-focusable scrollbar-hide pb-1"
              tabIndex={0}
              role="group"
              aria-label="Quick replies"
            >
              {['Is this still available?', 'Can I see it in person?', 'When can we meet?', 'Where works for you?'].map(r => (
                <button
                  key={r}
                  onClick={() => setNewMessage(r)}
                  className="flex-shrink-0 text-xs px-3 py-1.5 bg-[#F0FBF3] text-[#2D6A4F] border border-[#74C69D]/30 rounded-full font-medium hover:bg-[#D8F3DC] transition-colors whitespace-nowrap"
                >
                  {r}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1 relative">
                <textarea
                  aria-label="Message"
                  value={newMessage}
                  onChange={e => { setNewMessage(e.target.value); setSendError('') }}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage() } }}
                  placeholder="Type a message..."
                  rows={1}
                  className="w-full px-4 py-2.5 bg-[#F5F4EF] rounded-2xl text-sm text-[#1B2A4A] resize-none focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/10 transition-all min-h-[42px] max-h-28"
                />
              </div>
              <button
                type="button"
                aria-label="Send message"
                onClick={() => void sendMessage()}
                disabled={!newMessage.trim() || acting}
                className="w-9 h-9 flex-shrink-0 rounded-full bg-[#2D6A4F] text-white flex items-center justify-center hover:bg-[#1B4332] transition-colors disabled:opacity-40"
              >
                <Icon name="send" size={14} />
              </button>
            </div>
            <p className="text-[10px] text-[#5C6E8A] text-center mt-2">
              You pay each other directly. Neighborly never holds or refunds money.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
