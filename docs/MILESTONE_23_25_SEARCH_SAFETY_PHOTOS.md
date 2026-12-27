# Milestones 23 to 25: everything findable, staff safety tools, photos and finishing touches

## Milestone 23: make everything findable

| Problem | Fix | Regression test |
| --- | --- | --- |
| "bookcase oak", "bookcases" and a one-letter typo found nothing | Search splits the words, matches them in any order, tolerates plurals and small typos with `pg_trgm`, and ranks exact title matches first (`common/text-search.ts`) | `text-search.spec.ts`, `search.integration.spec.ts` |
| The main search only covered items for sale | `GET /search` covers homes, jobs, services, requests, items to lend, community posts, events, giveaways and lost and found. Explore lists them under "Also on Neighborly" with a count per kind | `search.integration.spec.ts`, `src/pages/findable.test.tsx`, `tests/e2e/milestones-23-25.spec.ts` |
| Explore's Housing, Jobs and Services categories never showed new posts | Those chips search their own kind instead of the marketplace | `search.integration.spec.ts` |
| Long lists were cut off without saying so | Housing, Services, Jobs, Community, the map, notifications and profiles load in pages with a Show more button | `src/pages/findable.test.tsx` |
| An internal "Unsorted draft" category showed in Explore | It is left out of the public category list | `search.integration.spec.ts` |
| The database test script needed `DATABASE_URL` set by hand | The integration setup falls back to the disposable test database | `scripts/run-integration-tests.sh` |

Search never shows drafts, deleted posts or posts by a suspended member.

## Milestone 24: staff safety tools

| Problem | Fix | Regression test |
| --- | --- | --- |
| The report queue didn't show what was reported | Each report shows the post's title, an excerpt, who posted it and an Open it link, or says it no longer exists | `safety.integration.spec.ts`, `src/pages/safety/report-queue.test.tsx` |
| Staff couldn't dismiss a report | A Dismiss action closes the report with nothing taken down | `safety.integration.spec.ts`, `report-queue.test.tsx` |
| The owner wasn't told when staff hid their post | Hiding records `moderation.content_hidden` in the same transaction, and the owner gets "Your home ... was taken down" in the app and by email | `safety.service.spec.ts`, `safety.integration.spec.ts` |
| Homes, jobs, services, events and giveaways couldn't be reported | Each has a Report button. Migration `0022_report_every_post` adds the report types | `src/pages/report-everything.test.tsx`, `safety.integration.spec.ts` |

## Milestone 25: photos and finishing touches

| Problem | Fix | Regression test |
| --- | --- | --- |
| Homes, services, items to lend and requests couldn't have photos | Homes take up to 8, services 1, items to lend up to 8 (through the listing image routes), requests 1. Migration `0023_photos_on_requests` adds `NeedRequest.imageKey` | `post-photos.storage.integration.spec.ts`, `access-matrix.integration.spec.ts`, `marketplace.test.tsx`, `borrow-flows.test.tsx`, `request-flows.test.tsx`, `tests/e2e/milestones-23-25.spec.ts` |
| Members couldn't add a profile picture | Account settings has a Profile picture field and a Remove button | `account-flows.test.tsx`, `post-photos.storage.integration.spec.ts`, `tests/e2e/milestones-23-25.spec.ts` |
| There were two different screens for posting an item | "Item for sale" in the post chooser opens the one item screen | `marketplace.test.tsx` |
| Choosing "Event" or "Lost & Found" under Post Listing opened the feed | They open the event form and the lost and found form | `marketplace-wiring.test.tsx`, `finishing-touches.test.tsx`, `tests/e2e/milestones-23-25.spec.ts` |
| My listings showed prices without a dollar sign | Prices read "$45", "Free" or "No price set" | `marketplace.test.tsx`, `tests/e2e/milestones-23-25.spec.ts` |
| Requests showed raw map coordinates | Requests and items to lend show the area name | `request-flows.test.tsx`, `borrow-flows.test.tsx` |
| The API accepted a title of only spaces | `@HasText` replaces `@MinLength` on every title and description that had a minimum | `has-text.spec.ts`, `tests/e2e/milestones-23-25.spec.ts` |
| Posting a home from the form always failed (found while testing photos) | The form no longer sends a `state` field the API refuses, and the upload guard now lets multipart through on the four new photo routes, matched exactly, as well as the two older ones | `marketplace.test.tsx`, `uploads.spec.ts`, `tests/e2e/milestones-23-25.spec.ts` |

How photos are kept safe:

- Every photo is re-encoded on upload, which strips location and camera data.
- A photo is served from `/api/v1/media/<kind>/<owner>/<file>` only while its post is live. A home photo stops loading once the home is taken down. A profile picture stops loading while the member is suspended.
- Only the owner can add or remove a post's photos. A photo key copied from another post can never delete someone else's photo.
- Uploads are limited by `RATE_LIMIT_POST_PHOTOS` (30 an hour by default).
- If a photo fails after the post is saved, the post is kept and the screen names the photo that didn't upload.
