import { useEffect, useState } from "react"
import { api } from "../api/client"
import { neighborhoodOptions } from "../lib/neighborhoods"

interface NeighborhoodSelectProps {
  id: string
  value: string
  onChange: (value: string) => void
  className?: string
}

/** Lets a member say which neighborhood a post belongs to. */
export default function NeighborhoodSelect({ id, value, onChange, className }: NeighborhoodSelectProps) {
  return (
    <select id={id} value={value} onChange={event => onChange(event.target.value)} className={className}>
      <option value="">Choose a neighborhood</option>
      {neighborhoodOptions(value).map(name => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  )
}

/**
 * Starts a post in the neighborhood saved on the member's profile. Empty when
 * they have not saved one, so nothing is guessed on their behalf.
 */
export function useNeighborhoodChoice() {
  const [neighborhood, setNeighborhood] = useState("")

  useEffect(() => {
    let active = true
    api.auth
      .me()
      .then(me => {
        const saved = me.profile?.neighborhood?.trim()
        // Never overwrites a choice made while the profile was loading.
        if (active && saved) setNeighborhood(current => current || saved)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  return [neighborhood, setNeighborhood] as const
}
