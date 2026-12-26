# Milestone 17: Security and accessibility

Done when no critical or high-severity finding is open. That holds for the automated checks below. One part is left, and only a person can do it: the VoiceOver pass on a Mac, using [the manual checklist](MILESTONE_11_A11Y_MANUAL_CHECKLIST.md). It has not been run.

## What proves it

| Check | Where | In CI |
| --- | --- | --- |
| Every endpoint as a stranger, an unverified member, an unrelated member, the people involved, a moderator and a suspended member | `backend/src/access-matrix.integration.spec.ts` | Yes |
| Each defect the review confirmed | `backend/src/security-regressions.integration.spec.ts` and the specs next to the code | Yes |
| No hidden data in a stored photo, for every accepted format | `backend/src/storage/photo-metadata.spec.ts`, `backend/src/storage/storage.integration.spec.ts` | Yes |
| Every screen, dialog, menu and tab against WCAG 2.2 A and AA rules, on a desktop and a phone | `tests/e2e/accessibility.spec.ts` | Yes |
| 100 members at once on a large database | `scripts/load-test.mjs` | No, run by hand |

The endpoint test reads the list of routes from the running app: 261 today. A route that is added without being classified fails the build. "Refused" means the status code, nothing private in the answer, and no change in any table.

## Rules

**Confirmed email.** Posting, offering, joining, reviewing, reacting and messaging need a confirmed email. The API answers 403 with `code: "EMAIL_NOT_VERIFIED"`, and the app shows a notice with a button that sends a new link. Reading, saving, reporting, blocking and account settings stay open. A link only confirms the address it was sent to. Accounts from before this milestone that never confirmed an email have to do so before they post again. This was proven with the local outbox. No live email provider is connected.

**Sign-in tokens.** The access token lasts 15 minutes and is kept in the page's memory, not in `localStorage`. The refresh token is an httpOnly cookie that changes on every use. Using an old one ends every session that came from the same sign-in, except within 30 seconds, because two tabs can renew at the same moment. Signing out in one tab signs out the others.

**Suspension.** A suspended member is refused by the API at once. A live connection ends when its token does, within 15 minutes. Only an admin can suspend another member of staff.

**Staff.** Nobody on staff can decide a case they are part of. Only staff can move a dispute to "under review".

**Taken-down content.** When staff hide something, its owner cannot bring it back by editing or republishing it, and its photos stop loading.

**Photos.** A photo is stored without its GPS position, time, device or any other hidden data. The picture is not recompressed, and only its rotation is kept. This covers listing photos and the private photos in borrow disputes. A file that cannot be read as an image is refused.

Photos stored before this need one run of `pnpm photos:clean` in `backend/`, which counts them, and then `pnpm photos:clean --execute`, which overwrites them. In the API image use `node dist/ops/clean-stored-photos.js`. A bucket with versioning keeps the old copies until they are removed, and a browser or CDN can hold an old copy for up to a year.

**Names and places.** Public pages show the first letter of a last name. A hidden neighborhood or city is hidden on every card. Migration `0020` rounded every saved location to about half a mile, like new ones. The removed decimals cannot be recovered, on purpose.

## Defects found and fixed

- Public photos kept the exact GPS position phones store in them. A separate check of the whole app found this after the first part of the milestone was merged. The endpoint test did not look inside files.
- Borrow extension requests were always refused once the pickup date had passed, which is when people need them.
- Participants could mark their own dispute "under review" and write a decision on it.
- Precise coordinates saved before milestone 16 were still in the database.
- The refresh cookie lasted about 10 minutes instead of 7 days.
- The account screen would have saved a shortened last name back over the real one.
- `/passport/privacy` opened a blank page.
- Cards on the home, explore, landing and dashboard pages, and the pins on the map, could only be opened with a mouse.
- Nine dialogs did not keep keyboard focus inside or give it back, and six of those were not announced as dialogs or closed by Escape.
- Map pins in a busy neighborhood covered each other and slid under the search bar. They now move apart. Those with no room nearby are counted in a "more in the list" note.
- White text on the coral button was too faint to pass (3.2 to 1). The button now uses the darker coral it already had on hover (4.6 to 1).

## Load test

5,000 members, 30,000 listings, 12,000 requests, 155,000 messages and 100,000 notifications. 100 members with live connections, each doing something about once a second. Everything ran on one 4-core machine, including the test itself.

| | Before | After |
| --- | --- | --- |
| Nearby listings, nobody else around | 1,989 ms | 77 ms |
| Nearby requests, nobody else around | 1,254 ms | 27 ms |
| 95% of answers while 100 people browse | within 5,692 ms | within 37 to 77 ms |
| Failed requests | 1 | 0 |

With no pauses at all it answers about 280 requests a second, 95% within 0.8 seconds, without failures. Every message reached the other person's open screen. Three queries were the cause:

- The radius search compared every nearby post with every member.
- Listing pages counted every favorite in the database to show the count for one page.
- The inbox read every message of every conversation to show the newest.

When no database connection comes free in time the API now answers 503 with `Retry-After` instead of 500.

To run it again, point `DATABASE_URL` at an empty, migrated and bootstrapped database whose name ends in `_load`. The header of `scripts/load-test.mjs` has the rest.

These numbers describe this machine. Staging (milestone 19) has to repeat them on the real host.

## Known limits

None of these is critical or high.

- An access token keeps working for up to 15 minutes after a password change.
- Signing up with an address that already has an account says so.
- Housing, jobs, services, events and giveaways cannot be reported directly. Their author can.
- Lists of exchanges, favorites and comments on one post have no page limit.
- A photo that was taken down can stay in a browser that already loaded it.
- With `TRUST_PROXY=1`, limits per address rely on the proxy overwriting `X-Forwarded-For`.
- A borrow dispute can be opened at any step, and approving a borrow request does not check again whether the borrower was blocked since asking.
- Automated accessibility checks are not a claim of WCAG conformance.
