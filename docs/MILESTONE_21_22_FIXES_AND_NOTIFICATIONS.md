# Milestones 21 and 22: fixes that stopped people using the app, and telling people what happened

## Milestone 21

| Problem | Fix | Regression test |
| --- | --- | --- |
| Posting or saving a draft after adding a photo failed with "property categoryId should not exist" | `UpdateListingDto` accepts `categoryId`, and the service checks it is a real category | `listings.draft-http.spec.ts`, `listings.integration.spec.ts` |
| Explore text search with "Most relevant" showed Internal server error | Relevance ranks title matches first, then the rest, newest first, with no raw SQL ordering | `listings.integration.spec.ts` |
| Published photos kept GPS metadata | Already fixed in PR 44, which strips metadata on upload and adds `pnpm photos:clean` for stored photos. The cleanup is tested and was not run against any real or shared data | `photo-metadata.spec.ts`, and `storage.integration.spec.ts` for the cleanup (both from PR 44) |
| Phones had no sign-in or sign-up button | The landing page has a sign-in and sign-up row on phones | `src/signed-out.test.tsx` |
| Phones could not reach notifications | The phone header has the bell, and the account menu has Notifications | `src/signed-out.test.tsx` |
| Signed-out visitors saw blank pages and lost the page they wanted | Member pages show "Sign in to continue", and after signing in the app returns to that page | `src/signed-out.test.tsx` |

`tests/e2e/marketplace.spec.ts` posts an item with a photo on a phone viewport against the real API and storage. It runs in CI's browser-journey job.

## Milestone 22

| Case | Who is told | What they see |
| --- | --- | --- |
| A giveaway is claimed | The giver | "Bo will take ..." with a link to a conversation that opened with a pickup message from the claimer. The giveaway shows "Claimed by Bo" and a Message button. The claimer sees a link to the same conversation |
| A claimed giveaway is taken down | The claimer | That it was withdrawn |
| A reply or a first reaction on a post | The post's author | Who replied or reacted, linked to the post |
| An RSVP | The organizer | Who is going |
| An event moves | Everyone going | The new day and time |
| An event is removed | Everyone going | That it was cancelled |
| A request's date has passed | Neighbors | No offer form; new offers, changes and offerer counters are refused with "This request's date has passed, so it is no longer taking offers." The requester can still accept an offer they already have |
| A job's "Apply by" day has passed | Applicants | "Applications closed on ..." and no Apply button; the API refuses with 409 |

Settings now show Community, Events and "Email me the important ones". Migration `0021_community_notifications` turns community and event notifications on for everyone (they were stored off but never offered or sent) and adds the `email` switch.

"Apply by" stays free text. A day written as `2027-01-31`, `1/31/2027` or `January 31, 2027` closes applications at the end of that day in America/New_York. Anything else, such as "Rolling", keeps the job open.

## Email: what exists and what is left

When a notification asks someone to act (a claim, a withdrawn giveaway, an event change or cancellation, an offer, an application, a quote or borrow request, an overdue loan), the worker writes an `EmailOutbox` row in the same transaction as the notification. It only does this for an active, verified account whose email switch is on. The existing `EmailOutboxWorker` drains it.

Left for milestone 18, which needs a provider choice:

- Real delivery. With no Resend key set, rows are attempted and end as FAILED, as documented in `EMAIL_DELIVERY.md`.
- Unsubscribe links that work without signing in, and sender domain setup (SPF, DKIM).
- Digests, and phone push notifications.
