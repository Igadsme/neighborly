import type {
  AccountPrivacyInput,
  AccountProfileInput,
  AccountStatus,
  AcceptOfferResult,
  ApiCommunityComment,
  ApiCommunityEvent,
  ApiCommunityPost,
  ApiEmployerJob,
  ApiExchangeDispute,
  ApiListingOffer,
  ApiMyServiceQuote,
  ApiProviderService,
  CommunityEventInput,
  ApiConversation,
  ApiFavorite,
  ApiFollow,
  ApiHousingSave,
  ApiServiceSave,
  ApiGiveaway,
  ApiMyGiveaway,
  ApiClaimedGiveaway,
  ApiHousing,
  ApiJob,
  ApiJobApplication,
  ApiJobSave,
  ApiListing,
  ApiLostFound,
  ApiMessage,
  ApiRequestDetail,
  ApiRequestSummary,
  ApiScopedOffer,
  ApiSavedSearch,
  ApiServiceListing,
  ApiServiceQuote,
  ApiTransaction,
  AuthResponse,
  CommunityPostInput,
  CommunityPostQuery,
  CommunitySummary,
  CreateConversationInput,
  GiveawayInput,
  LostFoundInput,
  NeighborhoodCount,
  CreateConversationResult,
  CurrentUser,
  HousingQuery,
  JobQuery,
  ListingInput,
  ListingPage,
  ListingQueryParams,
  BorrowAvailability,
  PublicUserCard,
  BorrowDispute,
  OpenBorrowDispute,
  BorrowExtension,
  BorrowItemPage,
  BorrowItemQuery,
  BorrowableItem,
  BorrowableItemInput,
  BorrowRequest,
  VerificationRecord,
  BorrowRequestInput,
  AppealRow,
  CommunityBadgeRow,
  ContributionRecord,
  JoinResult,
  MissionDetail,
  MissionPage,
  MissionParticipantRow,
  MyReview,
  NotificationPage,
  Passport,
  PassportPrivacy,
  NotificationPreferences,
  RequestMatch,
  ReviewableExchange,
  ReviewRow,
  RequestPage,
  RequestQuery,
  RequestStatus,
  RequestStatusEvent,
  SavedSearchAlert,
  StoredImage,
  UnreadCounts,
  HousingCreateInput,
  JobCreateInput,
  ServiceCreateInput,
  NeedRequestInput,
  OfferInput,
  ProfileReview,
  PublicProfile,
  ReviewInput,
  ServiceQuery,
  ServiceQuoteInput,
  ApiSearchPage,
  SearchQueryParams,
} from "./types"
import { API_URL } from "./base-url"
import { accessToken, clearSession, hasSession, needsRenewal, storeSession } from "./session"

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export const CSRF_COOKIE = "neighborly.csrf"
export const CSRF_HEADER = "X-Neighborly-CSRF"

function readCookie(name: string) {
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  if (!entry) return undefined
  const value = entry.slice(name.length + 1)
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Every call is credentialed so the HttpOnly refresh cookie rides along.
 * The CSRF cookie is readable by design; it is echoed back in a header on
 * state-changing requests, which a cross-site page cannot do.
 */
function authHeaders(headers: Headers, method: string) {
  const token = accessToken()
  if (token) headers.set("Authorization", `Bearer ${token}`)
  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
    const csrf = readCookie(CSRF_COOKIE)
    if (csrf) headers.set(CSRF_HEADER, csrf)
  }
  return headers
}

async function readBody(response: Response) {
  return response.json().catch(() => null) as Promise<{
    message?: string | string[]
  } | null>
}

type Renewal = "renewed" | "unauthorized" | "failed"

let refreshInFlight: Promise<Renewal> | null = null

/**
 * Renews the access token through the HttpOnly refresh cookie. Concurrent
 * 401s share one in-flight refresh so a burst of requests cannot rotate the
 * cookie several times and trip reuse detection.
 */
function renewAccessToken(): Promise<Renewal> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: authHeaders(new Headers({ Accept: "application/json" }), "POST"),
      })
      if (!response.ok) {
        // Only a rejection of the session itself ends it. A 5xx or a
        // network failure is treated as transient so a blip does not sign
        // the user out of a session the server still considers valid.
        if (response.status === 401 || response.status === 403) {
          clearSession()
          return "unauthorized"
        }
        return "failed"
      }
      const payload = (await response.json()) as AuthResponse
      storeSession(payload.accessToken, payload.user.id)
      return "renewed"
    } catch {
      return "failed"
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export function onSessionExpired(listener: () => void) {
  sessionExpiredListeners.add(listener)
  return () => {
    sessionExpiredListeners.delete(listener)
  }
}

const sessionExpiredListeners = new Set<() => void>()

function announceSessionExpired() {
  sessionExpiredListeners.forEach(listener => listener())
}

/** Sign-in routes that take a password, a link, or the cookie instead of the token. */
const TOKENLESS_PATHS = new Set(
  ["register", "login", "refresh", "logout", "verify-email", "forgot-password", "reset-password"].map(name => `/auth/${name}`),
)

const UNREACHABLE = "Neighborly could not be reached. Check your connection and try again."

/**
 * Gets a token before the request when there is a session without a usable
 * one, which is the case after every reload. Returns whether it tried.
 */
async function renewIfNeeded(): Promise<boolean> {
  if (!hasSession() || !needsRenewal()) return false
  const renewal = await renewAccessToken()
  // Whether the person is signed in is unknown, which is not the same as signed out.
  if (renewal === "failed" && accessToken() === null) throw new ApiError(UNREACHABLE, 0)
  if (renewal === "unauthorized") announceSessionExpired()
  return true
}

/** The current token, renewed when it is about to expire, or null when signed out. */
export async function freshAccessToken(): Promise<string | null> {
  await renewIfNeeded().catch(() => undefined)
  return accessToken()
}

async function send(path: string, options: RequestInit = {}, retried = false): Promise<Response> {
  const usesToken = !TOKENLESS_PATHS.has(path)
  if (usesToken && !retried && (await renewIfNeeded())) retried = true
  const method = options.method ?? "GET"
  const headers = authHeaders(new Headers(options.headers), method)
  headers.set("Accept", "application/json")
  // The browser writes the multipart boundary itself.
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json")

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: "include",
  })

  // One transparent renewal, then surface the original error. The session
  // is only torn down when the server rejected the refresh credential.
  if (response.status === 401 && !retried && usesToken && hasSession()) {
    const renewal = await renewAccessToken()
    if (renewal === "renewed") return send(path, options, true)
    if (renewal === "unauthorized") announceSessionExpired()
  }

  if (!response.ok) {
    const payload = await readBody(response)
    throw new ApiError(
      readMessage(payload?.message, response.status),
      response.status,
    )
  }
  return response
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await send(path, options)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

async function requestBlob(path: string) {
  return (await send(path)).blob()
}

function readMessage(message: string | string[] | undefined, status: number) {
  if (Array.isArray(message)) {
    const text = message.join(" ").trim()
    if (text) return text
  } else if (typeof message === "string" && message.trim()) {
    return message
  }
  return `Request failed with status ${status}`
}

export function readError(cause: unknown, fallback: string) {
  return cause instanceof ApiError && cause.message ? cause.message : fallback
}

export function readStatus(cause: unknown, fallback: string) {
  if (cause instanceof ApiError && cause.status === 401) return "Sign in to continue."
  return readError(cause, fallback)
}

/**
 * XHR rather than fetch: only XHR exposes upload progress events, and the
 * requirement is a real progress bar rather than a simulated one.
 */
async function uploadWithProgress<T>(path: string, file: File, onProgress?: (fraction: number) => void): Promise<T> {
  await renewIfNeeded()
  try {
    return await uploadOnce<T>(path, file, onProgress)
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.status !== 401) throw cause
    const renewal = await renewAccessToken()
    if (renewal === "unauthorized") announceSessionExpired()
    if (renewal !== "renewed") throw cause
    return uploadOnce<T>(path, file, onProgress)
  }
}

function uploadOnce<T>(
  path: string,
  file: File,
  onProgress?: (fraction: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    form.append("file", file)

    const xhr = new XMLHttpRequest()
    xhr.open("POST", `${API_URL}${path}`)
    xhr.withCredentials = true
    const token = accessToken()
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`)
    const csrf = readCookie(CSRF_COOKIE)
    if (csrf) xhr.setRequestHeader(CSRF_HEADER, csrf)

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total)
      }
    }

    xhr.onload = () => {
      const payload = (() => {
        try {
          return JSON.parse(xhr.responseText) as { message?: string | string[] }
        } catch {
          return null
        }
      })()
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1)
        resolve(payload as T)
        return
      }
      reject(new ApiError(readMessage(payload?.message, xhr.status), xhr.status))
    }
    xhr.onerror = () => reject(new ApiError("Upload failed. Check your connection and try again.", 0))
    xhr.onabort = () => reject(new ApiError("Upload was cancelled.", 0))
    xhr.send(form)
  })
}

function queryString(query: object) {
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === "") return
    params.set(key, String(value))
  })
  const text = params.toString()
  return text ? `?${text}` : ""
}

/** What staff see of a reported thing, read when the queue loads. */
/** A photo on a home, as the API returns it. */
export interface PostPhoto {
  id: string
  objectKey: string
  sortOrder: number
  url: string | null
}

export interface ReportPreview {
  /** The page that shows it, named as site-wide search names it. */
  kind: string | null
  title: string | null
  excerpt: string | null
  ownerId: string | null
  ownerName: string | null
  hidden: boolean
  status?: string
}

export type ReportTargetType =
  | "LISTING"
  | "USER"
  | "MESSAGE"
  | "COMMUNITY_POST"
  | "HOUSING"
  | "JOB"
  | "SERVICE"
  | "COMMUNITY_EVENT"
  | "LOST_FOUND"
  | "GIVEAWAY"

export interface StaffReport {
  id: string
  targetType: string
  targetId: string
  reason: string
  details: string | null
  status: string
  createdAt: string
  reporter?: {
    id: string
    profile?: {
      displayName?: string | null
      firstName?: string | null
    } | null
  } | null
  preview?: ReportPreview | null
}

export interface SignupConfig {
  signupMode: "open" | "invite"
  /** Null while the terms and privacy policy are still drafts. */
  termsVersion: string | null
}

export interface BetaInvite {
  id: string
  label: string
  maxUses: number
  uses: number
  expiresAt: string | null
  revokedAt: string | null
  createdAt: string
  createdBy: { id: string; name: string | null } | null
  status: "ACTIVE" | "USED_UP" | "EXPIRED" | "REVOKED"
}

export const api = {
  auth: {
    register: async (input: {
      email: string
      password: string
      firstName: string
      lastName: string
      neighborhood?: string
      city?: string
      state?: string
      /** Only while sign-up is invite-only. */
      inviteCode?: string
      /** Only once a terms version is in effect. */
      acceptTerms?: boolean
      termsVersion?: string
    }) => {
      const result = await request<AuthResponse>("/auth/register", {
        method: "POST",
        body: JSON.stringify(input),
      })
      storeSession(result.accessToken, result.user.id)
      return result
    },
    login: async (input: { email: string; password: string }) => {
      const result = await request<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify(input),
      })
      storeSession(result.accessToken, result.user.id)
      return result
    },
    signOut: async () => {
      // Clear locally first so the UI is responsive even if the network
      // call fails, then tell the server to revoke this session.
      clearSession()
      try {
        await request<void>("/auth/logout", { method: "POST" })
      } catch {
        // A revoked-or-missing cookie is already the desired end state.
      }
    },
    /** Ends every session on every device. */
    signOutEverywhere: async () => {
      // The call needs the token, so it goes first.
      await request<void>("/auth/logout-all", { method: "POST" })
      clearSession()
    },
    me: () => request<CurrentUser>("/users/me"),
    /** Whether sign-up needs an invite code, and which terms (if any) to accept. */
    signupConfig: () => request<SignupConfig>("/auth/signup-config"),
    hasSession,
    verifyEmail: (token: string) =>
      request<{ verified: boolean; email: string }>("/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ token }),
      }),
    resendVerification: (email?: string) =>
      request<{ sent: boolean }>("/auth/resend-verification", {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    forgotPassword: (email: string) =>
      request<{ accepted: boolean }>("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    resetPassword: (token: string, password: string) =>
      request<{ reset: boolean }>("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, password }),
      }),
    changePassword: (currentPassword: string, password: string) =>
      request<{ changed: boolean }>("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, password }),
      }),
    sessions: () =>
      request<
        Array<{
          id: string
          userAgent: string | null
          ipAddress: string | null
          createdAt: string
          lastUsedAt: string
          expiresAt: string
        }>
      >("/auth/sessions"),
    revokeSession: (id: string) =>
      request<void>(`/auth/sessions/${id}`, { method: "DELETE" }),
    completeOnboarding: (input: {
      neighborhood?: string
      city?: string
      state?: string
      interests?: string[]
      capabilities?: string[]
      newListings?: boolean
      priceDrops?: boolean
      messages?: boolean
      events?: boolean
      community?: boolean
    }) =>
      request<CurrentUser>("/users/me/onboarding", {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
  },
  email: {
    /** The button on the page a notification email's unsubscribe link opens. */
    unsubscribe: (userId: string, token: string) =>
      request<{ unsubscribed: boolean }>(
        `/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`,
        { method: "POST" },
      ),
  },
  invites: {
    list: () => request<{ signupMode: "open" | "invite"; invites: BetaInvite[] }>("/staff/invites"),
    create: (input: { label: string; maxUses?: number; expiresInDays?: number }) =>
      request<BetaInvite & { code: string }>("/staff/invites", { method: "POST", body: JSON.stringify(input) }),
    revoke: (id: string) => request<BetaInvite>(`/staff/invites/${encodeURIComponent(id)}/revoke`, { method: "POST" }),
  },
  users: {
    profile: (id: string) => request<PublicProfile>(`/users/${id}/profile`),
    reviews: (id: string) => request<ProfileReview[]>(`/users/${id}/reviews`),
    following: () => request<ApiFollow[]>("/users/me/following"),
    suggested: () => request<PublicUserCard[]>("/users/me/suggested-neighbors"),
    follow: (id: string) => request<{ following: boolean }>(`/users/${id}/follow`, { method: "POST" }),
    unfollow: (id: string) =>
      request<{ following: boolean }>(`/users/${id}/follow`, { method: "DELETE" }),
    accountStatus: () => request<AccountStatus>("/users/me/status"),
    setAvatar: (file: File, onProgress?: (fraction: number) => void) =>
      uploadWithProgress<{ avatarUrl: string }>("/users/me/avatar", file, onProgress),
    removeAvatar: () => request<{ avatarUrl: null }>("/users/me/avatar", { method: "DELETE" }),
    updateProfile: (input: AccountProfileInput) =>
      request<CurrentUser>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    updatePrivacy: (input: AccountPrivacyInput) =>
      request<CurrentUser>("/users/me/privacy", {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    requestEmailChange: (email: string, currentPassword: string) =>
      request<{ pendingEmail: string }>("/users/me/email", {
        method: "POST",
        body: JSON.stringify({ email, currentPassword }),
      }),
    cancelEmailChange: () => request<{ pendingEmail: null }>("/users/me/email/pending", { method: "DELETE" }),
    sessions: () =>
      request<
        Array<{
          id: string
          userAgent: string | null
          ipAddress: string | null
          createdAt: string
          lastUsedAt: string
          expiresAt: string
        }>
      >("/users/me/sessions"),
    revokeSession: (id: string) => request<void>(`/users/me/sessions/${id}`, { method: "DELETE" }),
    revokeAllSessions: () =>
      request<void>("/users/me/sessions/revoke-all", { method: "POST" }),
    deleteAccount: (password: string, confirm: string) =>
      request<{ deleted: boolean; alreadyDeleted: boolean }>("/users/me", {
        method: "DELETE",
        body: JSON.stringify({ password, confirm }),
      }),
  },
  safety: {
    report: (input: {
      targetType: ReportTargetType
      targetId: string
      reason: "SPAM" | "SCAM" | "HARASSMENT" | "INAPPROPRIATE" | "OTHER"
      details?: string
    }) =>
      request<{ id: string; status: string }>("/safety/reports", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    blocks: () => request<Array<{ userId: string; createdAt: string }>>("/safety/blocks"),
    block: (userId: string) =>
      request<{ blocked: boolean; userId: string }>("/safety/blocks", {
        method: "POST",
        body: JSON.stringify({ userId }),
      }),
    unblock: (userId: string) =>
      request<{ blocked: boolean; userId: string }>(`/safety/blocks/${userId}`, {
        method: "DELETE",
      }),
  },
  moderation: {
    reports: (status?: "OPEN" | "RESOLVED" | "DISMISSED") =>
      request<StaffReport[]>(`/moderation/reports${status ? `?status=${status}` : ""}`),
    report: (id: string) => request<StaffReport>(`/moderation/reports/${id}`),
    act: (
      id: string,
      input: {
        kind: "DISMISS" | "RESOLVE" | "HIDE" | "SUSPEND_USER" | "RESTORE_USER"
        note?: string
      },
    ) =>
      request<StaffReport>(`/moderation/reports/${id}/actions`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
  },
  listings: {
    /**
     * Server-side filtering, sorting, and pagination. Every filter is a query
     * parameter so results are global rather than filtered after the page is
     * fetched.
     */
    search: (query: ListingQueryParams = {}) => {
      const params = new URLSearchParams()
      Object.entries(query).forEach(([key, value]) => {
        if (value === undefined || value === "" || value === null) return
        params.set(key, String(value))
      })
      const text = params.toString()
      return request<ListingPage>(`/listings${text ? `?${text}` : ""}`)
    },
    list: (query: ListingQueryParams = {}) => api.listings.search(query),
    get: (id: string, from?: { latitude: number; longitude: number }) =>
      request<ApiListing>(
        `/listings/${id}${from ? `?latitude=${from.latitude}&longitude=${from.longitude}` : ""}`,
      ),
    /** Owner view: includes drafts the public route deliberately hides. */
    manage: (id: string) => request<ApiListing>(`/listings/${id}/manage`),
    create: (input: ListingInput) =>
      request<ApiListing>("/listings", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    saveDraft: (input: Partial<ListingInput>) =>
      request<ApiListing>("/listings/drafts", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    publish: (id: string) => request<ApiListing>(`/listings/${id}/publish`, { method: "POST" }),
    pause: (id: string) => request<ApiListing>(`/listings/${id}/pause`, { method: "POST" }),
    markSold: (id: string) => request<ApiListing>(`/listings/${id}/sold`, { method: "POST" }),
    restore: (id: string) => request<ApiListing>(`/listings/${id}/restore`, { method: "POST" }),
    update: (id: string, input: Partial<ListingInput>) =>
      request<ApiListing>(`/listings/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    archive: (id: string) => request<ApiListing>(`/listings/${id}`, { method: "DELETE" }),
    remove: (id: string) =>
      request<{ id: string; deleted: boolean }>(`/listings/${id}/permanent`, { method: "DELETE" }),
    mine: (status?: string) =>
      request<ApiListing[]>(`/listings/mine${status ? `?status=${status}` : ""}`),
    neighborhoods: () => request<NeighborhoodCount[]>("/listings/neighborhoods"),
    storageStatus: () => request<{ configured: boolean }>("/listings/storage-status"),

    /** Multipart upload with real progress, so the bar is not a fake. */
    uploadImage: (listingId: string, file: File, onProgress?: (fraction: number) => void) =>
      uploadWithProgress(`/listings/${listingId}/images`, file, onProgress),
    listImages: (id: string) => request<StoredImage[]>(`/listings/${id}/manage`),
    removeImage: (listingId: string, imageId: string) =>
      request<StoredImage[]>(`/listings/${listingId}/images/${imageId}`, { method: "DELETE" }),
    reorderImages: (listingId: string, imageIds: string[]) =>
      request<StoredImage[]>(`/listings/${listingId}/images/reorder`, {
        method: "POST",
        body: JSON.stringify({ imageIds }),
      }),

    toggleFavorite: (id: string) =>
      request<{ saved: boolean }>(`/listings/${id}/favorite`, { method: "POST" }),
    favorites: () => request<ApiFavorite[]>("/listings/favorites"),
    savedSearches: () => request<ApiSavedSearch[]>("/listings/saved-searches"),
    saveSearch: (query: string, filters: Record<string, unknown>) =>
      request<ApiSavedSearch>("/listings/saved-searches", {
        method: "POST",
        body: JSON.stringify({ query, filters }),
      }),
    updateSavedSearch: (id: string, input: { query?: string; filters?: Record<string, unknown> }) =>
      request<ApiSavedSearch>(`/listings/saved-searches/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    deleteSavedSearch: (id: string) =>
      request<void>(`/listings/saved-searches/${id}`, { method: "DELETE" }),
  },
  listingOffers: {
    mine: () => request<ApiListingOffer[]>("/listing-offers"),
    forListing: (listingId: string) => request<ApiListingOffer[]>(`/listings/${listingId}/offers`),
    create: (listingId: string, input: { amountCents?: number; message?: string }) =>
      request<ApiListingOffer>(`/listings/${listingId}/offers`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    counter: (offerId: string, input: { amountCents: number; message?: string }) =>
      request<ApiListingOffer>(`/listing-offers/${offerId}/counter`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    /** Sends the price on screen, so a price that just changed is refused. */
    accept: (offerId: string, amountCents: number | null) =>
      request<ApiListingOffer>(`/listing-offers/${offerId}/accept`, {
        method: "POST",
        body: JSON.stringify(amountCents == null ? {} : { amountCents }),
      }),
    /** Withdraws the buyer's own offer, or declines it for the seller. */
    close: (offerId: string) =>
      request<ApiListingOffer>(`/listing-offers/${offerId}/close`, { method: "POST" }),
  },
  neighborhoods: {
    list: () =>
      request<Array<{ name: string; latitude: number; longitude: number }>>("/neighborhoods"),
  },
  passport: {
    member: (userId: string) => request<Passport>(`/passport/members/${userId}`),
    me: () => request<Passport>("/passport/me"),
    updateMe: (input: { displayName?: string; bio?: string; neighborhood?: string; city?: string }) =>
      request<unknown>("/passport/me", { method: "PATCH", body: JSON.stringify(input) }),
    privacy: () => request<PassportPrivacy>("/passport/privacy"),
    updatePrivacy: (input: Partial<PassportPrivacy>) =>
      request<PassportPrivacy>("/passport/privacy", { method: "PATCH", body: JSON.stringify(input) }),
    auditTrail: () =>
      request<Array<{ id: string; kind: string; detail: string; createdAt: string }>>("/passport/me/audit"),
    leaderboard: () =>
      request<
        Array<{
          userId: string
          displayName: string
          avatarUrl?: string | null
          completedBorrowings: number
          borrowingsAsLender: number
          completedExchanges: number
        }>
      >("/passport/leaderboard"),

    verifications: () =>
      request<{ records: VerificationRecord[]; emailVerified: boolean }>("/passport/me/verifications"),
    submitVerification: (input: { method: string; statement?: string }) =>
      request<VerificationRecord>("/passport/verifications", {
        method: "POST",
        body: JSON.stringify(input)
      }),

    myAppeals: () => request<AppealRow[]>("/passport/me/appeals"),
    submitAppeal: (input: { subjectType: string; subjectId: string; reason: string }) =>
      request<AppealRow>("/passport/appeals", { method: "POST", body: JSON.stringify(input) }),

    reviews: {
      mine: () => request<MyReview[]>("/reviews/mine"),
      reviewable: () => request<ReviewableExchange[]>("/reviews/reviewable"),
      subject: (userId: string) => request<ReviewRow[]>(`/reviews/subjects/${userId}`),
      create: (input: { transactionId: string; subjectId: string; rating: number; body: string }) =>
        request<MyReview>("/reviews", { method: "POST", body: JSON.stringify(input) }),
      update: (reviewId: string, input: { rating?: number; body?: string }) =>
        request<MyReview>(`/reviews/${reviewId}`, { method: "PATCH", body: JSON.stringify(input) }),
      report: (reviewId: string, input: { reason: string; details?: string }) =>
        request<unknown>(`/reviews/${reviewId}/report`, { method: "POST", body: JSON.stringify(input) })
    },

    staff: {
      pendingVerifications: () =>
        request<
          Array<{
            id: string
            method: string
            statement?: string | null
            createdAt: string
            user: PublicUserCard
          }>
        >("/passport/staff/verifications"),
      reviewVerification: (recordId: string, input: { status: string; note?: string }) =>
        request<VerificationRecord>(`/passport/staff/verifications/${recordId}`, {
          method: "POST",
          body: JSON.stringify(input)
        }),
      reviewQueue: () =>
        request<
          Array<{
            id: string
            reason: string
            details?: string | null
            createdAt: string
            reporter: PublicUserCard
            review: { id: string; rating: number; body: string; subjectId: string; status: string } | null
          }>
        >("/passport/staff/reviews"),
      hideReview: (reviewId: string, reason: string) =>
        request<unknown>(`/passport/staff/reviews/${reviewId}/hide`, {
          method: "POST",
          body: JSON.stringify({ reason })
        }),
      restoreReview: (reviewId: string, reason: string) =>
        request<unknown>(`/passport/staff/reviews/${reviewId}/restore`, {
          method: "POST",
          body: JSON.stringify({ reason })
        }),
      appeals: () => request<Array<AppealRow & { user: PublicUserCard }>>("/passport/staff/appeals"),
      resolveAppeal: (appealId: string, input: { status: string; resolution?: string }) =>
        request<AppealRow>(`/passport/staff/appeals/${appealId}`, {
          method: "POST",
          body: JSON.stringify(input)
        })
    }
  },
  missions: {
    list: (query: Record<string, string | number | boolean | undefined> = {}) => {
      const search = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== "") search.set(key, String(value))
      }
      const suffix = search.toString()
      return request<MissionPage>(`/missions${suffix ? `?${suffix}` : ""}`)
    },
    detail: (missionId: string) => request<MissionDetail>(`/missions/${missionId}`),
    create: (input: Record<string, unknown>) =>
      request<MissionDetail>("/missions", { method: "POST", body: JSON.stringify(input) }),
    update: (missionId: string, input: Record<string, unknown>) =>
      request<MissionDetail>(`/missions/${missionId}`, {
        method: "PATCH",
        body: JSON.stringify(input)
      }),
    setStatus: (missionId: string, status: string, note?: string) =>
      request<MissionDetail>(`/missions/${missionId}/status`, {
        method: "POST",
        body: JSON.stringify({ status, note })
      }),
    join: (missionId: string) =>
      request<JoinResult>(`/missions/${missionId}/join`, { method: "POST" }),
    leave: (missionId: string) =>
      request<{ missionId: string; status: string }>(`/missions/${missionId}/leave`, {
        method: "POST"
      }),
    checkIn: (missionId: string) =>
      request<{ missionId: string; status: string }>(`/missions/${missionId}/check-in`, {
        method: "POST"
      }),
    mine: (query: Record<string, string | number | boolean | undefined> = {}) =>
      request<MissionPage>(`/missions/organizer?${new URLSearchParams(
        Object.entries(query)
          .filter(([, value]) => value !== undefined && value !== "")
          .map(([key, value]) => [key, String(value)])
      )}`),
    joined: (query: Record<string, string | number | boolean | undefined> = {}) =>
      request<MissionPage>(`/missions/joined?${new URLSearchParams(
        Object.entries(query)
          .filter(([, value]) => value !== undefined && value !== "")
          .map(([key, value]) => [key, String(value)])
      )}`),
    participants: (missionId: string) =>
      request<MissionParticipantRow[]>(`/missions/${missionId}/participants`),
    approve: (missionId: string, participantId: string) =>
      request<unknown>(`/missions/${missionId}/participants/${participantId}/approve`, {
        method: "POST"
      }),
    markAttendance: (missionId: string, participantId: string, asStaff = false) =>
      request<unknown>(
        `/missions/${missionId}/participants/${participantId}/${asStaff ? "attendance-staff" : "attendance"}`,
        { method: "POST" }
      ),
    complete: (missionId: string, asStaff = false) =>
      request<{ verified: number }>(`/missions/${missionId}/${asStaff ? "complete-staff" : "complete"}`, {
        method: "POST"
      }),
    revoke: (missionId: string, participantId: string, reason: string, asStaff = false) =>
      request<unknown>(
        `/missions/${missionId}/participants/${participantId}/revoke${asStaff ? "-staff" : ""}`,
        { method: "POST", body: JSON.stringify({ reason }) }
      ),
    contributions: () => request<ContributionRecord>("/missions/contributions"),
    badgeCatalogue: () =>
      request<CommunityBadgeRow[]>("/missions/badges"),
    report: (missionId: string, reason: string, details?: string) =>
      request<unknown>(`/missions/${missionId}/report`, {
        method: "POST",
        body: JSON.stringify({ reportReason: reason, details })
      }),
    staffQueue: () =>
      request<
        Array<{
          id: string
          targetType: string
          reason: string
          details?: string | null
          createdAt: string
          reporter: PublicUserCard
          mission: {
            id: string
            title: string
            status: string
            confirmedCount: number
            capacity: number
            requiresStaffVerification: boolean
            organizer: PublicUserCard
          } | null
        }>
      >("/missions/staff/queue"),
    staffModerate: (missionId: string, action: "hide" | "restore", note: string) =>
      request<unknown>(`/missions/staff/${missionId}/moderate`, {
        method: "POST",
        body: JSON.stringify({ action, note })
      }),
    requireStaffVerification: (missionId: string, required: boolean) =>
      request<{ missionId: string; requiresStaffVerification: boolean }>(
        `/missions/staff/${missionId}/staff-verification`,
        { method: "POST", body: JSON.stringify({ required }) }
      )
  },

  borrow: {
    listItems: (query: BorrowItemQuery = {}) => {
      const params = new URLSearchParams()
      Object.entries(query).forEach(([key, value]) => {
        if (value === undefined || value === "" || value === null) return
        params.set(key, String(value))
      })
      const text = params.toString()
      return request<BorrowItemPage>(`/borrow/items${text ? `?${text}` : ""}`)
    },
    item: (listingId: string) => request<BorrowableItem>(`/borrow/items/${listingId}`),
    myItems: () => request<BorrowableItem[]>("/borrow/items/mine"),
    createItem: (input: BorrowableItemInput) =>
      request<BorrowableItem>("/borrow/items", { method: "POST", body: JSON.stringify(input) }),
    updateItem: (listingId: string, input: Partial<BorrowableItemInput>) =>
      request<BorrowableItem>(`/borrow/items/${listingId}`, {
        method: "PATCH",
        body: JSON.stringify(input)
      }),
    publish: (listingId: string) =>
      request<BorrowableItem>(`/borrow/items/${listingId}/publish`, { method: "POST" }),
    unpublish: (listingId: string) =>
      request<BorrowableItem>(`/borrow/items/${listingId}/unpublish`, { method: "POST" }),
    archive: (listingId: string) =>
      request<BorrowableItem>(`/borrow/items/${listingId}/archive`, { method: "POST" }),

    availability: (listingId: string) =>
      request<BorrowAvailability>(`/borrow/items/${listingId}/availability`),
    addWindow: (listingId: string, input: { kind: string; startsAt: string; endsAt: string; note?: string }) =>
      request<unknown>(`/borrow/items/${listingId}/availability`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    removeWindow: (listingId: string, windowId: string) =>
      request<unknown>(`/borrow/items/${listingId}/availability/${windowId}`, { method: "DELETE" }),

    listRequests: (query: { scope?: "borrowed" | "lent" | "all"; status?: string; overdueOnly?: boolean } = {}) => {
      const params = new URLSearchParams()
      Object.entries(query).forEach(([key, value]) => {
        if (value === undefined || value === "" || value === null) return
        params.set(key, String(value))
      })
      const text = params.toString()
      return request<BorrowRequest[]>(`/borrow/requests${text ? `?${text}` : ""}`)
    },
    request: (requestId: string) => request<BorrowRequest>(`/borrow/requests/${requestId}`),
    createRequest: (listingId: string, input: BorrowRequestInput) =>
      request<BorrowRequest>(`/borrow/items/${listingId}/requests`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    updateRequest: (requestId: string, input: Partial<BorrowRequestInput>) =>
      request<BorrowRequest>(`/borrow/requests/${requestId}`, {
        method: "PATCH",
        body: JSON.stringify(input)
      }),
    approve: (requestId: string, note?: string) =>
      request<BorrowRequest>(`/borrow/requests/${requestId}/approve`, {
        method: "POST",
        body: JSON.stringify({ note })
      }),
    decline: (requestId: string, note?: string) =>
      request<BorrowRequest>(`/borrow/requests/${requestId}/decline`, {
        method: "POST",
        body: JSON.stringify({ note })
      }),
    cancel: (requestId: string) =>
      request<BorrowRequest>(`/borrow/requests/${requestId}/cancel`, { method: "POST" }),

    schedulePickup: (requestId: string, input: { scheduledAt: string; locationNote?: string }) =>
      request<unknown>(`/borrow/requests/${requestId}/pickup`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    confirmPickup: (requestId: string, input: { condition?: string; notes?: string } = {}) =>
      request<{ completed: boolean; awaiting?: string }>(`/borrow/requests/${requestId}/pickup/confirm`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    cancelPickup: (requestId: string) =>
      request<unknown>(`/borrow/requests/${requestId}/pickup/cancel`, { method: "POST" }),

    requestReturn: (requestId: string, scheduledAt?: string) =>
      request<BorrowRequest>(`/borrow/requests/${requestId}/return`, {
        method: "POST",
        body: JSON.stringify({ scheduledAt })
      }),
    confirmReturn: (requestId: string, input: { condition?: string; notes?: string } = {}) =>
      request<{ completed: boolean; awaiting?: string }>(`/borrow/requests/${requestId}/return/confirm`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    complete: (requestId: string) =>
      request<BorrowRequest>(`/borrow/requests/${requestId}/complete`, { method: "POST" }),
    recordCondition: (requestId: string, input: { phase: string; condition: string; notes?: string }) =>
      request<unknown>(`/borrow/requests/${requestId}/condition`, {
        method: "POST",
        body: JSON.stringify(input)
      }),

    requestExtension: (requestId: string, input: { requestedEndAt: string; reason?: string }) =>
      request<BorrowExtension>(`/borrow/requests/${requestId}/extensions`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    approveExtension: (extensionId: string, note?: string) =>
      request<BorrowExtension>(`/borrow/extensions/${extensionId}/approve`, {
        method: "POST",
        body: JSON.stringify({ note })
      }),
    rejectExtension: (extensionId: string, note?: string) =>
      request<BorrowExtension>(`/borrow/extensions/${extensionId}/reject`, {
        method: "POST",
        body: JSON.stringify({ note })
      }),

    listDisputes: () => request<BorrowDispute[]>("/borrow/disputes"),
    dispute: (disputeId: string) =>
      request<BorrowDispute & { events: Array<{ toStatus: string; createdAt: string }> }>(
        `/borrow/disputes/${disputeId}`
      ),
    openDispute: (requestId: string, input: { reason: string; summary: string }) =>
      request<BorrowDispute>(`/borrow/requests/${requestId}/disputes`, {
        method: "POST",
        body: JSON.stringify(input)
      }),
    listEvidence: (disputeId: string) =>
      request<Array<{ id: string; note?: string | null; contentType: string; createdAt: string; uploadedBy: PublicUserCard }>>(
        `/borrow/disputes/${disputeId}/evidence`
      ),
    uploadEvidence: (disputeId: string, file: File, note?: string) => {
      const form = new FormData()
      form.append("file", file)
      if (note) form.append("note", note)
      return request<unknown>(`/borrow/disputes/${disputeId}/evidence`, { method: "POST", body: form })
    },
    /** The photo itself. The route needs a signed-in reader, so an `<img src>` cannot load it. */
    evidencePhoto: (evidenceId: string) => requestBlob(`/borrow/evidence/${evidenceId}/file`),
    openDisputes: () => request<OpenBorrowDispute[]>("/borrow/disputes/staff"),
    decideDispute: (disputeId: string, status: "RESOLVED" | "CLOSED", resolution: string) =>
      request<BorrowDispute>(`/borrow/disputes/${disputeId}/review`, {
        method: "POST",
        body: JSON.stringify({ status, resolution })
      }),
  },
  notifications: {
    list: (query: { unreadOnly?: boolean; limit?: number; offset?: number } = {}) => {
      const params = new URLSearchParams()
      if (query.unreadOnly) params.set("unreadOnly", "true")
      if (query.limit !== undefined) params.set("limit", String(query.limit))
      if (query.offset !== undefined) params.set("offset", String(query.offset))
      const text = params.toString()
      return request<NotificationPage>(`/notifications${text ? `?${text}` : ""}`)
    },
    unreadCount: () => request<UnreadCounts>("/notifications/unread-count"),
    markRead: (id: string) =>
      request<unknown>(`/notifications/${id}/read`, { method: "PATCH" }),
    markAllRead: () => request<{ updated: number }>("/notifications/read-all", { method: "PATCH" }),
    preferences: () => request<NotificationPreferences>("/notifications/preferences"),
    updatePreferences: (input: Partial<NotificationPreferences>) =>
      request<NotificationPreferences>("/notifications/preferences", {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    savedSearchAlerts: () =>
      request<SavedSearchAlert[]>("/notifications/saved-search-alerts"),
    markSavedSearchAlertRead: (id: string) =>
      request<unknown>(`/notifications/saved-search-alerts/${id}/read`, { method: "PATCH" }),
  },
  /** One search across every kind of post: items, homes, jobs, services and more. */
  search: (query: SearchQueryParams) =>
    request<ApiSearchPage>(
      `/search${queryString({ q: query.q, kinds: query.kinds?.join(","), limit: query.limit, offset: query.offset })}`
    ),
  categories: {
    list: () =>
      request<
        Array<{ id: string; name: string; slug: string; listingCount?: number }>
      >("/categories"),
  },
  requests: {
    setPhoto: (id: string, file: File, onProgress?: (fraction: number) => void) =>
      uploadWithProgress<{ imageKey: string; image: string }>(`/requests/${id}/photo`, file, onProgress),
    removePhoto: (id: string) =>
      request<{ imageKey: null; image: null }>(`/requests/${id}/photo`, { method: "DELETE" }),
    /** Server-side filtering, sorting, and pagination. */
    list: (query: RequestQuery = {}) => {
      const params = new URLSearchParams()
      Object.entries(query).forEach(([key, value]) => {
        if (value === undefined || value === "" || value === null) return
        params.set(key, String(value))
      })
      const text = params.toString()
      return request<RequestPage>(`/requests${text ? `?${text}` : ""}`)
    },
    mine: (query: { status?: string; limit?: number; offset?: number } = {}) => {
      const params = new URLSearchParams()
      Object.entries(query).forEach(([key, value]) => {
        if (value === undefined || value === "" || value === null) return
        params.set(key, String(value))
      })
      const text = params.toString()
      return request<ApiRequestSummary[]>(`/requests/mine${text ? `?${text}` : ""}`)
    },
    get: (id: string) => request<ApiRequestDetail>(`/requests/${id}`),
    statusHistory: (id: string) =>
      request<RequestStatusEvent[]>(`/requests/${id}/status-history`),
    create: (input: NeedRequestInput) =>
      request<ApiRequestSummary>("/requests", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    saveDraft: (input: Partial<NeedRequestInput>) =>
      request<ApiRequestSummary>("/requests/drafts", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    update: (id: string, input: Partial<NeedRequestInput>) =>
      request<ApiRequestSummary>(`/requests/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    /**
     * One endpoint for every legal status move. The API's state machine
     * decides what is allowed, so the client never invents a transition.
     */
    transition: (id: string, status: RequestStatus, note?: string) =>
      request<ApiRequestSummary>(`/requests/${id}/status`, {
        method: "POST",
        body: JSON.stringify({ status, note }),
      }),
    publish: (id: string) => request<ApiRequestSummary>(`/requests/${id}/publish`, { method: "POST" }),
    pause: (id: string) => request<ApiRequestSummary>(`/requests/${id}/pause`, { method: "POST" }),
    resume: (id: string) => request<ApiRequestSummary>(`/requests/${id}/resume`, { method: "POST" }),
    fulfill: (id: string) => request<ApiRequestSummary>(`/requests/${id}/fulfill`, { method: "POST" }),
    cancel: (id: string) => request<ApiRequestSummary>(`/requests/${id}/cancel`, { method: "POST" }),

    /** Ranked, explainable matches for the caller's own request. */
    matches: (id: string, limit = 20) =>
      request<RequestMatch[]>(`/requests/${id}/matches?limit=${limit}`),

    offers: (scope: "received" | "sent" | "all" = "received") =>
      request<ApiScopedOffer[]>(`/requests/offers?scope=${scope}`),
    offersForRequest: (id: string) =>
      request<ApiScopedOffer[]>(`/requests/${id}/offers`),
    getOffer: (offerId: string) => request<ApiScopedOffer>(`/requests/offers/${offerId}`),
    editOffer: (offerId: string, input: Partial<OfferInput>) =>
      request<ApiScopedOffer>(`/requests/offers/${offerId}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    withdrawOffer: (offerId: string) =>
      request<ApiScopedOffer>(`/requests/offers/${offerId}/withdraw`, { method: "POST" }),
    createOffer: (requestId: string, input: OfferInput) =>
      request<ApiScopedOffer>(`/requests/${requestId}/offers`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    counterOffer: (
      offerId: string,
      input: { amountCents?: number; message: string },
    ) =>
      request<ApiScopedOffer>(`/requests/offers/${offerId}/counter`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    /** Pass the amount on screen so a newer counteroffer is never accepted unseen. */
    acceptOffer: (requestId: string, offerId: string, expectedAmountCents: number | null) =>
      request<AcceptOfferResult>(
        `/requests/${requestId}/offers/${offerId}/accept`,
        { method: "POST", body: JSON.stringify({ expectedAmountCents }) },
      ),
    rejectOffer: (requestId: string, offerId: string) =>
      request<ApiScopedOffer>(`/requests/${requestId}/offers/${offerId}/reject`, {
        method: "POST",
      }),
  },
  transactions: {
    list: () => request<ApiTransaction[]>("/transactions"),
    /**
     * A 200 for "COMPLETED" can still mean the other person has to confirm:
     * check `awaitingConfirmation` before calling the exchange finished.
     */
    transition: (
      transactionId: string,
      status: string,
      details: { startsAt?: string; locationNote?: string; note?: string } = {},
    ) =>
      request<{ status: string; awaitingConfirmation?: boolean }>(`/transactions/${transactionId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, ...details }),
      }),
    /** Moves an agreed meetup. Only a scheduled exchange has one to move. */
    reschedule: (transactionId: string, input: { startsAt: string; locationNote?: string }) =>
      request<unknown>(`/transactions/${transactionId}/appointment`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),
    /** Staff only. */
    disputes: () => request<ApiExchangeDispute[]>("/transactions/disputes"),
  },
  reviews: {
    create: (input: ReviewInput) =>
      request<unknown>("/reviews", {
        method: "POST",
        body: JSON.stringify(input),
      }),
  },
  conversations: {
    create: (input: CreateConversationInput) =>
      request<CreateConversationResult>("/conversations", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    list: () => request<ApiConversation[]>("/conversations"),
    /**
     * A page of history, oldest first. `before` is a message id rather than
     * an offset, so a message sent mid-scroll cannot make a later page skip
     * or repeat a row.
     */
    messages: (conversationId: string, options: { limit?: number; before?: string } = {}) => {
      const params = new URLSearchParams()
      if (options.limit !== undefined) params.set("limit", String(options.limit))
      if (options.before) params.set("before", options.before)
      const text = params.toString()
      return request<ApiMessage[]>(
        `/conversations/${conversationId}/messages${text ? `?${text}` : ""}`
      )
    },
    hasMoreMessages: (conversationId: string, before?: string) =>
      request<{ hasMore: boolean }>(
        `/conversations/${conversationId}/messages/more${before ? `?before=${before}` : ""}`
      ),
    send: (conversationId: string, body: string) =>
      request<ApiMessage>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ body }),
      }),
    markRead: (conversationId: string) =>
      request<unknown>(`/conversations/${conversationId}/read`, {
        method: "PATCH",
      }),
  },
  housing: {
    addPhoto: (id: string, file: File, onProgress?: (fraction: number) => void) =>
      uploadWithProgress<PostPhoto[]>(`/housing/${id}/photos`, file, onProgress),
    removePhoto: (id: string, imageId: string) =>
      request<PostPhoto[]>(`/housing/${id}/photos/${imageId}`, { method: "DELETE" }),
    list: (query: HousingQuery = {}) =>
      request<ApiHousing[]>(`/housing${queryString(query)}`),
    create: (input: HousingCreateInput) =>
      request<ApiHousing>("/housing", { method: "POST", body: JSON.stringify(input) }),
    get: (id: string) => request<ApiHousing>(`/housing/${id}`),
    update: (id: string, input: Partial<HousingCreateInput>) =>
      request<ApiHousing>(`/housing/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<unknown>(`/housing/${id}`, { method: "DELETE" }),
    saved: () => request<ApiHousingSave[]>("/housing/saved"),
    toggleSave: (id: string) =>
      request<{ saved: boolean }>(`/housing/${id}/save`, { method: "POST" }),
  },
  jobs: {
    list: (query: JobQuery = {}) => request<ApiJob[]>(`/jobs${queryString(query)}`),
    saved: () => request<ApiJobSave[]>("/jobs/saved"),
    applications: () => request<ApiJobApplication[]>("/jobs/applications"),
    /** The employer's own postings, each with everyone who applied. */
    mine: () => request<ApiEmployerJob[]>("/jobs/mine"),
    apply: (id: string, message?: string) =>
      request<unknown>(`/jobs/${id}/apply`, {
        method: "POST",
        body: JSON.stringify(message ? { message } : {}),
      }),
    toggleSave: (id: string) =>
      request<{ saved: boolean }>(`/jobs/${id}/save`, { method: "POST" }),
    create: (input: JobCreateInput) =>
      request<ApiJob>("/jobs", { method: "POST", body: JSON.stringify(input) }),
    get: (id: string) => request<ApiJob>(`/jobs/${id}`),
    update: (id: string, input: Partial<JobCreateInput>) =>
      request<ApiJob>(`/jobs/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<unknown>(`/jobs/${id}`, { method: "DELETE" }),
  },
  services: {
    setPhoto: (id: string, file: File, onProgress?: (fraction: number) => void) =>
      uploadWithProgress<{ image: string | null }>(`/services/${id}/photo`, file, onProgress),
    removePhoto: (id: string) => request<{ image: null }>(`/services/${id}/photo`, { method: "DELETE" }),
    list: (query: ServiceQuery = {}) =>
      request<ApiServiceListing[]>(`/services${queryString(query)}`),
    categoryCounts: () => request<Record<string, number>>("/services/category-counts"),
    create: (input: ServiceCreateInput) =>
      request<ApiServiceListing>("/services", { method: "POST", body: JSON.stringify(input) }),
    get: (id: string) => request<ApiServiceListing>(`/services/${id}`),
    update: (id: string, input: Partial<ServiceCreateInput>) =>
      request<ApiServiceListing>(`/services/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<unknown>(`/services/${id}`, { method: "DELETE" }),
    saved: () => request<ApiServiceSave[]>("/services/saved"),
    toggleSave: (id: string) =>
      request<{ saved: boolean }>(`/services/${id}/save`, { method: "POST" }),
    requestQuote: (id: string, input: ServiceQuoteInput) =>
      request<ApiServiceQuote>(`/services/${id}/quotes`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    /** Quote requests the member sent. */
    myQuotes: () => request<ApiMyServiceQuote[]>("/services/quotes/mine"),
    /** The member's own services, each with the quote requests it received. */
    mine: () => request<ApiProviderService[]>("/services/mine"),
    acceptQuote: (quoteId: string, priceCents?: number) =>
      request<ApiServiceQuote>(`/services/quotes/${quoteId}/accept`, {
        method: "POST",
        body: JSON.stringify(priceCents === undefined ? {} : { priceCents }),
      }),
    declineQuote: (quoteId: string) =>
      request<ApiServiceQuote>(`/services/quotes/${quoteId}/decline`, { method: "POST" }),
  },
  community: {
    summary: () => request<CommunitySummary>("/community/summary"),
    posts: (query: CommunityPostQuery = {}) =>
      request<ApiCommunityPost[]>(`/community/posts${queryString(query)}`),
    post: (id: string) => request<ApiCommunityPost>(`/community/posts/${id}`),
    updatePost: (id: string, input: Partial<CommunityPostInput>) =>
      request<ApiCommunityPost>(`/community/posts/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    removePost: (id: string) => request<unknown>(`/community/posts/${id}`, { method: "DELETE" }),
    /** The reaction the member left on each post. */
    myReactions: () =>
      request<Array<{ postId: string; emoji: "👍" | "❤️" | "😮" }>>("/community/reactions/mine"),
    comments: (id: string) =>
      request<ApiCommunityComment[]>(`/community/posts/${id}/comments`),
    comment: (id: string, body: string) =>
      request<ApiCommunityComment>(`/community/posts/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body }),
      }),
    createPost: (input: CommunityPostInput) =>
      request<ApiCommunityPost>("/community/posts", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    react: (id: string, emoji: "👍" | "❤️" | "😮") =>
      request<ApiCommunityPost>(`/community/posts/${id}/reactions`, {
        method: "POST",
        body: JSON.stringify({ emoji }),
      }),
    events: (page: { limit?: number; offset?: number } = {}) =>
      request<ApiCommunityEvent[]>(`/community/events${queryString(page)}`),
    createEvent: (input: CommunityEventInput) =>
      request<ApiCommunityEvent>("/community/events", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    event: (id: string) => request<ApiCommunityEvent>(`/community/events/${id}`),
    updateEvent: (id: string, input: Partial<CommunityEventInput>) =>
      request<ApiCommunityEvent>(`/community/events/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    removeEvent: (id: string) => request<unknown>(`/community/events/${id}`, { method: "DELETE" }),
    /** Ids of the events the member said they are going to. */
    attending: () => request<string[]>("/community/events/attending"),
    rsvp: (id: string) =>
      request<{ attending: boolean; attendingCount: number }>(
        `/community/events/${id}/rsvp`,
        { method: "POST" },
      ),
    lostFound: (page: { limit?: number; offset?: number } = {}) =>
      request<ApiLostFound[]>(`/community/lost-found${queryString(page)}`),
    createLostFound: (input: LostFoundInput) =>
      request<ApiLostFound>("/community/lost-found", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    updateLostFound: (id: string, input: Partial<LostFoundInput>) =>
      request<ApiLostFound>(`/community/lost-found/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    removeLostFound: (id: string) => request<unknown>(`/community/lost-found/${id}`, { method: "DELETE" }),
    giveaways: (page: { limit?: number; offset?: number } = {}) =>
      request<ApiGiveaway[]>(`/community/giveaways${queryString(page)}`),
    myGiveaways: () => request<ApiMyGiveaway[]>("/community/giveaways/mine"),
    myClaims: () => request<ApiClaimedGiveaway[]>("/community/giveaways/claimed"),
    createGiveaway: (input: GiveawayInput) =>
      request<ApiGiveaway>("/community/giveaways", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    updateGiveaway: (id: string, input: Partial<GiveawayInput>) =>
      request<ApiGiveaway>(`/community/giveaways/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    removeGiveaway: (id: string) => request<unknown>(`/community/giveaways/${id}`, { method: "DELETE" }),
    claim: (id: string) =>
      request<{ claimed: boolean; giveaway: ApiGiveaway; conversationId?: string | null }>(
        `/community/giveaways/${id}/claim`,
        { method: "POST" },
      ),
  },
}
