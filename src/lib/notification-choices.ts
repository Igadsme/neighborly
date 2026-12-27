import type { NotificationPreferences } from "../api/types"

/**
 * The categories the notification worker checks before it delivers, and the
 * one switch for email. Email goes only to a verified address, and only for
 * the notifications that ask someone to act (a claim, an offer, an event that
 * moved or was cancelled), never for everyday ones.
 */
export const NOTIFICATION_CHOICES = [
  { key: "messages", label: "Messages", hint: "A neighbor writes to you." },
  { key: "offers", label: "Offers", hint: "Someone makes, changes, accepts or declines an offer." },
  { key: "requestUpdates", label: "Requests and exchanges", hint: "Changes to your requests, exchanges, loans and missions." },
  { key: "matches", label: "Matches", hint: "A new listing fits something you asked for." },
  { key: "savedSearches", label: "Saved searches", hint: "A new listing fits a search you saved." },
  { key: "priceDrops", label: "Price drops", hint: "Something you saved gets cheaper." },
  { key: "newListings", label: "People you follow", hint: "A neighbor you follow lists something." },
  { key: "community", label: "Community", hint: "Replies and reactions to your posts, and your giveaways being claimed." },
  { key: "events", label: "Events", hint: "Someone RSVPs to your event, or an event you're going to moves or is cancelled." },
  { key: "email", label: "Email me the important ones", hint: "Claims, offers, applications and event changes also arrive by email." },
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
  community: true,
  events: true,
  email: true,
}
