/**
 * A search that can be linked to.
 *
 * Every entry point into Explore (the header box, the landing page, a
 * category tile, a saved search) hands over the same few fields, and they
 * travel in the address bar so a refresh or a shared link keeps them.
 */
export interface ExploreSearch {
  query?: string
  /** Category name, resolved to an id once the category list is loaded. */
  category?: string
  categoryId?: string
  neighborhood?: string
  condition?: string
  minPrice?: string
  maxPrice?: string
  free?: boolean
  delivery?: boolean
  /** Only sellers who confirmed their email. */
  confirmed?: boolean
  /** Lowest average rating, such as "4". */
  rating?: string
}

const TEXT_KEYS = [
  ["query", "q"],
  ["category", "category"],
  ["categoryId", "categoryId"],
  ["neighborhood", "neighborhood"],
  ["condition", "condition"],
  ["minPrice", "min"],
  ["maxPrice", "max"],
  ["rating", "rating"],
] as const

/** Query string without the leading "?". Empty when there is nothing to carry. */
export function exploreSearchString(search: ExploreSearch): string {
  const params = new URLSearchParams()
  for (const [field, key] of TEXT_KEYS) {
    const value = search[field]?.trim()
    if (value) params.set(key, value)
  }
  if (search.free) params.set("free", "1")
  if (search.delivery) params.set("delivery", "1")
  if (search.confirmed) params.set("confirmed", "1")
  return params.toString()
}

export function parseExploreSearch(text: string | null | undefined): ExploreSearch {
  const params = new URLSearchParams(text ?? "")
  const search: ExploreSearch = {}
  for (const [field, key] of TEXT_KEYS) {
    const value = params.get(key)?.trim()
    if (value) search[field] = value
  }
  if (params.get("free") === "1") search.free = true
  if (params.get("delivery") === "1") search.delivery = true
  if (params.get("confirmed") === "1") search.confirmed = true
  return search
}

/** Rebuilds a link from the filters stored with a saved search. */
export function savedSearchString(query: string, filters: Record<string, unknown>): string {
  const text = (key: string) => (typeof filters[key] === "string" ? (filters[key] as string) : undefined)
  const dollars = (key: string) =>
    typeof filters[key] === "number" ? String((filters[key] as number) / 100) : undefined
  const free = filters.maxPriceCents === 0
  return exploreSearchString({
    query,
    categoryId: text("categoryId"),
    neighborhood: text("neighborhood"),
    condition: text("condition"),
    minPrice: dollars("minPriceCents"),
    maxPrice: free ? undefined : dollars("maxPriceCents"),
    free,
    delivery: filters.deliveryAvailable === true,
  })
}
