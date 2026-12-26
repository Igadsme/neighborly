import type { NotificationPreferences } from "../api/types"

/**
 * The categories the notification worker checks before it delivers.
 *
 * Preferences for events and community posts are also stored, but nothing sends
 * those yet, so no screen offers a switch for them.
 */
export const NOTIFICATION_CHOICES = [
  { key: "messages", label: "Messages", hint: "A neighbor writes to you." },
  { key: "offers", label: "Offers", hint: "Someone makes, changes, accepts or declines an offer." },
  { key: "requestUpdates", label: "Requests and exchanges", hint: "Changes to your requests, exchanges, loans and missions." },
  { key: "matches", label: "Matches", hint: "A new listing fits something you asked for." },
  { key: "savedSearches", label: "Saved searches", hint: "A new listing fits a search you saved." },
  { key: "priceDrops", label: "Price drops", hint: "Something you saved gets cheaper." },
  { key: "newListings", label: "People you follow", hint: "A neighbor you follow lists something." },
] as const satisfies ReadonlyArray<{ key: keyof NotificationPreferences; label: string; hint: string }>

export type NotificationChoices = Record<(typeof NOTIFICATION_CHOICES)[number]["key"], boolean>

export const ALL_NOTIFICATIONS_ON: NotificationChoices = {
  messages: true,
  offers: true,
  requestUpdates: true,
  matches: true,
  savedSearches: true,
  priceDrops: true,
  newListings: true,
}
