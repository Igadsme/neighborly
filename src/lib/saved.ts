import { useEffect, useSyncExternalStore } from "react"
import { api } from "../api/client"

/**
 * What the signed-in member has saved or follows, shared by every screen.
 *
 * A heart is drawn in many places, and pressing it toggles on the server. A
 * card that guesses "not saved" would therefore remove an item the member had
 * already kept, so every heart reads this one list instead.
 */
export type SavedKind = "listing" | "housing" | "service" | "job" | "neighbor"

const LOADERS: Record<SavedKind, () => Promise<string[]>> = {
  listing: () => api.listings.favorites().then(rows => rows.map(row => row.listing.id)),
  housing: () => api.housing.saved().then(rows => rows.map(row => row.housing.id)),
  service: () => api.services.saved().then(rows => rows.map(row => row.service.id)),
  job: () => api.jobs.saved().then(rows => rows.map(row => row.job.id)),
  neighbor: () => api.users.following().then(rows => rows.map(row => row.person.id)),
}

const TOGGLES: Record<SavedKind, (id: string, on: boolean) => Promise<boolean>> = {
  listing: id => api.listings.toggleFavorite(id).then(result => result.saved),
  housing: id => api.housing.toggleSave(id).then(result => result.saved),
  service: id => api.services.toggleSave(id).then(result => result.saved),
  job: id => api.jobs.toggleSave(id).then(result => result.saved),
  neighbor: (id, on) => (on ? api.users.follow(id) : api.users.unfollow(id)).then(result => result.following),
}

/** `null` until the list has loaded, or when it could not be. */
const lists = new Map<SavedKind, ReadonlySet<string>>()
const loading = new Set<SavedKind>()
const listeners = new Set<() => void>()
/** Changes on sign-in and sign-out, so a slow answer for one member never lands on the next. */
let session = 0

function announce() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function put(kind: SavedKind, id: string, on: boolean) {
  const next = new Set(lists.get(kind))
  if (on) next.add(id)
  else next.delete(id)
  lists.set(kind, next)
  announce()
}

function load(kind: SavedKind) {
  if (lists.has(kind) || loading.has(kind)) return
  const startedIn = session
  loading.add(kind)
  Promise.resolve()
    .then(() => (api.auth.hasSession() ? LOADERS[kind]() : null))
    .then(ids => {
      if (ids && startedIn === session) lists.set(kind, new Set(ids))
    })
    .catch(() => undefined)
    .finally(() => {
      if (startedIn !== session) return
      loading.delete(kind)
      announce()
    })
}

/** Forgets everything. Called whenever the signed-in member changes. */
export function resetSaved() {
  session += 1
  lists.clear()
  loading.clear()
  announce()
}

export interface Saved {
  /** False until the list is known, and then again if it could not be loaded. */
  ready: boolean
  ids: ReadonlySet<string>
  has: (id: string) => boolean
  /** Shows the change at once and puts it back if the server refuses. */
  toggle: (id: string) => Promise<boolean>
}

const NONE: ReadonlySet<string> = new Set()

export function useSaved(kind: SavedKind): Saved {
  const list = useSyncExternalStore(subscribe, () => lists.get(kind))
  useEffect(() => load(kind), [kind])
  const ids = list ?? NONE
  return {
    ready: list !== undefined,
    ids,
    has: id => ids.has(id),
    toggle: async id => {
      if (!lists.has(kind)) {
        // Without the list there is no telling which way this goes, so the
        // server's answer is shown and the rest is asked for again.
        const now = await TOGGLES[kind](id, true)
        load(kind)
        return now
      }
      const before = lists.get(kind)?.has(id) ?? false
      put(kind, id, !before)
      try {
        const now = await TOGGLES[kind](id, !before)
        put(kind, id, now)
        return now
      } catch (cause) {
        put(kind, id, before)
        throw cause
      }
    },
  }
}
