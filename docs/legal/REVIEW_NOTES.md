# Notes for the lawyer reviewing the draft terms and privacy policy

**The drafts are not reviewed and not in effect.** They live in
`src/content/legal.ts` and show at `/terms` and `/privacy` with a banner that
says so. No page links to them yet, and sign-up asks no one to accept them.
They replace the `*_PLACEHOLDER.md` files in this folder, which only listed
topics.

Text in [square brackets] is for the owner or counsel to fill in. Everything
else describes what the code does today, so a reviewer can check each claim
against its source below before deciding the wording.

## Where each factual claim comes from

| Claim in the draft | Source in the code |
| --- | --- |
| Passwords are stored only in hashed form | `backend/src/auth/auth.service.ts` (argon2 hash on register) |
| Post locations are rounded to about 1 km before saving | `coarsen()` in `backend/src/common/neighborhoods.ts` (two decimal places of latitude and longitude); migration `0020_coarse_locations` |
| No street address is asked for or stored | listing, request, borrow and mission forms ask for a neighborhood only |
| Location and camera data are removed from uploaded photos | `backend/src/storage/photo-metadata.ts` and its spec |
| No payments, so no card or bank details | no payment provider in `backend/package.json`; offers record agreed amounts only |
| No government ID or biometric data | no such fields in `backend/prisma/schema.prisma` |
| Two cookies, both for sign-in, the session lasting up to 7 days | `backend/src/auth/session-cookie.ts`, `SESSION_TTL_MS` in `auth.service.ts` |
| The browser stores the member id to tell a reload from a new visit | `src/api/session.ts` |
| Sessions record device type and network address | `userAgent` and `ipAddress` on the session model in `schema.prisma` |
| Other members never see a member's email address | public profile responses omit it; checked in the access matrix integration test |
| Moderators may read reported messages | `MESSAGE` report target and the moderation queue |
| Notification emails can be turned off from a link in each one | `backend/src/notifications/email-unsubscribe.ts` (signed link and one-click `List-Unsubscribe`) |
| What account deletion removes and keeps | `docs/ACCOUNT_DELETION.md` |
| No advertising or analytics cookies, no sale of data | no analytics or ad scripts in `index.html` or `package.json` |

## Open questions for counsel

1. **Operator.** Who runs Neighborly (person or company), its address and
   contact emails.
2. **Minimum age.** The draft says 18. Confirm, given the marketplace, jobs and
   housing sections.
3. **Where it operates.** Launch is planned for Atlanta. Which state privacy
   laws apply, and which rights section the policy needs.
4. **Disclaimers, liability cap, governing law and disputes.** Left blank for
   counsel on purpose.
5. **Retention.** How long server logs and database backups are kept
   (`scripts/deploy-host.sh` keeps a `pg_dump` per deploy on the host, with no
   automatic deletion yet).
6. **Service providers.** The final list depends on the hosting, email and photo
   storage choices, which are not made.
7. **Housing and jobs posts.** Whether the terms need fair housing and
   employment language for those sections.
8. **Consent at sign-up.** The sign-up screen can require a box tying the
   person to a terms version. Confirm that a checkbox with links is the form
   you want.

## Turning the pages on after review

1. Replace the draft text in `src/content/legal.ts` with the reviewed text and
   remove the draft banner in `src/pages/legal/LegalPage.tsx`.
2. Set `LEGAL_TERMS_VERSION` (for example `2027-01-15`). Sign-up then requires
   acceptance and stores the version and time on each new account.
3. Link `/terms` and `/privacy` from the landing footer and the account
   screens.
4. When the terms change later, set a new version. Existing members are not
   asked again yet; decide with counsel whether they should be.
