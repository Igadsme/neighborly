# Frontend-to-backend feature map

Page engine: `src/App.tsx` holds `page` and swaps screens. `src/lib/paths.ts` gives each addressable screen a path. No screen reads fixture listings: `src/data/index.ts` holds types only.

**IMPLEMENTED** means the page or client already calls an endpoint that exists. **TARGET** means the screen is Figma-complete and still local, or a control on a wired screen has no endpoint. Request-flow states for Nova are specified in [UX_REQUEST_FLOW_STATES.md](./UX_REQUEST_FLOW_STATES.md). Decisions that constrain wiring are in [DECISIONS.md](./DECISIONS.md).

Neighborly makes no AI calls and says so nowhere. The rules for on-screen claims and controls are in [MILESTONE_15_HONEST_PRODUCT.md](./MILESTONE_15_HONEST_PRODUCT.md), and that page wins where an older note here disagrees.

## IMPLEMENTED

### Shell

| Location | Behavior | API |
| --- | --- | --- |
| `App` boot | "Loading Neighborly..." until session check finishes | `GET /users/me` when `neighborly.access_token` is set. Failure clears the token. |
| `App` sign-out | Returns to `landing` | `api.auth.signOut` removes the token only. |
| `Navigation` message badge | Same coral count on the desktop header, the mobile header, and the mobile bottom nav. The badge stays hidden at 0. Click still opens `messages`. | `GET /conversations` after a session. The count is conversations whose latest message is from someone else and whose caller `lastReadAt` is missing or older than that message (`unreadConversations`). `GET /conversations` returns only the latest message, so this is a thread count, not a notification feed. 401, an empty inbox, and signed-out all hide the badge. There is no `GET /notifications`. |
| Signed-out gate | Any page other than `landing` and `onboarding` shows the existing house empty state with two buttons, both navigating to `landing` | None |
| `Landing` sign-in dialog | Email and password, inline error, disabled while submitting | `POST /auth/login` |
| `Onboarding` | Account, neighborhood, interests, notifications. The neighborhood is a plain choice from ten names and can be skipped. Interests decide which home page shortcuts come first. | `POST /auth/register`, `PATCH /users/me/onboarding`, `PATCH /notifications/preferences` |
| `CreateListing` | Five steps: Type, Details, Photos, Preview, Publish. Fields start empty apart from the neighborhood on the member's profile. Publish persists a marketplace listing and Save draft persists `DRAFT`. Housing, Job and Service tiles open `/listings/new?type=…`; Event and Lost & Found open Community. | `GET /categories`, `GET /users/me`, `POST /listings`, `POST /listings/drafts` |
| `SavedItems` | Saved Listings and Saved Searches tabs load, error, and empty for real. | `GET /listings/favorites`, `GET /listings/saved-searches`, `POST /listings/:id/favorite` |
| `ListingCard` heart | Calls the API unless the parent passes `onSavedChange` | `POST /listings/:id/favorite` |
| `HomeFeed` listings, services, events, discussions | Nearby, recommended, free, and new-today rails use listings. Service, event, and discussion strips use the vertical APIs. Loading, empty, and error cards match Dashboard. 401 copy is "Sign in to continue." | `GET /listings`, `GET /services`, `GET /community/events`, `GET /community/posts`, `GET /users/me` for the greeting name |
| `Categories` | Tiles and chips show a count only when the API gives one, and open Explore with that category or neighborhood applied. "Latest listings" shows up to six published cards. | `GET /categories`, `GET /listings?status=PUBLISHED&limit=6` |
| `Dashboard` offers, reviews, meetups, my listings, activity, message count | Offers, reviews, and meetups were already live. The Offers tab and Overview pending cards now load the caller's offers (`scope=all` so Received and Sent chips still work). My Listings filters `GET /listings` to the signed-in seller. Activity is built from offers, conversations, and transactions. Header name comes from `GET /users/me`. | `GET /users/me`, `GET /requests/offers?scope=all`, `GET /transactions`, `GET /conversations`, `GET /listings`, `POST /reviews`, offer accept/reject |
| `Housing` | Rent/sale, type, beds, max price (dollars converted to `maxPriceCents`), pets, furnished, verified, utilities, and sort are query params. Cards format `priceCents / 100`. Owner name is the public card. Distance is the label "Nearby" because miles are not stored. | `GET /housing` |
| `Jobs` | Type, level, workplace, and search hit `GET /jobs`. Salary stays the display string. Apply and bookmark call the job routes. Saved and applied ids come from the caller's lists. A 401 on those private reads leaves the public list up and shows "Sign in to continue." | `GET /jobs`, `GET /jobs/saved`, `GET /jobs/applications`, `POST /jobs/:id/apply`, `POST /jobs/:id/save` |
| `Services` | Category pills and the search field call `GET /services`. "Request quote" posts notes, preferred date/time, and address. The requester's success panel is the existing "Request sent!" block. The provider still does not see the street address until accept, which this page does not perform. | `GET /services`, `POST /services/:id/quotes` |
| `Community` | Feed, events, lost & found, and giveaways load from the community routes. Reactions, RSVP, giveaway claim, and the new-post modal persist. Counts on the stats bar for posts and events are the loaded rows. | `GET/POST /community/posts`, `POST /community/posts/:id/reactions`, `GET /community/events`, `POST /community/events/:id/rsvp`, `GET /community/lost-found`, `GET /community/giveaways`, `POST /community/giveaways/:id/claim` |

`src/api/client.ts` implements requests, conversations, transactions, reviews, housing, jobs, services, and community. Vitest covers the vertical mappers plus happy, empty, and 401 renders for these screens (`pnpm test`).

### Create Listing payload that actually leaves the browser

`categoryId`, `title`, `description`, `condition` (a stored value such as `like_new`), `neighborhood`, `pickupAvailable`, `deliveryAvailable`, `shippingAvailable`, and `priceCents` (0 for a free item, omitted when left blank). Coordinates are not sent. Photos upload to the draft once it exists.

## TARGET

### Page inventory

| Page id | File | What the screen shows today | Fixtures | Target module when wired | Notes for Nova |
| --- | --- | --- | --- | --- | --- |
| `landing` | `Landing.tsx` | Marketing, search field, sign-in dialog | Inline feature copy and `listings` slice | Auth is implemented | Search box is not hooked to `GET /listings`. Header Browse, Services, Housing, Jobs, and "Post a Listing" open the sign-in dialog. Get started and "Create an account" still open onboarding. There is no preview bar that enters the app without a session. |
| `onboarding` | `Onboarding.tsx` | Method, profile, neighborhood, interests, notifications | Step copy | Implemented | Google and Apple tiles are not providers. |
| `home` | `HomeFeed.tsx` | Category chips, listing rails, services, community strip | Suggested people only | Listings, services, events, and posts are implemented | Follow has no endpoint. Cards go to `listing` with the real id. |
| `explore` | `Explore.tsx` | Query, filters, grid/list, suggestions | Suggestions are inline. Results come from `GET /listings`, then extra filters run in the browser | Target filters beyond `query` | "Save alert" calls `api.listings.saveSearch`. Map control navigates to `map`. |
| `categories` | `Categories.tsx` | Category grid, live chips, neighborhoods, latest listings | None | `GET /categories`, `GET /listings` | See the implemented table. |
| `map` | `MapDiscovery.tsx` | Illustrated map, labeled "not to scale" | The map drawing | `GET /listings?limit=100` | No Mapbox call. Pins sit near the neighborhood each seller named. Split, Map and List work at every width. |
| `listing` | `ListingDetail.tsx` | Live listing for a UUID id. Non-UUID ids still match `listings` | Fixtures only when the id is not a UUID | `GET /listings/:id`, `GET /listings` for similar cards (`categoryId` when present, otherwise recent published), `POST /listings/:id/favorite`, `GET /listings/favorites` to paint the saved heart, `POST /conversations` on Message send for a UUID seller | Seller card uses the public seller on the listing. "View full profile" passes that user id to `profile`. Message send for that live listing posts `participantId`, `listingId`, and the trimmed body, then keeps the painted “Message sent!” redirect. 401 shows “Sign in to continue.” Other failures stay in the modal. A non-UUID id still uses the local sent state and does not call the API. Negotiate, reserve, and share stay local. A UUID listing’s “Report this listing” calls `POST /safety/reports` (`targetType` `LISTING`, reason `OTHER`). A non-UUID id still shows “Reporting isn't available yet.” No owner archive control is painted here. There is no `GET /notifications`. |
| `create` | `CreateListing.tsx` | Five-step wizard | None | `POST /listings`, `POST /listings/drafts` | See the implemented table. |
| `messages` | `Messages.tsx` | Two panes, filters, thread, offer card, safety banner | None for the thread list | Conversations API | Accept, decline, counter, and send are wired when a thread exists. |
| `saved` | `SavedItems.tsx` | Saved listings and saved searches | None | Favorites and saved searches | There is no price history, so there are no price alerts. |
| `profile` | `Profile.tsx` | Signed-in user, or `userId` when passed | None | `GET /users/me` when no id is passed, then `GET /users/:id/profile`, `GET /users/:id/reviews`, `GET /listings?sellerId=` for published and `status=SOLD` | `App` stores the optional id from navigation. Listing detail passes the seller id. "My Profile" passes none, so the signed-in user loads. Follow stays local. Message on another profile calls `POST /conversations`. “Report this profile” calls `POST /safety/reports` (`targetType` `USER`). “Block this profile” is shown only when `userId` is passed and calls `POST /safety/blocks` and `DELETE /safety/blocks/:userId`. Reviews tab is read-only. Response time is an em dash. The avatar check means `emailVerified`, not an ID check. |
| `dashboard` | `Dashboard.tsx` | Overview, My Listings, Offers, Activity | None | Requests, offers, counteroffers, transactions, reviews, listings, conversations | Offer and review states: [UX_REQUEST_FLOW_STATES.md](./UX_REQUEST_FLOW_STATES.md). |
| `housing` | `Housing.tsx` | Rental browsing | None | Implemented | See the implemented table. |
| `services` | `Services.tsx` | Provider cards and quote modal | Category counts only | Implemented | Quote modal posts to the API. Address stays on the requester response. |
| `jobs` | `Jobs.tsx` | List/detail, apply, save | Atlanta field and the responsibility fallback | Implemented | Apply and save persist. |
| `community` | `Community.tsx` | Posts, events, lost & found, giveaways | Giveaway tips stay painted. The neighbor count is `GET /community/summary`. | Implemented | Reactions, RSVP, claim, and new posts persist. |

`Navigation` (`src/components/Navigation.tsx`) highlights the current page id, pins location to a local Atlanta list, and shows `unreadMessages` from `App`. That number is the live unread-thread count from `GET /conversations`, or 0 when the caller is signed out, the list is caught up, or the list returns 401. The badge chrome is unchanged. Sign-out calls the prop. Global search is not a request. The Messages inbox row still marks a thread unread from the other participant's `lastReadAt`; the nav badge and the Dashboard "N unread" line both use the caller's `lastReadAt`.

### Domain map (target bindings, existing screens only)

- `landing` + `onboarding` → `User`, `Profile`, `UserPreference`, `NotificationPreference`. Verification and device-session tables are target and have no screen of their own.
- `explore`, `home`, `categories`, `listing` → `Listing` and `Category`. Favorites → `Favorite`. Explore's save-alert control → `SavedSearch` via `POST /listings/saved-searches`.
- `create` → `Listing` (`POST /listings` and `POST /listings/drafts`). Need requests stay on `POST /requests` for other callers. The wizard does not post a need.
- Offer cards on `dashboard` and `messages` → `RequestOffer`, `CounterOffer`, `OfferItem`.
- `messages` bubbles → `Conversation`, `Message`.
- Dashboard meetups and the Messages progress strip → `Transaction`, `TransactionMilestone`, `Appointment`.
- Dashboard "Reviews to complete" and Profile reviews → `Review`. Profile loads `GET /users/:id/reviews`. Dashboard does not call that list yet.
- `housing`, `services`, `jobs`, `community` → `HousingListing`, `JobListing`, `ServiceListing`, `CommunityPost`, `CommunityEvent`, `LostFoundItem`, and `Giveaway`. The four pages call those routes. Field mapping is in [API_SPEC.md](./API_SPEC.md).

### Controls that look done and are local

- Explore suggestions, filters, sort, and view toggle.
- Map radius subtitle ("Within 5 miles of Inman Park") and safe-spot pins. Pin selection, the list, category chips, search text, and "Search area" use the published listing payload. Closest sort is distance on the painted map.
- Listing detail negotiate, reserve, and share. A UUID listing report calls `POST /safety/reports`. Related cards for a UUID listing navigate with the live id. Message send on a UUID listing calls `POST /conversations`. Fixture listings still use the local modal.
- Messages: the Archived and Active filters, the search box, Attach a photo and Conversation filters do nothing yet.
- Dashboard Promote. Pause and Mark sold call the listing routes.
- Profile follow. Report and block on another profile call `/safety`.
- Community reply, share, lost-and-found contact, and the two create buttons that have no form.
- Categories trending searches and the neighborhood counts (`Math.random`). The featured strip reads `GET /listings`.

### Request flow already on these screens

Dashboard loads caller-scoped offers with `GET /requests/offers?scope=all`, then accept, reject, conversations, transactions, and review create. Messages reads the offer from `GET /transactions` and carries the exchange through `ExchangePanel`: schedule, start, complete, cancel, report a problem, review. Do not put fixture people back on those tabs. The remaining gaps are the TARGET controls above. The Create Listing wizard publishes a listing, not a need. This map is not a release-complete claim.

Client methods to reuse, not rewrite: `api.requests.create`, `api.requests.list`, `api.requests.counterOffer`, `api.conversations.*` (including `create`), `api.transactions.list`, `api.transactions.transition`, `api.housing.list`, `api.jobs.*`, `api.services.list`, `api.services.requestQuote`, `api.community.*`.
