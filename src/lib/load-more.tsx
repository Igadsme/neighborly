import { useCallback, useEffect, useRef, useState, type DependencyList } from "react"
import { readStatus } from "../api/client"

/**
 * One page of a list. Endpoints that report a total pass it so the screen can
 * say "showing 24 of 141"; endpoints that return a bare array leave it out, and
 * a short page is then the sign that the list has ended.
 */
export interface LoadedPage<T> {
  items: T[]
  total?: number
}

export interface LoadMoreState<T> {
  items: T[]
  setItems: (update: (items: T[]) => T[]) => void
  /** Every match on the server, when the endpoint says. */
  total: number | null
  loading: boolean
  loadingMore: boolean
  error: string
  hasMore: boolean
  loadMore: () => void
}

/**
 * Loads the first page whenever `deps` change and appends the next page on
 * request, so a long list can always be read to the end instead of stopping
 * silently at the first 100 rows.
 */
export function useLoadMore<T>(
  load: (offset: number, limit: number) => Promise<LoadedPage<T>>,
  deps: DependencyList,
  options: { pageSize?: number; enabled?: boolean; errorMessage?: string } = {}
): LoadMoreState<T> {
  const pageSize = options.pageSize ?? 24
  const enabled = options.enabled ?? true
  const errorMessage = options.errorMessage ?? "This list could not be loaded."
  const [items, setItemsState] = useState<T[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState("")
  const [hasMore, setHasMore] = useState(false)
  // Bumped on every new first page, so a slow "show more" from an older
  // search never lands in the new list.
  const generation = useRef(0)
  const loadRef = useRef(load)
  loadRef.current = load

  const finish = (page: LoadedPage<T>, loadedSoFar: number) => {
    const count = loadedSoFar + page.items.length
    if (typeof page.total === "number") {
      setTotal(page.total)
      setHasMore(count < page.total && page.items.length > 0)
    } else {
      setTotal(null)
      setHasMore(page.items.length >= pageSize)
    }
  }

  useEffect(() => {
    if (!enabled) return
    const mine = ++generation.current
    setLoading(true)
    setError("")
    loadRef.current(0, pageSize)
      .then(page => {
        if (generation.current !== mine) return
        setItemsState(page.items)
        finish(page, 0)
      })
      .catch((cause: unknown) => {
        if (generation.current !== mine) return
        setItemsState([])
        setHasMore(false)
        setError(readStatus(cause, errorMessage))
      })
      .finally(() => {
        if (generation.current === mine) setLoading(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, pageSize, ...deps])

  const loadMore = useCallback(() => {
    if (loadingMore) return
    const mine = generation.current
    const offset = items.length
    setLoadingMore(true)
    setError("")
    loadRef.current(offset, pageSize)
      .then(page => {
        if (generation.current !== mine) return
        // A post can move between pages while the member reads; skip repeats.
        setItemsState(current => {
          const seen = new Set(current.map(item => (item as { id?: unknown }).id))
          return [...current, ...page.items.filter(item => !seen.has((item as { id?: unknown }).id))]
        })
        finish(page, offset)
      })
      .catch((cause: unknown) => {
        if (generation.current === mine) setError(readStatus(cause, errorMessage))
      })
      .finally(() => {
        if (generation.current === mine) setLoadingMore(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, loadingMore, pageSize, errorMessage])

  const setItems = useCallback((update: (items: T[]) => T[]) => setItemsState(update), [])

  return { items, setItems, total, loading, loadingMore, error, hasMore, loadMore }
}

/** The button under a list that has more to show. Renders nothing at the end. */
export function ShowMore({
  state,
  label = "Show more",
  className = "",
}: {
  state: Pick<LoadMoreState<unknown>, "hasMore" | "loadingMore" | "loadMore" | "items" | "total" | "loading">
  label?: string
  className?: string
}) {
  if (state.loading || !state.hasMore) return null
  return (
    <div className={`mt-6 flex flex-col items-center gap-2 ${className}`}>
      {typeof state.total === "number" && (
        <p className="text-xs text-[#5C6E8A]">
          Showing {state.items.length} of {state.total}
        </p>
      )}
      <button
        type="button"
        onClick={state.loadMore}
        disabled={state.loadingMore}
        className="min-h-11 rounded-xl border border-[#E8E6DF] bg-white px-5 text-sm font-semibold text-[#1B2A4A] hover:border-[#2D6A4F] disabled:opacity-60"
      >
        {state.loadingMore ? "Loading…" : label}
      </button>
    </div>
  )
}
