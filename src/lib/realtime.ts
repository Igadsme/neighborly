import { io, type Socket } from "socket.io-client"
import { api, freshAccessToken } from "../api/client"

/**
 * Realtime client.
 *
 * Three rules shape this module, and each of them exists because the failure
 * it prevents is common:
 *
 * 1. **One socket per tab.** A module-level connection is reused across
 *    components, so mounting the notification center and the inbox does not
 *    open two sockets or duplicate every event.
 * 2. **Recover by fetching, not by replaying.** On reconnect the client
 *    refetches persisted state rather than replaying events it may have
 *    already applied, which is what stops a reconnect from duplicating a
 *    message on screen.
 * 3. **Unsubscribe on cleanup.** Every subscription returns its own
 *    unsubscribe function, so a component that unmounts leaves no listener
 *    behind.
 */

export interface RealtimeHandlers {
  onNotification?: (payload: unknown) => void
  onUnread?: (payload: { conversationId: string; unreadCount: number }) => void
  onMessage?: (payload: unknown) => void
  /** Fired on every successful (re)connection, for a persisted refetch. */
  onReconnect?: () => void
}

export interface RealtimeSubscription {
  disconnect: () => void
}

const RETRY_MS = 5000

let socket: Socket | null = null
let activeHandlers = new Set<RealtimeHandlers>()

function namespaceUrl(): string {
  // Same-origin in dev and in the Vite preview, so no absolute host is
  // needed and no CORS configuration has to be repeated on the client.
  return "/realtime"
}

/**
 * Returns the shared socket, creating it on first use. Reconnects resume
 * automatically; the caller refetches rather than trusting replayed events.
 */
export function connectRealtime(): Socket {
  if (socket) return socket
  if (!api.auth.hasSession()) throw new Error("Not signed in")

  const opened = io(namespaceUrl(), {
    path: "/socket.io",
    transports: ["websocket", "polling"],
    // Asked for on every connection, because the token from the last one has
    // usually expired by the time a laptop wakes up.
    auth: send => void freshAccessToken().then(token => send({ token })),
    // A short backoff so a dropped connection recovers quickly without
    // hammering the server.
    reconnectionDelay: 500,
    reconnectionDelayMax: 5000,
    autoConnect: true
  })
  socket = opened

  // The server closes a connection when its token expires, and refuses one it
  // cannot check. Socket.IO leaves both to the app, so ask again while the
  // person is still signed in.
  opened.on("disconnect", reason => {
    if (reason === "io server disconnect" && socket === opened) opened.connect()
  })
  opened.on("connect_error", () => {
    if (opened.active) return
    setTimeout(() => {
      if (socket === opened && api.auth.hasSession()) opened.connect()
    }, RETRY_MS)
  })

  socket.on("connect", () => {
    // Joining the personal room is what delivers notifications and unread
    // updates. The server authorizes it against the socket's own identity, so
    // a client can only ever join its own room.
    socket?.emit("user.join")
    for (const handler of activeHandlers) handler.onReconnect?.()
  })

  socket.on("notification.created", payload => {
    for (const handler of activeHandlers) handler.onNotification?.(payload)
  })
  socket.on("conversation.unread", (payload: { conversationId: string; unreadCount: number }) => {
    for (const handler of activeHandlers) handler.onUnread?.(payload)
  })
  socket.on("message.created", payload => {
    for (const handler of activeHandlers) handler.onMessage?.(payload)
  })

  return socket
}

/**
 * Registers handlers on the shared socket. Cleanup disconnects only when the
 * last subscriber leaves, so unmounting one screen does not kill the other.
 */
export function subscribeRealtime(handlers: RealtimeHandlers): RealtimeSubscription {
  let connection: Socket | null = null
  try {
    connection = connectRealtime()
  } catch {
    // Signed out: realtime is simply unavailable, and the REST fallbacks
    // still work. This is not an error the user needs to see.
    return { disconnect: () => undefined }
  }
  activeHandlers.add(handlers)
  return {
    disconnect: () => {
      activeHandlers.delete(handlers)
      if (activeHandlers.size > 0) return
      connection?.disconnect()
      socket = null
      activeHandlers = new Set()
    }
  }
}

/** Closes the shared socket. Used when the session ends. */
export function disconnectRealtime(): void {
  socket?.disconnect()
  socket = null
  activeHandlers = new Set()
}