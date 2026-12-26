# Milestone 15: Honest product

Done when every visible control works and every claim is true.

## Rules

- Copy never claims AI, scam detection, ID or background checks, buyer protection, round-the-clock support, or handling of payments. None of them exist. Neighbors pay each other directly, and the landing page, listings and messages say so.
- A control with nothing behind it is left out, not labeled "coming soon". The two exceptions are "Make an offer" and "Reserve" on a listing, which stay disabled until milestone 16 replaces them.
- A number on screen comes from the API. Where the API has none, no number is shown.
- `src/pages/honest-product.test.tsx` scans the source for these claims and labels, so putting one back fails the build.

## What changed

| Area | Now |
| --- | --- |
| Sign-up location | A plain neighborhood choice that can be skipped. It used to pretend to detect one. |
| Posting | Empty fields, real validation, a neighborhood on every kind of post. Job posts used to be refused by the API every time because the form left out required fields. |
| Explore | Neighborhood, condition, delivery and free filters run on the server. The search lives in the address (`src/lib/explore-link.ts`). |
| Saved searches | Store only filters the alert worker checks, and reopen with them applied. |
| Messages | Search and the All, Unread and Transactions filters work. The double tick means the other person has read the message. It used to report the sender's own state. |
| Map | Split, Map and List work on every screen size. No invented safe spots or distances. |
| Notification settings | Five switches, one for each kind the worker sends. |

## Counteroffers

Either side of an open offer can counter with an amount and a message (`POST /requests/offers/:id/counter`).

- Accepting agrees to the other person's latest amount. Nobody can accept their own proposal, and an offerer has nothing to accept until the requester counters.
- `POST /requests/:id/offers/:offerId/accept` takes an optional `expectedAmountCents`. If the other person has changed the amount since the page loaded, the API answers 409 and the offer stays open.
- The agreed amount is stored on the offer.

## API additions

- `GET /listings` and saved searches accept `condition` and `deliveryAvailable`.
- `readAt` on the caller's own message is when the other participant read it.

No migration was needed.

## Not covered

- There are no Terms or Privacy pages yet (milestone 18).
- Event dates are free text, so past events cannot be separated from upcoming ones. The screen says "Community events".
- Explore's filter panel is not shown on phones. Category, search, sort and links still filter there.
