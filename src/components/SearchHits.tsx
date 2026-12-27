import type { ApiSearchHit, SearchKind } from "../api/types"
import { relativeTime } from "../lib/view"

/** What each kind of post is called on screen. */
export const KIND_LABELS: Record<SearchKind, { one: string; many: string }> = {
  listing: { one: "Item for sale", many: "Items for sale" },
  borrow: { one: "To borrow", many: "Things to borrow" },
  housing: { one: "Home", many: "Homes" },
  job: { one: "Job", many: "Jobs" },
  service: { one: "Service", many: "Services" },
  request: { one: "Request", many: "Requests" },
  post: { one: "Community post", many: "Community posts" },
  event: { one: "Event", many: "Events" },
  lost_found: { one: "Lost & found", many: "Lost & found" },
  giveaway: { one: "Giveaway", many: "Giveaways" },
  mission: { one: "Mission", many: "Missions" },
}

/** Where a search result opens: the page and the id or query that page takes. */
export function hitLink(hit: Pick<ApiSearchHit, "kind" | "id">): { page: string; id: string } {
  const open = `open=${encodeURIComponent(hit.id)}`
  switch (hit.kind) {
    case "listing":
      return { page: "listing", id: hit.id }
    case "borrow":
      return { page: "borrow-item", id: hit.id }
    case "housing":
      return { page: "housing", id: open }
    case "job":
      return { page: "jobs", id: open }
    case "service":
      return { page: "services", id: open }
    case "request":
      return { page: "request-detail", id: hit.id }
    case "post":
      return { page: "community", id: open }
    case "event":
      return { page: "community", id: `tab=events&${open}` }
    case "lost_found":
      return { page: "community", id: `tab=lost_found&${open}` }
    case "giveaway":
      return { page: "community", id: `tab=giveaways&${open}` }
    case "mission":
      return { page: "mission-detail", id: hit.id }
  }
}

function price(hit: ApiSearchHit) {
  if (hit.priceCents === null) return null
  if (hit.priceCents === 0) return "Free"
  const dollars = hit.priceCents / 100
  const text = `$${dollars.toLocaleString("en-US", { maximumFractionDigits: dollars % 1 === 0 ? 0 : 2, minimumFractionDigits: dollars % 1 === 0 ? 0 : 2 })}`
  return hit.kind === "housing" ? `${text}/mo` : hit.kind === "service" ? `From ${text}` : text
}

export function SearchHitList({
  hits,
  onOpen,
}: {
  hits: ApiSearchHit[]
  onOpen: (page: string, id: string) => void
}) {
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {hits.map(hit => {
        const link = hitLink(hit)
        const amount = price(hit)
        return (
          <li key={`${hit.kind}:${hit.id}`}>
            <button
              type="button"
              onClick={() => onOpen(link.page, link.id)}
              className="h-full w-full rounded-2xl border border-[#E8E6DF] bg-white p-4 text-left transition-colors hover:border-[#2D6A4F]/40"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="rounded-md bg-[#F0FBF3] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#2D6A4F]">
                  {KIND_LABELS[hit.kind].one}
                </span>
                {amount && <span className="text-sm font-bold text-[#1B2A4A]">{amount}</span>}
              </div>
              <p className="mt-2 font-semibold text-[#1B2A4A]">{hit.title}</p>
              {hit.snippet && <p className="mt-1 line-clamp-2 text-sm text-[#5C6E8A]">{hit.snippet}</p>}
              <p className="mt-2 text-xs text-[#5C6E8A]">
                {[hit.neighborhood ?? hit.city, relativeTime(hit.createdAt)].filter(Boolean).join(" · ")}
              </p>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
