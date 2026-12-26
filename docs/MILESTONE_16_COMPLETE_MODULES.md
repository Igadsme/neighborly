# Milestone 16: Complete modules

Done when each module's main journey passes in a real browser, for both people in it. Launch area is Atlanta. Payments are out of scope: neighbors pay each other directly.

## Browser journeys

`pnpm test:e2e` runs these against the real API, database and object storage, with nothing stubbed. CI runs them in the `browser-journey` job.

| Module | Spec | What it proves |
| --- | --- | --- |
| Requests | `two-neighbors.spec.ts` | Sign-up to review, cancelling, reporting a problem |
| Marketplace | `marketplace.spec.ts` | Offer, counteroffer, accept, meet, move the meetup, sold. A cancelled reservation goes back on sale. Staff decide a dispute. Radius search |
| Borrow | `borrow.spec.ts` | Lend, extend, hand over, return, close. A dispute with photos that staff decide |
| Housing | `housing.spec.ts` | A renter finds a home and the owner answers |
| Jobs | `jobs.spec.ts` | Apply, read the application, write back |
| Services | `services.spec.ts` | Ask for a quote, get a price, be declined |
| Community | `community.spec.ts` | Post, reply, create an event and RSVP, claim a giveaway |
| Missions | `missions.spec.ts` | Organize, fill, wait, attend, get credit |
| Passport | `passport.spec.ts` | Appeal a hidden review and a declined verification |

Members are made through the API except in `two-neighbors.spec.ts`, which covers the sign-up screens. Staff roles are inserted in the database, because nothing in the product grants them.

## Rules

**Approximate location.** A post without coordinates gets the center of the neighborhood it names, then of the author's own neighborhood, then of Atlanta. An author who hides their neighborhood gets the city center. Coordinates a client sends are rounded to two decimals, about half a mile. A post outside Atlanta gets none. No address is ever used, and public reads still omit coordinates. Migration `0017` filled posts that had none.

**Listing offers.** Only the person who did not name the current price can accept it, and accepting a price that has since changed answers 409. Accepting reserves the listing, opens a conversation and creates the exchange. Completing it marks the listing sold. Cancelling puts it back on sale. When staff end a disputed exchange without completing it, the listing is archived, so the seller decides whether to list it again. Items for lending take borrow requests, not offers.

**Disputed exchanges.** Only staff close one, with a reason both people can read. Staff cannot decide an exchange they are part of. What a participant wrote when reporting goes to staff only.

**Borrow disputes.** Staff either resolve it, and the borrowing continues from the step it stopped at, or close it, and the borrowing ends without credit to either person.

**Rescheduling.** Either person can move a scheduled meetup. The other is told, and the earlier time is kept.

**Quotes.** A provider accepts, with an optional price, or declines. The customer's address stays hidden until the quote is accepted.

**Appeals.** Upholding an appeal against a declined verification approves it.

## Defects the journeys found

Each was fixed with a regression test.

- The second person to confirm a borrow handoff with a condition always got a server error (migration `0018`).
- A repeated event inside a transaction silently undid the change it belonged to. Rejoining a mission looked successful and was not saved.
- Volunteers who came off a waitlist could never have attendance confirmed, and missions that need approval let people in without it.
- Dispute photos never loaded, and a decided borrow dispute left the borrowing frozen.
- Cancelling out of the borrow item form and the mission editor opened a blank page.

## Known limits

- Precise coordinates that an API client stored before this milestone were not changed. The web app never sent any.
- Cancelling an exchange that began with a request leaves the request closed. The requester posts it again.
- Someone waitlisted for a mission before the consent fix has to leave and rejoin before attendance can be confirmed.
- Events created before this milestone have only a text date, so they stay listed after they pass.
- Explore's filter panel, including distance, is not shown on phones.
