import type {
  ApiCommunityEvent,
  ApiCommunityPost,
  ApiGiveaway,
  ApiHousing,
  ApiJob,
  ApiLostFound,
  ApiServiceListing,
} from "../api/types"
import { optionalNumber } from "./ratings"
import { personName, relativeTime } from "./view"

/** The service categories the API accepts. */
export const SERVICE_CATEGORIES = [
  "Cleaning",
  "Moving",
  "Tutoring",
  "Repair",
  "Photography",
  "Lawn Care",
  "Tech Help",
  "Fitness",
  "Design",
  "Cooking",
] as const

export interface HousingCard {
  id: string
  title: string
  type: string
  listingType: "rent" | "sale"
  price: number
  priceUnit: string
  beds: number
  baths: number
  sqft: number
  neighborhood: string
  available: string
  lease: string
  pets: boolean
  furnished: boolean
  utilities: string
  images: string[]
  verified: boolean
  seller: {
    avatar: string
    name: string
    verified: boolean
    rating: number | null
    reviews: number | null
  }
  ownerId: string
  distanceMiles: number | null
}

export interface JobCard {
  ownerId: string
  id: string
  title: string
  company: string
  logo: string
  type: string
  level: string
  salary: string
  location: string
  remote: string
  posted: string
  deadline: string
  /** False once the "Apply by" day has passed. */
  applicationsOpen: boolean
  verified: boolean
  tags: string[]
  description: string
  responsibilities: string[]
}

export interface ServiceCard {
  id: string
  title: string
  description: string
  provider: string
  avatar: string
  providerName: string
  /** Email or identity verification from the payload. Never inferred. */
  providerVerified: boolean
  rating: number | null
  reviews: number | null
  startingPrice: number
  location: string
  backgroundCheck: boolean
  availability: string
  tags: string[]
  image: string
  ownerId: string
}

/**
 * Avatar tick only for a verification signal the API actually sent.
 * A background check, rating, or review count is not that signal.
 */
export function serviceProviderVerified(row: ApiServiceListing): boolean {
  return row.owner.emailVerified === true || row.owner.idVerified === true
}

export interface CommunityPostCard {
  id: string
  type: string
  title: string
  body: string
  neighborhood: string
  reactions: { like: number; love: number; wow: number }
  replies: number
  postedAt: string
  author: {
    avatar: string
    name: string
    verified: boolean
    neighborhood: string
  }
}

export interface CommunityEventCard {
  id: string
  title: string
  date: string
  time: string
  attending: number
  neighborhood: string
  description: string
  image: string
}

export interface LostFoundCard {
  id: string
  type: string
  item: string
  neighborhood: string
  posted: string
  contact: string
  authorId: string
  image: string
}

export interface GiveawayCard {
  id: string
  item: string
  neighborhood: string
  time: string
  claimed: boolean
  poster: { avatar: string; name: string; verified: boolean }
}

export function dollarsFromCents(cents: number) {
  return cents / 100
}

export function housingCard(
  row: ApiHousing & {
    rating?: number | null
    reviewCount?: number | null
    owner: ApiHousing["owner"] & { rating?: number | null; reviewCount?: number | null }
  },
): HousingCard {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    listingType: row.listingType === "sale" ? "sale" : "rent",
    price: dollarsFromCents(row.priceCents),
    priceUnit: row.priceUnit ?? "",
    beds: row.beds,
    baths: row.baths,
    sqft: row.sqft,
    neighborhood: row.neighborhood,
    available: row.available || "soon",
    lease: row.lease || "N/A",
    pets: row.pets,
    furnished: row.furnished,
    utilities: row.utilities || "N/A",
    // An uploaded photo comes with the path it is served at; a stock photo is an id.
    images: row.images.map((image) => image.url || image.objectKey || "").filter(Boolean),
    verified: row.verified,
    ownerId: row.owner.id,
    distanceMiles: row.distanceMiles ?? null,
    seller: {
      avatar: "",
      name: personName(row.owner),
      verified: false,
      rating: optionalNumber(row.rating ?? row.owner.rating),
      reviews: optionalNumber(row.reviewCount ?? row.owner.reviewCount),
    },
  }
}

/** Shows a stored YYYY-MM-DD "Apply by" day as a date people read; leaves other text alone. */
export function applyByLabel(deadline: string | null | undefined) {
  const text = (deadline ?? "").trim()
  if (!text) return "Rolling"
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!iso) return text
  const day = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
  return day.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

export function jobCard(row: ApiJob): JobCard {
  return {
    ownerId: row.owner.id,
    id: row.id,
    title: row.title,
    company: row.company,
    logo: row.logo || "",
    type: row.type,
    level: row.level,
    salary: row.salary,
    location: row.location,
    remote: row.remote,
    posted: relativeTime(row.createdAt),
    deadline: applyByLabel(row.deadline),
    applicationsOpen: row.applicationsOpen !== false,
    verified: row.verified,
    tags: row.tags ?? [],
    description: row.description,
    responsibilities: row.responsibilities ?? [],
  }
}

export function serviceCard(row: ApiServiceListing): ServiceCard {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    provider: row.businessName,
    avatar: "",
    providerName: personName(row.owner, row.businessName),
    providerVerified: serviceProviderVerified(row),
    rating: optionalNumber(row.rating),
    reviews: optionalNumber(row.reviewCount),
    startingPrice: dollarsFromCents(row.startingPriceCents),
    location: row.location,
    backgroundCheck: row.backgroundCheck,
    availability: row.availability,
    tags: row.tags ?? [],
    image: row.image || "",
    ownerId: row.owner.id,
  }
}

export function communityPostCard(row: ApiCommunityPost): CommunityPostCard {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    neighborhood: row.neighborhood,
    reactions: {
      like: row.reactions?.like ?? 0,
      love: row.reactions?.love ?? 0,
      wow: row.reactions?.wow ?? 0,
    },
    replies: row.replies ?? 0,
    postedAt: relativeTime(row.createdAt),
    author: {
      avatar: "",
      name: personName(row.author),
      verified: false,
      neighborhood: row.author.profile?.neighborhood || row.neighborhood,
    },
  }
}

export function communityEventCard(row: ApiCommunityEvent): CommunityEventCard {
  return {
    id: row.id,
    title: row.title,
    date: row.dateLabel,
    time: row.timeLabel,
    attending: row.attending,
    neighborhood: row.neighborhood,
    description: row.description ?? "",
    image: row.image || "",
  }
}

export function lostFoundCard(row: ApiLostFound): LostFoundCard {
  return {
    id: row.id,
    type: row.type,
    item: row.item,
    neighborhood: row.neighborhood,
    posted: relativeTime(row.createdAt),
    contact: personName(row.author),
    authorId: row.author.id,
    image: row.image || "",
  }
}

export function giveawayCard(row: ApiGiveaway): GiveawayCard {
  return {
    id: row.id,
    item: row.item,
    neighborhood: row.neighborhood,
    time: relativeTime(row.createdAt),
    claimed: row.claimed,
    poster: {
      avatar: "",
      name: personName(row.author),
      verified: false,
    },
  }
}
