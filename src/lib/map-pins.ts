/** Painted-map centroids. Pins never use listing or profile coordinates. */
export const PAINTED_NEIGHBORHOODS = [
  { name: "Inman Park", x: 55, y: 40 },
  { name: "Decatur", x: 72, y: 35 },
  { name: "Midtown", x: 42, y: 32 },
  { name: "Buckhead", x: 35, y: 18 },
  { name: "Grant Park", x: 58, y: 55 },
  { name: "East ATL", x: 68, y: 58 },
  { name: "Westside", x: 22, y: 42 },
  { name: "Ponce City Market Area", x: 47, y: 42 },
  { name: "Little Five Points", x: 62, y: 46 },
  { name: "Candler Park", x: 65, y: 39 },
] as const

const ALIASES: Record<string, string> = {
  "east atlanta": "East ATL",
  "east atlanta village": "East ATL",
}

function hash(value: string) {
  let h = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function centroid(neighborhood: string | null | undefined, city: string | null | undefined) {
  const raw = (neighborhood ?? "").trim().toLowerCase()
  const aliased = (ALIASES[raw] ?? raw).toLowerCase()
  const match = PAINTED_NEIGHBORHOODS.find((entry) => entry.name.toLowerCase() === aliased)
  if (match) return { x: match.x, y: match.y }
  const key = `${raw}|${(city ?? "").trim().toLowerCase()}`
  return {
    x: 15 + (hash(key) % 70),
    y: 15 + (hash(`${key}#y`) % 65),
  }
}

export function isPaintedNeighborhood(name: string | null | undefined) {
  const raw = (name ?? "").trim().toLowerCase()
  if (!raw) return false
  const aliased = (ALIASES[raw] ?? raw).toLowerCase()
  return PAINTED_NEIGHBORHOODS.some((entry) => entry.name.toLowerCase() === aliased)
}

/** Percent position on the painted map. Offset comes from the listing id, not from lat/long. */
export function pinPosition(listing: {
  id: string
  neighborhood?: string | null
  city?: string | null
}) {
  const base = centroid(listing.neighborhood, listing.city)
  const jitter = hash(listing.id)
  const dx = (jitter % 9) - 4
  const dy = ((jitter >>> 8) % 9) - 4
  return {
    x: clamp(base.x + dx, 8, 92),
    y: clamp(base.y + dy, 8, 92),
  }
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Room for the widest usual price, with a gap to the next pin. */
const PIN = { width: 80, height: 42 }
/** How far a pin may move from its neighborhood before the map would mislead. */
const REACH = { x: 0.16, y: 0.2 }

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/**
 * Moves pins apart so that each one can be seen and pressed. Earlier pins keep
 * their place. A pin with no free spot near its neighborhood is left out, and
 * the caller says how many there are. `blocked` is what already covers the map.
 */
export function spreadPins<T extends { x: number; y: number }>(
  pins: T[],
  size: { width: number; height: number },
  blocked: Box[],
): T[] {
  const taken = [...blocked]
  // A pin's point is the middle of its bottom edge.
  const boxAt = (x: number, y: number): Box => ({ left: x - PIN.width / 2, right: x + PIN.width / 2, top: y - PIN.height, bottom: y })
  const fits = (box: Box) =>
    box.left >= 0 && box.top >= 0 && box.right <= size.width && box.bottom <= size.height && !taken.some(other => overlaps(box, other))

  const steps: Array<{ dx: number; dy: number }> = []
  for (let dx = -size.width * REACH.x; dx <= size.width * REACH.x; dx += PIN.width / 4) {
    for (let dy = -size.height * REACH.y; dy <= size.height * REACH.y; dy += PIN.height / 3) steps.push({ dx, dy })
  }
  steps.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy))
  steps.unshift({ dx: 0, dy: 0 })

  return pins.flatMap(pin => {
    const x = (pin.x / 100) * size.width
    const y = (pin.y / 100) * size.height
    const step = steps.find(({ dx, dy }) => fits(boxAt(x + dx, y + dy)))
    if (!step) return []
    taken.push(boxAt(x + step.dx, y + step.dy))
    return [{ ...pin, x: ((x + step.dx) / size.width) * 100, y: ((y + step.dy) / size.height) * 100 }]
  })
}
