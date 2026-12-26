export interface Seller {
  id: string
  name: string
  avatar: string
  rating: number
  reviews: number
  verified: boolean
  memberSince: string
  neighborhood: string
}

export interface Listing {
  id: string
  title: string
  price: number | null
  isFree: boolean
  condition: string
  category: string
  categoryId?: string
  neighborhood: string
  city: string
  postedAt: string
  images: string[]
  description: string
  seller: Seller
  saved: boolean
  /** How many members saved it. */
  savedCount: number
  /** From the reader's own neighborhood, when both ends are known. */
  distanceMiles: number | null
  pickupAvailable: boolean
  deliveryAvailable: boolean
  shippingAvailable: boolean
}
