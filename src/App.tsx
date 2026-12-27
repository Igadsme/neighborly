import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import ConfirmEmailNotice from "./components/ConfirmEmailNotice"
import Navigation from "./components/Navigation"
import { Alert, secondaryButton } from "./components/account-ui"
import { LiveRegion, RouteFallback, SkipLink } from "./components/a11y"
import { api, ApiError, onSessionExpired, readStatus } from "./api/client"
import { onSessionChangedElsewhere } from "./api/session"
import type { ApiRequestSummary, CurrentUser } from "./api/types"
import { unreadConversations } from "./lib/activity"
import { resetSaved } from "./lib/saved"
import {
  bootFromLocation,
  parsePath,
  pathFor,
  resetRememberedAccountToken,
  type ParsedRoute,
} from "./lib/paths"

/*
 * Route-level code splitting.
 *
 * These screens were previously imported eagerly, so the first paint shipped
 * every feature of the product at once. Each page is now its own chunk and is
 * fetched the first time it is opened. `Landing` is the one exception: it is
 * the first thing a signed-out visitor sees, so bundling it eagerly keeps the
 * entry chunk meaningful rather than deferring the only visible screen.
 */
import Landing from "./pages/Landing"

const Onboarding = lazy(() => import("./pages/Onboarding"))
const HomeFeed = lazy(() => import("./pages/HomeFeed"))
const Explore = lazy(() => import("./pages/Explore"))
const Categories = lazy(() => import("./pages/Categories"))
const MapDiscovery = lazy(() => import("./pages/MapDiscovery"))
const ListingDetail = lazy(() => import("./pages/ListingDetail"))
const CreateListing = lazy(() => import("./pages/CreateListing"))
const Messages = lazy(() => import("./pages/Messages"))
const SavedItems = lazy(() => import("./pages/SavedItems"))
const Profile = lazy(() => import("./pages/Profile"))
const Dashboard = lazy(() => import("./pages/Dashboard"))
const Housing = lazy(() => import("./pages/Housing"))
const Services = lazy(() => import("./pages/Services"))
const Jobs = lazy(() => import("./pages/Jobs"))
const Community = lazy(() => import("./pages/Community"))
const AccountSettings = lazy(() => import("./pages/account/AccountSettings"))
const ForgotPassword = lazy(() => import("./pages/account/ForgotPassword"))
const ResetPassword = lazy(() => import("./pages/account/ResetPassword"))
const VerifyEmail = lazy(() => import("./pages/account/VerifyEmail"))
const CreateListingFlow = lazy(() => import("./pages/marketplace/CreateListingFlow"))
const MyListings = lazy(() => import("./pages/marketplace/MyListings"))
const BorrowDetail = lazy(() => import("./pages/borrow/BorrowDetail"))
const BorrowItemForm = lazy(() => import("./pages/borrow/BorrowItemForm"))
const BorrowItemScreen = lazy(() => import("./pages/borrow/BorrowItemScreen"))
const BorrowLists = lazy(() => import("./pages/borrow/BorrowLists"))
const BorrowMarketplace = lazy(() => import("./pages/borrow/BorrowMarketplace"))
const DisputeCenter = lazy(() => import("./pages/borrow/DisputeCenter"))
const MyRequests = lazy(() => import("./pages/requests/MyRequests"))
const RequestDetail = lazy(() => import("./pages/requests/RequestDetail"))
const RequestFeed = lazy(() => import("./pages/requests/RequestFeed"))
const RequestForm = lazy(() => import("./pages/requests/RequestForm"))
const CommunityModeration = lazy(() => import("./pages/missions/CommunityModeration"))
const Contributions = lazy(() => import("./pages/missions/Contributions"))
const MissionDetailPage = lazy(() => import("./pages/missions/MissionDetailPage"))
const MissionEditor = lazy(() => import("./pages/missions/MissionEditor"))
const MissionFeed = lazy(() => import("./pages/missions/MissionFeed"))
const MissionManage = lazy(() => import("./pages/missions/MissionManage"))
const PassportEdit = lazy(() => import("./pages/passport/PassportEdit"))
const PassportSettings = lazy(() => import("./pages/passport/PassportSettings"))
const PassportView = lazy(() => import("./pages/passport/PassportView"))
const StaffQueue = lazy(() => import("./pages/passport/StaffQueue"))
const ReportQueue = lazy(() => import("./pages/safety/ReportQueue"))
const ExchangeDisputes = lazy(() => import("./pages/safety/ExchangeDisputes"))
const BetaInvites = lazy(() => import("./pages/staff/BetaInvites"))
const Terms = lazy(() => import("./pages/legal/Terms"))
const Privacy = lazy(() => import("./pages/legal/Privacy"))
const Unsubscribe = lazy(() => import("./pages/notifications/Unsubscribe"))
const Applicants = lazy(() => import("./pages/jobs/Applicants"))
const Quotes = lazy(() => import("./pages/services/Quotes"))
const NotificationCenter = lazy(() => import("./pages/notifications/NotificationCenter"))
const NotificationPreferencesScreen = lazy(
  () => import("./pages/notifications/NotificationPreferencesScreen"),
)
const SavedSearches = lazy(() => import("./pages/notifications/SavedSearches"))

type Page =
  | "landing"
  | "onboarding"
  | "home"
  | "explore"
  | "categories"
  | "map"
  | "listing"
  | "create"
  | "messages"
  | "saved"
  | "profile"
  | "dashboard"
  | "housing"
  | "services"
  | "jobs"
  | "community"
  | "account"
  | "forgot-password"
  | "reset-password"
  | "verify-email"
  | "my-listings"
  | "create-marketplace"
  | "requests"
  | "my-requests"
  | "passport"
  | "passport-me"
  | "passport-settings"
  | "passport-edit"
  | "passport-privacy"
  | "missions"
  | "mission-detail"
  | "mission-create"
  | "mission-edit"
  | "mission-manage"
  | "mission-contributions"
  | "community-moderation"
  | "report-queue"
  | "staff-queue"
  | "exchange-disputes"
  | "beta-invites"
  | "terms"
  | "privacy"
  | "unsubscribe"
  | "job-applicants"
  | "service-quotes"
  | "borrow"
  | "borrow-item"
  | "borrow-create"
  | "borrow-edit"
  | "borrow-detail"
  | "borrow-lent"
  | "borrow-dispute"
  | "notifications"
  | "notification-preferences"
  | "saved-searches"
  | "request-create"
  | "request-edit"
  | "request-detail"
  | "not-found"

/**
 * Loads the request being edited. Kept out of App so the edit screen only
 * fetches when that route is actually opened.
 */
function EditRequestRoute({
  requestId,
  viewerId,
  categories,
  onNavigate,
}: {
  requestId: string | null
  viewerId: string | null
  categories: Array<{ id: string; name: string }>
  onNavigate: (page: string, id?: string) => void
}) {
  const [request, setRequest] = useState<ApiRequestSummary | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!requestId) return
    api.requests
      .get(requestId)
      .then(row => setRequest(row as unknown as ApiRequestSummary))
      .catch(cause => setError(readStatus(cause, "That request could not be loaded.")))
  }, [requestId])

  if (error) {
    return (
      <main className="mx-auto w-full max-w-2xl px-6 py-16 space-y-4">
        <Alert tone="error">{error}</Alert>
        <button
          type="button"
          className="rounded-xl border border-[#D8DED8] px-4 py-2 text-sm"
          onClick={() => onNavigate("my-requests")}
        >
          Back to my requests
        </button>
      </main>
    )
  }
  if (!request || !viewerId) {
    return (
      <main className="mx-auto w-full max-w-2xl px-6 py-16">
        <Alert tone="info">Loading request…</Alert>
      </main>
    )
  }
  // Any neighbor can read a request, so ownership has to be checked here
  // before showing a form whose save the API would refuse.
  if (request.requester?.id !== viewerId) {
    return (
      <main className="mx-auto w-full max-w-2xl px-6 py-16 space-y-4">
        <Alert tone="error">Only the person who posted this request can edit it.</Alert>
        <button
          type="button"
          className={secondaryButton()}
          onClick={() => onNavigate("request-detail", request.id)}
        >
          View request
        </button>
      </main>
    )
  }
  return (
    <RequestForm
      existing={request}
      categories={categories}
      onNavigate={onNavigate}
      onDone={updated => onNavigate("request-detail", updated.id)}
    />
  )
}

/**
 * Loads the item being edited. Split out so the edit screen only fetches
 * when that route is actually opened.
 */
function EditBorrowItemRoute({
  listingId,
  categories,
  onNavigate,
}: {
  listingId: string | null
  categories: Array<{ id: string; name: string }>
  onNavigate: (page: string, id?: string) => void
}) {
  const [item, setItem] = useState<import("./api/types").BorrowableItem | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!listingId) return
    api.borrow
      .item(listingId)
      .then(setItem)
      .catch(cause => setError(readStatus(cause, "That item could not be loaded.")))
  }, [listingId])

  if (error) {
    return (
      <main className="mx-auto w-full max-w-2xl px-6 py-16 space-y-4">
        <Alert tone="error">{error}</Alert>
        <button type="button" className={secondaryButton()} onClick={() => onNavigate("borrow-lent")}>
          Back to my items
        </button>
      </main>
    )
  }
  if (!item) {
    return (
      <main className="mx-auto w-full max-w-2xl px-6 py-16">
        <Alert tone="info">Loading item…</Alert>
      </main>
    )
  }
  return (
    <BorrowItemForm
      existing={item}
      categories={categories}
      onNavigate={onNavigate}
      onDone={saved => onNavigate("borrow-item", saved.id)}
    />
  )
}

/**
 * Resolves the signed-in member's own passport id, so the profile route can
 * be linked to without the caller having to know their own id.
 */
function OwnPassportRoute({
  viewerId,
  onNavigate
}: {
  viewerId: string | null
  onNavigate: (page: string, id?: string) => void
}) {
  const [userId, setUserId] = useState<string | null>(null)
  useEffect(() => {
    if (viewerId) setUserId(viewerId)
    else void api.auth.me().then(me => setUserId(me.id)).catch(() => undefined)
  }, [viewerId])
  if (!userId) {
    return (
      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <Alert tone="info">Loading your passport…</Alert>
      </main>
    )
  }
  return <PassportView userId={userId} viewerId={userId} onNavigate={onNavigate} />
}

/**
 * Pages a signed-out visitor can use. Every other page needs an account, and
 * a signed-out visitor who opens one is asked to sign in, never shown an
 * empty page. Listing them once, rather than excluding pages from the sign-in
 * prompt one by one, is what stops a new page from rendering blank.
 */
const PUBLIC_PAGES = new Set<Page>([
  "landing",
  "onboarding",
  "forgot-password",
  "reset-password",
  "verify-email",
  "terms",
  "privacy",
  "unsubscribe",
  "not-found",
  "missions",
  "mission-detail",
  "passport",
])

export function needsSignIn(page: string, signedIn: boolean) {
  return !signedIn && !PUBLIC_PAGES.has(page as Page)
}

/**
 * The page a signed-out visitor asked for, kept for the moment they finish
 * signing in or signing up. Session storage keeps it through a reload, and
 * only for this tab.
 */
const RETURN_KEY = "neighborly.returnTo"

function rememberReturn(path: string) {
  try {
    window.sessionStorage.setItem(RETURN_KEY, path)
  } catch {
    // Storage can be unavailable in a private window. The visitor then lands
    // on the home page after signing in, as before.
  }
}

function takeReturn(): string | null {
  try {
    const path = window.sessionStorage.getItem(RETURN_KEY)
    window.sessionStorage.removeItem(RETURN_KEY)
    // Only an in-app path is followed, so nothing stored can send the
    // visitor to another site.
    return path && path.startsWith("/") && !path.startsWith("//") ? path : null
  } catch {
    return null
  }
}

/** Whether the server refused the session, rather than being out of reach. */
function sessionRejected(cause: unknown) {
  return cause instanceof ApiError && [401, 403, 404].includes(cause.status)
}

function readBoot() {
  const next = bootFromLocation(window.location.pathname, window.location.search)
  if (next.replaceWith) {
    window.history.replaceState({ neighborly: next.replaceWith }, "", next.replaceWith)
  }
  return next
}

export default function App() {
  const [boot] = useState(readBoot)
  const [page, setPage] = useState<Page>(boot.route.page as Page)
  const [listingId, setListingId] = useState<string | null>(boot.route.listingId)
  const [conversationId, setConversationId] = useState<string | null>(boot.route.conversationId)
  const [profileUserId, setProfileUserId] = useState<string | null>(boot.route.profileUserId)
  const [requestId, setRequestId] = useState<string | null>(boot.route.requestId)
  const [disputeId, setDisputeId] = useState<string | null>(boot.route.disputeId)
  const [passportUserId, setPassportUserId] = useState<string | null>(boot.route.passportUserId)
  const [missionId, setMissionId] = useState<string | null>(boot.route.missionId)
  const [routeQuery, setRouteQuery] = useState<string | null>(boot.route.query)
  const [isSignedIn, setIsSignedIn] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)
  const [viewerId, setViewerId] = useState<string | null>(null)
  /** Set only while the member still has to confirm this address. */
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null)
  const [unreadMessages, setUnreadMessages] = useState(0)
  const [notice, setNotice] = useState("")
  /** Opens the sign-in dialog when the landing page shows. */
  const [signInRequested, setSignInRequested] = useState(false)
  // Single-use deep-link tokens. They are read from the URL once, handed
  // to the relevant screen, and stripped from the address bar so they are
  // not left in history or in a shared link.
  const [accountToken, setAccountToken] = useState<string | null>(boot.token)
  // Marketplace screens need the category list and a place to land after a
  // successful create, so they are loaded once here rather than per screen.
  const [categories, setCategories] = useState<Array<{ id: string; name: string; slug: string }>>([])

  const applyRoute = useCallback((next: ParsedRoute) => {
    setPage(next.page as Page)
    setListingId(next.listingId)
    setConversationId(next.conversationId)
    setProfileUserId(next.profileUserId)
    setRequestId(next.requestId)
    setDisputeId(next.disputeId)
    setPassportUserId(next.passportUserId)
    setMissionId(next.missionId)
    setRouteQuery(next.query)
  }, [])

  const navigate = useCallback((p: string, id?: string) => {
    if (p !== "verify-email" && p !== "reset-password") resetRememberedAccountToken()
    const path = pathFor(p, id)
    if (path) {
      window.history.pushState({ neighborly: path }, "", path)
      applyRoute(parsePath(path))
    } else {
      // A page name with no path keeps the previous in-memory behavior.
      setPage(p as Page)
    }
    window.scrollTo({ top: 0, behavior: "instant" })
  }, [applyRoute])

  const signIn = (next?: string, id?: string) => {
    resetSaved()
    setIsSignedIn(true)
    const chosen = next && next !== "landing" && next !== "onboarding" && next !== "home" ? next : null
    const returnTo = takeReturn()
    if (!chosen && returnTo) {
      window.history.pushState({ neighborly: returnTo }, "", returnTo)
      applyRoute(parsePath(returnTo))
      window.scrollTo({ top: 0, behavior: "instant" })
      return
    }
    navigate(chosen ?? "home", id)
  }

  /** Sends a signed-out visitor to sign in or sign up, and back here after. */
  const askToSignIn = (mode: "sign-in" | "sign-up") => {
    rememberReturn(window.location.pathname + window.location.search)
    if (mode === "sign-up") {
      navigate("onboarding")
      return
    }
    setSignInRequested(true)
    navigate("landing")
  }

  const applyAccount = useCallback((me: CurrentUser) => {
    setViewerId(me.id)
    setUnconfirmedEmail(me.emailVerifiedAt ? null : me.email)
  }, [])

  const signOut = () => {
    void api.auth.signOut()
    resetSaved()
    setViewerId(null)
    setUnreadMessages(0)
    setIsSignedIn(false)
    navigate("landing")
  }

  useEffect(() => {
    api.categories
      .list()
      .then(rows => setCategories(rows))
      .catch(() => setCategories([]))
  }, [])

  useEffect(() => {
    const onPop = () => {
      const next = bootFromLocation(window.location.pathname, window.location.search)
      if (next.replaceWith) {
        window.history.replaceState({ neighborly: next.replaceWith }, "", next.replaceWith)
      }
      applyRoute(next.route)
      setAccountToken(next.token)
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [applyRoute])

  useEffect(() => {
    const ended = () => {
      resetSaved()
      setViewerId(null)
      setUnreadMessages(0)
      setIsSignedIn(false)
      navigate("landing")
    }
    // A refresh that fails ends the session wherever the user happens to be.
    const stopExpired = onSessionExpired(ended)
    // Everything on screen belongs to the previous person, so start over.
    const stopElsewhere = onSessionChangedElsewhere(change => (change === "ended" ? ended() : window.location.reload()))
    return () => {
      stopExpired()
      stopElsewhere()
    }
  }, [navigate])

  useEffect(() => {
    if (!unconfirmedEmail) return
    // The link usually opens in another tab, so look again on the way back.
    const check = () => void api.auth.me().then(applyAccount).catch(() => undefined)
    window.addEventListener("focus", check)
    return () => window.removeEventListener("focus", check)
  }, [unconfirmedEmail, applyAccount])

  useEffect(() => {
    if (!api.auth.hasSession()) {
      setAuthLoading(false)
      return
    }
    let cancelled = false
    api.auth
      .me()
      .then((me) => {
        if (cancelled) return
        applyAccount(me)
        setIsSignedIn(true)
        setPage((current) => {
          if (current !== "landing") return current
          const path = pathFor("home")!
          window.history.replaceState({ neighborly: path }, "", path)
          return "home"
        })
      })
      .catch((cause) => {
        if (cancelled) return
        // A dropped connection is not a reason to end the session.
        if (sessionRejected(cause)) void api.auth.signOut()
        setViewerId(null)
        setIsSignedIn(false)
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [applyAccount])

  useEffect(() => {
    if (!isSignedIn || viewerId) return
    let cancelled = false
    api.auth
      .me()
      .then((me) => {
        if (!cancelled) applyAccount(me)
      })
      .catch((cause) => {
        if (cancelled) return
        if (sessionRejected(cause)) void api.auth.signOut()
        setViewerId(null)
        setUnreadMessages(0)
        setIsSignedIn(false)
      })
    return () => {
      cancelled = true
    }
  }, [isSignedIn, viewerId, applyAccount])

  useEffect(() => {
    if (!isSignedIn || !viewerId) {
      setUnreadMessages(0)
      return
    }
    let cancelled = false
    api.conversations
      .list()
      .then((conversations) => {
        if (!cancelled) {
          setUnreadMessages(unreadConversations(conversations, viewerId))
        }
      })
      .catch(() => {
        if (!cancelled) setUnreadMessages(0)
      })
    return () => {
      cancelled = true
    }
  }, [isSignedIn, viewerId, page])

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#FAFAF7] flex items-center justify-center text-[#5C6E8A]">
        Loading Neighborly...
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#FAFAF7]">
      <SkipLink />
      {/* Navigation (shown when signed in, except on onboarding) */}
      {isSignedIn && page !== "onboarding" && (
        <Navigation
          currentPage={page}
          onNavigate={navigate}
          unreadMessages={unreadMessages}
          onSignOut={signOut}
          onNavigateRoute={navigate}
        />
      )}

      {/* Page content */}
      {/*
        The main landmark carries the id the skip link targets. `tabIndex={-1}`
        lets it receive focus programmatically, which is how the skip link
        actually moves a keyboard user past the navigation.
      */}
      <main id="main-content" tabIndex={-1} className="focus:outline-none">
        <Suspense fallback={<RouteFallback />}>
        {/*
          The notice is confirmed visually and announced politely, so a member
          using a screen reader learns that their listing, request or item was
          created rather than only seeing a silent layout change.
        */}
        <LiveRegion message={notice} />
        {notice && (
          <div role="status" className="mx-auto max-w-4xl px-6 pt-4">
            <div className="rounded-xl border border-[#B9D8C7] bg-[#EEF6F1] px-4 py-3 text-sm text-[#1E4A36]">
              {notice}
              <button
                type="button"
                className="ml-3 underline"
                onClick={() => setNotice("")}
                aria-label="Dismiss message"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        {isSignedIn && viewerId && unconfirmedEmail && page !== "onboarding" && page !== "verify-email" && (
          <ConfirmEmailNotice email={unconfirmedEmail} />
        )}
        {page === "landing" && (
          <Landing
            onNavigate={navigate}
            onSignIn={signIn}
            openSignIn={signInRequested}
            onSignInShown={() => setSignInRequested(false)}
          />
        )}

        {page === "forgot-password" && (
          <ForgotPassword
            onBack={() => navigate(api.auth.hasSession() ? "home" : "landing")}
            onSubmitted={(email) => window.setTimeout(() => setAccountToken(email), 0)}
          />
        )}

        {page === "reset-password" && (
          <ResetPassword
            token={accountToken}
            onDone={() => {
              setAccountToken(null)
              navigate("landing")
            }}
          />
        )}

        {page === "verify-email" && (
          <VerifyEmail
            token={accountToken}
            onDone={() => {
              setAccountToken(null)
              if (api.auth.hasSession()) void api.auth.me().then(applyAccount).catch(() => undefined)
              navigate(api.auth.hasSession() ? "home" : "landing")
            }}
          />
        )}

        {page === "requests" && isSignedIn && <RequestFeed onNavigate={navigate} />}

        {page === "my-requests" && isSignedIn && <MyRequests onNavigate={navigate} />}

        {page === "request-create" && isSignedIn && (
          <RequestForm
            categories={categories}
            onNavigate={navigate}
            onDone={created => {
              setNotice(`"${created.title}" was posted.`)
              navigate("request-detail", created.id)
            }}
          />
        )}

        {page === "request-edit" && isSignedIn && (
          <EditRequestRoute
            requestId={requestId}
            viewerId={viewerId}
            categories={categories}
            onNavigate={navigate}
          />
        )}

        {page === "request-detail" && isSignedIn && (
          <RequestDetail requestId={requestId ?? ""} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "notifications" && isSignedIn && (
          <NotificationCenter onNavigate={navigate} />
        )}

        {page === "notification-preferences" && isSignedIn && (
          <NotificationPreferencesScreen onNavigate={navigate} />
        )}

        {page === "saved-searches" && isSignedIn && (
          <SavedSearches onNavigate={navigate} />
        )}

        {page === "missions" && (
          <MissionFeed onNavigate={navigate} canOrganize={isSignedIn} />
        )}

        {page === "mission-detail" && missionId && (
          <MissionDetailPage missionId={missionId} onNavigate={navigate} />
        )}

        {page === "mission-create" && isSignedIn && (
          <MissionEditor onNavigate={navigate} />
        )}

        {page === "mission-edit" && isSignedIn && (
          <MissionEditor missionId={missionId} onNavigate={navigate} />
        )}

        {page === "mission-manage" && isSignedIn && missionId && (
          <MissionManage missionId={missionId} onNavigate={navigate} />
        )}

        {page === "mission-contributions" && isSignedIn && (
          <Contributions onNavigate={navigate} />
        )}

        {page === "community-moderation" && isSignedIn && (
          <CommunityModeration onNavigate={navigate} />
        )}

        {page === "passport" && passportUserId && (
          <PassportView userId={passportUserId} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "passport-me" && isSignedIn && (
          <OwnPassportRoute viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "passport-settings" && isSignedIn && (
          <PassportSettings key="settings" onNavigate={navigate} />
        )}

        {page === "passport-privacy" && isSignedIn && (
          <PassportSettings key="privacy" initialTab="privacy" onNavigate={navigate} />
        )}

        {page === "passport-edit" && isSignedIn && <PassportEdit onNavigate={navigate} />}

        {page === "staff-queue" && isSignedIn && <StaffQueue onNavigate={navigate} />}

        {page === "report-queue" && isSignedIn && <ReportQueue onNavigate={navigate} />}

        {page === "exchange-disputes" && isSignedIn && <ExchangeDisputes onNavigate={navigate} />}

        {page === "beta-invites" && isSignedIn && <BetaInvites />}

        {page === "terms" && <Terms />}

        {page === "privacy" && <Privacy />}

        {page === "unsubscribe" && <Unsubscribe key={routeQuery ?? ""} query={routeQuery} onNavigate={navigate} />}

        {page === "job-applicants" && isSignedIn && <Applicants onNavigate={navigate} />}

        {page === "service-quotes" && isSignedIn && <Quotes onNavigate={navigate} />}

        {page === "borrow" && isSignedIn && <BorrowMarketplace onNavigate={navigate} />}

        {page === "borrow-lent" && isSignedIn && <BorrowLists onNavigate={navigate} />}

        {page === "borrow-item" && isSignedIn && (
          <BorrowItemScreen listingId={requestId ?? ""} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "borrow-create" && isSignedIn && (
          <BorrowItemForm
            categories={categories}
            onNavigate={navigate}
            onDone={created => {
              setNotice(`"${created.title}" is listed for borrowing.`)
              navigate("borrow-item", created.id)
            }}
          />
        )}

        {page === "borrow-edit" && isSignedIn && (
          <EditBorrowItemRoute
            listingId={requestId}
            categories={categories}
            onNavigate={navigate}
          />
        )}

        {page === "borrow-detail" && isSignedIn && (
          <BorrowDetail requestId={requestId ?? ""} onNavigate={navigate} />
        )}

        {page === "borrow-dispute" && isSignedIn && (
          <DisputeCenter disputeId={disputeId ?? undefined} onNavigate={navigate} />
        )}

        {page === "my-listings" && isSignedIn && (
          <MyListings onNavigate={navigate} />
        )}

        {page === "create-marketplace" && isSignedIn && (
          <CreateListingFlow
            key={routeQuery ?? ""}
            initialDomain={new URLSearchParams(routeQuery ?? "").get("type")}
            categories={categories}
            initialCategoryId={categories[0]?.id}
            onNavigate={navigate}
            onDone={(created, domain, note) => {
              setNotice(note ? `"${created.title}" was created. ${note}` : `"${created.title}" was created.`)
              // Homes, jobs and services are not listings, so a listing page
              // for one of them would not be found.
              if (domain === "marketplace") navigate("listing", created.id)
              else navigate(domain, `open=${created.id}`)
            }}
          />
        )}

        {page === "account" && isSignedIn && (
          <AccountSettings onSignedOut={signOut} />
        )}

        {page === "onboarding" && <Onboarding onComplete={signIn} />}

        {page === "home" && isSignedIn && (
          <HomeFeed onNavigate={navigate} />
        )}

        {page === "explore" && isSignedIn && (
          <Explore key={routeQuery ?? ""} search={routeQuery} onNavigate={navigate} />
        )}

        {page === "categories" && isSignedIn && (
          <Categories onNavigate={navigate} />
        )}

        {page === "map" && isSignedIn && (
          <MapDiscovery onNavigate={navigate} />
        )}

        {page === "listing" && isSignedIn && (
          <ListingDetail listingId={listingId} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "create" && isSignedIn && (
          <CreateListing onNavigate={navigate} />
        )}

        {page === "messages" && isSignedIn && (
          <Messages
            conversationId={conversationId}
            onNavigate={navigate}
          />
        )}

        {page === "saved" && isSignedIn && (
          <SavedItems onNavigate={navigate} />
        )}

        {page === "profile" && isSignedIn && (
          <Profile userId={profileUserId} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "dashboard" && isSignedIn && (
          <Dashboard onNavigate={navigate} />
        )}

        {page === "housing" && isSignedIn && (
          <Housing key={routeQuery ?? ""} query={routeQuery} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "services" && isSignedIn && (
          <Services key={routeQuery ?? ""} query={routeQuery} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "jobs" && isSignedIn && <Jobs key={routeQuery ?? ""} query={routeQuery} viewerId={viewerId} onNavigate={navigate} />}

        {page === "community" && isSignedIn && (
          <Community key={routeQuery ?? ""} query={routeQuery} viewerId={viewerId} onNavigate={navigate} />
        )}

        {page === "not-found" && (
          <div className="min-h-screen flex items-center justify-center">
            <div className="text-center">
              <div className="text-5xl mb-4">🏡</div>
              <h1 className="font-display text-2xl font-semibold text-[#1B2A4A] mb-2">
                Page not found
              </h1>
              <p className="text-[#5C6E8A] mb-6">
                That address is not part of Neighborly.
              </p>
              <button
                type="button"
                onClick={() => navigate(isSignedIn ? "home" : "landing")}
                className="bg-[#2D6A4F] text-white px-6 py-3 rounded-xl font-semibold hover:bg-[#1B4332] transition-colors"
              >
                Go home
              </button>
            </div>
          </div>
        )}

        {/* A signed-out visitor on a page that needs an account. */}
        {needsSignIn(page, isSignedIn) && (
          <div className="min-h-screen flex items-center justify-center px-6">
            <div className="text-center">
              <div className="text-5xl mb-4" aria-hidden="true">🏡</div>
              <h1 className="font-display text-2xl font-semibold text-[#1B2A4A] mb-2">
                Sign in to continue
              </h1>
              <p className="text-[#5C6E8A] mb-6">
                You need a Neighborly account for this page. You will come back here after you sign in.
              </p>
              <div className="flex flex-wrap gap-3 justify-center">
                <button
                  type="button"
                  onClick={() => askToSignIn("sign-in")}
                  className="bg-[#2D6A4F] text-white px-6 py-3 rounded-xl font-semibold hover:bg-[#1B4332] transition-colors"
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => askToSignIn("sign-up")}
                  className="border border-[#E8E6DF] px-6 py-3 rounded-xl font-semibold text-[#1B2A4A] hover:bg-[#F5F4EF] transition-colors"
                >
                  Create an account
                </button>
              </div>
            </div>
          </div>
        )}
        </Suspense>
      </main>
    </div>
  )
}
