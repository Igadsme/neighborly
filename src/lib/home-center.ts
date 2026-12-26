import { useEffect, useState } from "react"
import { api } from "../api/client"

export interface HomeCenter {
  name: string
  latitude: number
  longitude: number
}

/**
 * The approximate center of the member's own neighborhood, which every
 * distance on screen is measured from. Null when their profile names none.
 */
export async function loadHomeCenter(): Promise<HomeCenter | null> {
  const [me, centers] = await Promise.all([api.auth.me(), api.neighborhoods.list()])
  const home = me.profile?.neighborhood?.trim().toLowerCase()
  return centers.find(center => center.name.toLowerCase() === home) ?? null
}

/** `undefined` while loading, so a screen can wait instead of searching twice. */
export function useHomeCenter(enabled = true): HomeCenter | null | undefined {
  const [center, setCenter] = useState<HomeCenter | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return
    let active = true
    loadHomeCenter()
      .catch(() => null)
      .then(found => {
        if (active) setCenter(found)
      })
    return () => {
      active = false
    }
  }, [enabled])
  return center
}
