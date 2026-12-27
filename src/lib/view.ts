import { mediaUrl } from "../api/base-url"
import type { Listing } from "../data"
import { HOME_CITY } from "./neighborhoods"
import type {
  ApiCounterOffer,
  ApiListing,
  ApiOfferDetail,
  ApiRequestDetail,
  ApiScopedOffer,
  ApiTransaction,
  PublicUserCard,
} from "../api/types"

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string | null | undefined) {
  return Boolean(value && UUID.test(value))
}

export function mediaSrc(image: string | undefined, unsplashParams: string) {
  if (!image) return null
  if (/^(https?:\/)?\//i.test(image)) return mediaUrl(image)
  return `https://images.unsplash.com/${image}?${unsplashParams}`
}

/** Where an uploaded photo is served, from the key the API stored it under. */
export function uploadedPhotoSrc(objectKey: string | null | undefined) {
  return objectKey ? mediaUrl(`/api/v1/media/${objectKey}`) : null
}

/** A borrowable item's photo: an upload by its key, or a stock photo by its id. */
export function borrowPhotoSrc(objectKey: string, unsplashParams = "w=600&h=400&fit=crop&auto=format") {
  return objectKey.startsWith("listings/") ? (uploadedPhotoSrc(objectKey) ?? "") : (mediaSrc(objectKey, unsplashParams) ?? "")
}

/** An uploaded photo has a `url`; one that is only a stock photo id does not. */
function displayableImage(image: { url?: string; objectKey?: string }) {
  if (image.url) return mediaUrl(image.url)
  return image.objectKey && /^(https?:\/\/|photo-)/i.test(image.objectKey) ? image.objectKey : ""
}

/** "1.2 mi", or nothing when either end has no known place. */
export function distanceLabel(miles: number | null | undefined) {
  if (miles == null) return ""
  return miles < 0.5 ? "under 1 mi" : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`
}

export function memberSince(iso: string | null | undefined) {
  if (!iso) return "recently"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "recently"
  return date.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

export function relativeTime(iso: string | undefined) {
  if (!iso) return "Recently"
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return "Recently"
  const minutes = Math.round((Date.now() - then) / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

export function dollars(cents: number) {
  return (cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })
}

export function personName(user: PublicUserCard | null | undefined, fallback = "Neighbor") {
  const profile = user?.profile
  const named = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ")
  return profile?.displayName || named || profile?.firstName || fallback
}

export function firstName(user: PublicUserCard | null | undefined) {
  return user?.profile?.firstName || personName(user).split(" ")[0] || "Neighbor"
}

const CONDITION_LABELS: Record<string, string> = {
  new: "New",
  like_new: "Like New",
  good: "Good",
  fair: "Fair",
  for_parts: "For Parts",
}

/** Stored conditions, with the wording a member reads. */
export const CONDITIONS = Object.entries(CONDITION_LABELS).map(([value, label]) => ({ value, label }))

export function conditionLabel(value: string | null | undefined) {
  return value ? CONDITION_LABELS[value] ?? value : ""
}

export function listingFromApi(listing: ApiListing, saved = false): Listing {
  const sellerName = personName(
    listing.seller
      ? {
          id: listing.seller.id,
          profile: listing.seller.profile,
        }
      : null,
  )
  return {
    id: listing.id,
    title: listing.title,
    price: listing.priceCents == null ? null : listing.priceCents / 100,
    isFree: listing.priceCents === 0,
    condition: conditionLabel(listing.condition),
    category: listing.category?.name ?? "Marketplace",
    categoryId: listing.categoryId ?? listing.category?.id,
    neighborhood: listing.neighborhood || listing.city || HOME_CITY,
    city: listing.city ?? "",
    postedAt: relativeTime(listing.createdAt),
    images:
      listing.images
        ?.map(displayableImage)
        .filter(Boolean) ?? [],
    description: listing.description,
    seller: {
      id: listing.seller?.id ?? "unknown",
      name: sellerName,
      avatar: "",
      rating: listing.seller?.rating ?? 0,
      reviews: listing.seller?.reviewCount ?? 0,
      verified: listing.seller?.emailVerified === true,
      memberSince: "",
      neighborhood:
        listing.seller?.profile?.neighborhood ?? "",
    },
    saved,
    savedCount: listing.savedCount ?? 0,
    distanceMiles: listing.distanceMiles ?? null,
    pickupAvailable: listing.pickupAvailable ?? false,
    deliveryAvailable: listing.deliveryAvailable ?? false,
    shippingAvailable: listing.shippingAvailable ?? false,
  }
}

/** What an exchange is about, whether it began as a request or a listing. */
export function exchangeTitle(transaction: ApiTransaction | null | undefined) {
  return transaction?.offer?.request.title ?? transaction?.listingOffer?.listing.title
}

export function exchangeAmount(transaction: ApiTransaction | null | undefined) {
  return transaction?.offer?.amountCents ?? transaction?.listingOffer?.amountCents ?? null
}

export type OfferRow = {
  requestId: string
  requestTitle: string
  budgetCents: number | null
  offerId: string
  status: string
  amountCents: number | null
  message: string
  createdAt: string
  counterOffers?: ApiCounterOffer[]
  offerer: PublicUserCard
  requester: PublicUserCard
  imageUrl: string | null
}

export function requestDetailsFromOffers(offers: ApiScopedOffer[]): ApiRequestDetail[] {
  const byRequest = new Map<string, ApiRequestDetail>()
  for (const offer of offers) {
    const detail: ApiOfferDetail = {
      id: offer.id,
      requestId: offer.request.id,
      amountCents: offer.amountCents,
      message: offer.message,
      status: offer.status,
      createdAt: offer.createdAt,
      offerer: offer.offerer,
      items: offer.items,
      counterOffers: offer.counterOffers,
    }
    const existing = byRequest.get(offer.request.id)
    if (existing) {
      existing.offers.push(detail)
      continue
    }
    byRequest.set(offer.request.id, { ...offer.request, offers: [detail] })
  }
  return [...byRequest.values()]
}

export function offerRowsForUser(
  details: ApiRequestDetail[],
  userId: string,
): OfferRow[] {
  const rows: OfferRow[] = []
  for (const request of details) {
    for (const offer of request.offers) {
      const received = request.requester.id === userId
      const sent = offer.offerer.id === userId
      if (!received && !sent) continue
      rows.push({
        requestId: request.id,
        requestTitle: request.title,
        budgetCents: request.budgetCents ?? null,
        offerId: offer.id,
        status: offer.status,
        amountCents: offer.amountCents ?? null,
        message: offer.message,
        createdAt: offer.createdAt,
        counterOffers: offer.counterOffers ?? [],
        offerer: offer.offerer,
        requester: request.requester,
        imageUrl: null,
      })
    }
  }
  return rows
}

export function offerBadge(status: string): {
  variant: "green" | "amber" | "coral"
  label: string
} {
  if (status === "ACCEPTED") return { variant: "green", label: "Accepted" }
  if (status === "COUNTERED") return { variant: "amber", label: "Countered" }
  if (status === "PENDING") return { variant: "amber", label: "Pending" }
  if (status === "WITHDRAWN") return { variant: "coral", label: "Withdrawn" }
  if (status === "EXPIRED") return { variant: "coral", label: "Expired" }
  return { variant: "coral", label: "Rejected" }
}

export function matchesOfferChip(
  row: OfferRow,
  chip: string,
  userId: string,
) {
  if (chip === "Accepted") return row.status === "ACCEPTED"
  if (chip === "Declined")
    return row.status === "REJECTED" || row.status === "WITHDRAWN"
  const open = row.status === "PENDING" || row.status === "COUNTERED"
  if (chip === "Sent") return open && row.offerer.id === userId
  return open && row.requester.id === userId
}

export function transactionStepIndex(status: string | undefined) {
  switch (status) {
    case "SCHEDULED":
      return 2
    case "IN_PROGRESS":
      return 3
    case "COMPLETED":
      return 4
    case "ACCEPTED":
      return 1
    default:
      return 0
  }
}

/** A listing without a price is not free: the seller simply left it out. */
export function priceLabel(listing: { price: number | null; isFree: boolean }) {
  if (listing.isFree) return "Free"
  return listing.price == null ? "Ask for price" : `$${listing.price.toLocaleString()}`
}
