import { useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import { EmptyState, Icon, LoadState, SaveButton } from "../../components/ui"
import { useSaved } from "../../lib/saved"
import { mediaSrc } from "../../lib/view"

export type SavedPostKind = "housing" | "service" | "job"

interface Row {
  id: string
  title: string
  detail: string
  price: string
  image?: string | null
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString()}`

const KINDS: Record<
  SavedPostKind,
  { plural: string; page: "housing" | "services" | "jobs"; browse: string; load: () => Promise<Row[]> }
> = {
  housing: {
    plural: "homes",
    page: "housing",
    browse: "Browse homes",
    load: () =>
      api.housing.saved().then(rows =>
        rows.map(({ housing }) => ({
          id: housing.id,
          title: housing.title,
          detail: `${housing.neighborhood} · ${housing.beds === 0 ? "Studio" : `${housing.beds} bd`} · ${housing.baths} ba`,
          price: `${dollars(housing.priceCents)}${housing.priceUnit ?? ""}`,
          image: housing.images[0]?.objectKey,
        })),
      ),
  },
  service: {
    plural: "services",
    page: "services",
    browse: "Browse services",
    load: () =>
      api.services.saved().then(rows =>
        rows.map(({ service }) => ({
          id: service.id,
          title: service.title,
          detail: `${service.businessName} · ${service.location}`,
          price: `from ${dollars(service.startingPriceCents)}`,
          image: service.image,
        })),
      ),
  },
  job: {
    plural: "jobs",
    page: "jobs",
    browse: "Browse jobs",
    load: () =>
      api.jobs.saved().then(rows =>
        rows.map(({ job }) => ({
          id: job.id,
          title: job.title,
          detail: `${job.company} · ${job.location} · ${job.type}`,
          price: job.salary,
          image: job.logo,
        })),
      ),
  },
}

/** Saved homes, services or jobs. Unsaving one takes it off this list. */
export default function SavedPosts({
  kind,
  onNavigate,
}: {
  kind: SavedPostKind
  onNavigate: (page: "housing" | "services" | "jobs", id?: string) => void
}) {
  const { plural, page, browse, load } = KINDS[kind]
  const saves = useSaved(kind)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    load()
      .then(next => {
        if (active) setRows(next)
      })
      .catch((cause: unknown) => {
        if (active) setError(readStatus(cause, `Saved ${plural} could not be loaded.`))
      })
    return () => {
      active = false
    }
  }, [load, plural])

  if (error) return <LoadState error={error} loadingLabel="" />
  if (!rows) return <LoadState loading loadingLabel={`Loading saved ${plural}…`} />
  const shown = saves.ready ? rows.filter(row => saves.has(row.id)) : rows
  if (shown.length === 0) {
    return (
      <EmptyState
        title={`No saved ${plural} yet`}
        description="Tap the save button on one and it will be kept here."
        action={() => onNavigate(page)}
        actionLabel={browse}
        icon={<Icon name="heart" size={24} />}
      />
    )
  }
  return (
    <ul className="space-y-3">
      {shown.map(row => {
        const photo = mediaSrc(row.image ?? undefined, "w=160&h=160&fit=crop&auto=format")
        return (
          <li key={row.id} className="relative flex gap-4 rounded-2xl border border-[#E8E6DF] bg-white p-4">
            <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-xl bg-[#F5F4EF]">
              {photo && <img src={photo} alt="" className="h-full w-full object-cover" />}
            </div>
            <div className="min-w-0 flex-1 pr-10">
              <button
                type="button"
                onClick={() => onNavigate(page, `open=${row.id}`)}
                className="min-h-6 text-left text-sm font-semibold text-[#1B2A4A] hover:underline"
              >
                {row.title}
              </button>
              <p className="mt-0.5 text-xs text-[#5C6E8A]">{row.detail}</p>
              <p className="mt-1 text-sm font-bold text-[#1B2A4A]">{row.price}</p>
            </div>
            <SaveButton
              kind={kind}
              id={row.id}
              name={row.title}
              fallback
              className="absolute right-3 top-3 h-9 w-9 bg-[#F5F4EF]"
            />
          </li>
        )
      })}
    </ul>
  )
}
