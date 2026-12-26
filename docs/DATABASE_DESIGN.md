# Database Design

PostgreSQL via Prisma (`backend/prisma/schema.prisma`). Migrations: `backend/prisma/migrations/0001_init`, `backend/prisma/migrations/0002_onboarding`, `backend/prisma/migrations/0003_verticals`, `backend/prisma/migrations/0004_trust_safety`, `backend/prisma/migrations/0005_query_indexes`, and `backend/prisma/migrations/0006_transaction_offer_unique` (unique `Transaction.offerId`; the migration aborts without changing data if duplicates already exist). Client provider: `prisma-client-js`. Category reference data is loaded by `backend/prisma/bootstrap.ts` (`pnpm prisma:bootstrap`), separately from the demo seed.

**IMPLEMENTED** is every model, enum, and index in that schema. **TARGET** is the rest of the older entity list that has no table. A model with no service writer is called out; it is still implemented schema, not a target table.

v1 does not add an embeddings table, a vector column, or a semantic-index job.

## IMPLEMENTED

### Enums

| Enum | Values |
| --- | --- |
| `UserStatus` | `ACTIVE`, `SUSPENDED`, `DELETED` |
| `ListingStatus` | `DRAFT`, `PUBLISHED`, `RESERVED`, `SOLD`, `ARCHIVED`, `DELETED` |
| `RequestStatus` | `DRAFT`, `PUBLISHED`, `CLOSED`, `EXPIRED`, `CANCELLED` |
| `OfferStatus` | `PENDING`, `COUNTERED`, `ACCEPTED`, `REJECTED`, `WITHDRAWN`, `EXPIRED` |
| `TransactionStatus` | `DRAFT`, `PUBLISHED`, `OFFER_RECEIVED`, `NEGOTIATING`, `ACCEPTED`, `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `DISPUTED`, `REFUNDED`, `EXPIRED` |
| `ExchangeMode` | `BUY`, `BORROW`, `RENT`, `HIRE`, `TRADE`, `SKILL_SWAP`, `FREE` |
| `PublishStatus` | `PUBLISHED`, `ARCHIVED` |
| `QuoteStatus` | `PENDING`, `ACCEPTED`, `DECLINED` |
| `StaffRole` | `MODERATOR`, `ADMIN` |
| `ReportTargetType` | `LISTING`, `USER`, `MESSAGE`, `COMMUNITY_POST` |
| `ReportReason` | `SPAM`, `SCAM`, `HARASSMENT`, `INAPPROPRIATE`, `OTHER` |
| `ReportStatus` | `OPEN`, `REVIEWING`, `RESOLVED`, `DISMISSED` |
| `ModerationActionKind` | `DISMISS`, `RESOLVE`, `HIDE`, `SUSPEND_USER`, `RESTORE_USER` |

Marketplace create handlers set listing and request status to `PUBLISHED`. Housing, jobs, services, community posts, events, lost-and-found, and giveaways do the same with `PublishStatus`. Owner delete sets `ARCHIVED` and `deletedAt`. Offer create leaves `PENDING`. Counter sets `COUNTERED`. Accept sets `ACCEPTED` and inserts the conversation and transaction. Transaction statuses after that change through `PATCH /transactions/:id/status`. Service quotes start `PENDING`; provider accept sets `ACCEPTED` and decline sets `DECLINED`.

### Identity

- `User` — `id` UUID, unique `email`, `passwordHash`, `status`, timestamps, `deletedAt`.
- `Profile` — 1:1 user. `firstName`, `lastName`, optional `displayName`, `bio`, `neighborhood`, `city`, `state`, decimal `latitude` / `longitude`, `phoneVerified`, `emailVerified` (both default false). No route sets the verified flags.
- `UserPreference` — JSON `interests`, JSON `capabilities`, `completedAt`. Written by onboarding.
- `NotificationPreference` — booleans `newListings`, `priceDrops`, `messages` (default true), `events`, `community` (default false). Written by onboarding. No notification rows exist.
- `StaffRoleAssignment` — `userId` + `StaffRole` (`MODERATOR` or `ADMIN`), unique together. No self-serve writer. Insert a row to grant the moderation queue.
- `BlockedUser` — `blockerId`, `blockedId`, unique together. Either direction blocks messaging and the other interactions listed in `docs/PHASE_3_TRUST_SAFETY.md`.
- `Report` — reporter, `targetType`, `targetId`, `reason`, optional `details`, `status`. Unique per reporter and target.
- `ModerationAction` — staff `actorId`, `kind`, optional `note`, linked to one report.
- `Message.hiddenAt` — set when staff hides a reported message. Participant reads replace the body with “This message was removed.”

### Catalog and listings

- `Category` — unique `name`, unique `slug`. Seeded. Referenced by `Listing` and `NeedRequest`.
- `Listing` — seller, category, title, description, optional `priceCents`, `condition`, status, neighborhood, city, decimal lat/lng, `radiusMiles`, pickup (default true), delivery and shipping (default false), `deletedAt`. Indexes: `[status, categoryId, createdAt]`, `[sellerId, status]`, `[city, neighborhood]`.
- `ListingImage` — `objectKey`, `sortOrder`. No upload path writes it.
- `Favorite` — composite id `(userId, listingId)`.
- `SavedSearch` — `query`, JSON `filters`.
- `PriceHistory` — `listingId`, `priceCents`, `createdAt`. **No writer.**

`HousingSave`, `ServiceSave` and `NeighborFollow` (migration `0019`) each hold one row per member and target, and go when either side is deleted. `Favorite` keeps the price at the time of saving.

### Requests

- `NeedRequest` — requester, category, title, description, optional `budgetCents`, decimal lat/lng, `radiusMiles` default 10, `deadline`, `urgency`, `mode`, status, `deletedAt`. Indexes: `[requesterId, status, createdAt]`, `[categoryId, status]`.
- `RequestOffer` — request, offerer (`Offerer` relation), optional `amountCents`, `message`, status. Indexes: `[requestId, status, createdAt]`, `[offererId, status]`.
- `OfferItem` — offer + listing, unique `(offerId, listingId)`.
- `CounterOffer` — offer, `fromUserId` (plain UUID, no User relation), optional `amountCents`, `message`.
- `RequestMatch` — request + listing, unique pair, `score` `Decimal(5, 2)`. **No writer.** Not a vector store.

### Conversations

- `Conversation` — timestamps, participants, messages, optional transactions.
- `ConversationParticipant` — composite id, `joinedAt`, `lastReadAt`.
- `Message` — `body`, `senderId`, index `[conversationId, createdAt]`. No attachment or per-message receipt table.

Offer accept and `POST /conversations` insert `Conversation` and `ConversationParticipant`. `POST /conversations` does not add a `listingId` column. It reuses a thread whose participants are exactly those two users, then writes `Message` the same way as `POST /conversations/:id/messages`.

### Transactions and reviews

- `Transaction` — optional `conversationId`, optional `offerId` (no FK to `RequestOffer`), optional unique `listingOfferId` (FK to `ListingOffer`), status. Includes participants, milestones, appointments, reviews.
- `TransactionParticipant` — composite id, string `role`.
- `TransactionMilestone` — `fromStatus`, `toStatus`, `actorId`, `note`. Written by the status patch.
- `ListingOffer` — listing, buyer, current `amountCents`, `proposedById` (who named it), `OfferStatus`. `ListingOfferRevision` keeps every price and message in order. Added in `0017`.
- `Appointment` — `startsAt`, `locationNote`. Written when a meetup is scheduled. Rescheduling adds a row, and the newest one is current.
- `Review` — `transactionId`, `authorId`, `subjectId`, `rating` int, `body`. Written by `POST /reviews` when the transaction is `COMPLETED`. No unique constraint yet.

### What the schema does not do

- No full-text index. Search is application `contains`.
- `0005_query_indexes` adds btree indexes for reads that were filtering or sorting without a matching index: published listing and request feeds (`status, createdAt`), listing images (`listingId, sortOrder`), saved searches (`userId, updatedAt`), counter offers (`offerId, createdAt`), conversation inbox (`ConversationParticipant.userId`, `Conversation.updatedAt`), transaction lists (`TransactionParticipant.userId`, `Transaction.updatedAt`, milestone `transactionId, createdAt`), reviews (`subjectId, createdAt` and `transactionId`), and a caller's own reports (`reporterId, createdAt`). There is still no slow-query log unless `SLOW_QUERY_LOG=1`. Primary keys and the earlier composite indexes are unchanged.
- No soft-delete on offers, messages, or reviews.
- No money, payout, refund, or dispute tables. Dispute is only a transaction status.

### Housing, jobs, services, and community

Added in `0003_verticals`. Screens still read `src/data/index.ts` until the wiring PR. Seed rows in `backend/prisma/seed.ts` follow those fixtures (dollars converted to cents). Local seed users are `seed.<firstname>@example.com`. The shared password is `SEED_PASSWORD` in that file, for local boot only.

Latitude and longitude stay `Decimal(9, 6)` and are write-only on public reads. Migration `0015_postgis_geography` enables PostGIS and adds a nullable `geog geography(Point,4326)` column, maintained by a trigger, on `Listing`, `NeedRequest`, `HousingListing`, `JobListing`, and `ServiceListing`. Each has a GiST index. Prisma Client does not read or write `geog`. Profile coordinates stay off the public card. Service quote `address` is stored and returned to the requester, and to the provider only after `ACCEPTED`.

Migration `0017` gives every post without coordinates the center of the neighborhood it names, or of Atlanta. It is additive and changes no coordinate that was already there. `0018_condition_report_per_person` allows one borrow condition report per person per handoff instead of one per handoff.

#### Rolling back `0015_postgis_geography`

There is no down migration. `0015_postgis_geography/migration.sql` stays as approved. Ship the drop SQL below as a new forward migration, for example `0016_drop_geography`, in the same change that reverts the Prisma schema. Do not run it by hand. A hand-run drop leaves `_prisma_migrations` saying `0015` is applied while the columns are gone, so migration drift and `prisma migrate dev` break. The statements drop the five triggers, the five GiST indexes, the five `geog` columns, and `neighborly_sync_location()`. They keep the `postgis` extension. Do not run `DROP EXTENSION postgis`.

```sql
DROP TRIGGER IF EXISTS listing_geog_sync ON "Listing";
DROP TRIGGER IF EXISTS need_request_geog_sync ON "NeedRequest";
DROP TRIGGER IF EXISTS housing_listing_geog_sync ON "HousingListing";
DROP TRIGGER IF EXISTS job_listing_geog_sync ON "JobListing";
DROP TRIGGER IF EXISTS service_listing_geog_sync ON "ServiceListing";

DROP INDEX IF EXISTS "Listing_geog_idx";
DROP INDEX IF EXISTS "NeedRequest_geog_idx";
DROP INDEX IF EXISTS "HousingListing_geog_idx";
DROP INDEX IF EXISTS "JobListing_geog_idx";
DROP INDEX IF EXISTS "ServiceListing_geog_idx";

ALTER TABLE "Listing" DROP COLUMN IF EXISTS "geog";
ALTER TABLE "NeedRequest" DROP COLUMN IF EXISTS "geog";
ALTER TABLE "HousingListing" DROP COLUMN IF EXISTS "geog";
ALTER TABLE "JobListing" DROP COLUMN IF EXISTS "geog";
ALTER TABLE "ServiceListing" DROP COLUMN IF EXISTS "geog";

DROP FUNCTION IF EXISTS neighborly_sync_location();
```

Revert the Prisma schema in that same change: remove `geog Unsupported("geography(Point,4326)")?` and `@@index([geog], type: Gist)` from `Listing`, `NeedRequest`, `HousingListing`, `JobListing`, and `ServiceListing`. Latitude and longitude stay. Do not edit `0015`. `prisma migrate deploy` applies the new forward migration; it does not re-apply an already recorded `0015`.

`verified`, `backgroundCheck`, `rating`, and `reviewCount` are columns the API does not accept from clients. Seed writes them.

- `HousingListing` — owner, `propertyType` (Apartment, House, Room, Studio, Condo, Sublet), `listingType` (`rent` or `sale`), `priceCents`, optional `priceUnit`, beds, baths, sqft, neighborhood, city, `available`, `lease`, pets, furnished, utilities, verified, `PublishStatus`, write-only lat/lng, `deletedAt`. `HousingImage.objectKey` is the unsplash id the card already uses. Indexes: `[status, listingType, createdAt]`, `[ownerId, status]`, `[city, neighborhood]`.
- `JobListing` — owner, title, company, `logoKey`, description, `responsibilities` text array, `employmentType` (Full-time, Part-time, Freelance, Internship), `level`, `salary` display string, location, `remote` (Remote, Hybrid, On-site), deadline, `tags`, verified, write-only lat/lng. `JobApplication` is unique on `(jobId, applicantId)`. `JobSave` is composite `(userId, jobId)`.
- `ServiceListing` — owner, title, `businessName`, description, `category` (the Services pills), `startingPriceCents`, location, availability, tags, `imageKey`, `backgroundCheck`, `rating` `Decimal(2, 1)`, `reviewCount`. `ServiceQuote` stores `preferredDate`, `preferredTime`, `notes`, private `address`, the provider's optional `priceCents`, and `QuoteStatus`.
- `CommunityPost` — author, `type` (discussion, announcement, lost_found, recommendation, event, giveaway), title, body, neighborhood, city. `CommunityReaction` is one emoji per `(postId, userId)` (`👍`, `❤️`, `😮`). `CommunityComment` is the reply.
- `CommunityEvent` — organizer, title, description, neighborhood, city, `startsAt` (null on events older than `0017`), `dateLabel`, `timeLabel`, `imageKey`. `CommunityEventRsvp` is composite `(eventId, userId)`. `attending` in the API is the RSVP count, not a stored column.
- `LostFoundItem` — author, `kind` (`lost` or `found`; the API calls it `type`), item, neighborhood, city, `imageKey`.
- `Giveaway` — author, item, neighborhood, city, `claimed`, optional `claimedById`. Public reads do not include `claimedBy`.

```mermaid
erDiagram
    USER ||--o| PROFILE : has
    USER ||--o| USER_PREFERENCE : has
    USER ||--o| NOTIFICATION_PREFERENCE : has
    USER ||--o{ LISTING : sells
    USER ||--o{ NEED_REQUEST : requests
    USER ||--o{ REQUEST_OFFER : offers
    USER ||--o{ FAVORITE : saves
    USER ||--o{ SAVED_SEARCH : saves
    USER ||--o{ CONVERSATION_PARTICIPANT : joins
    USER ||--o{ MESSAGE : sends
    USER ||--o{ REVIEW : writes
    CATEGORY ||--o{ LISTING : tags
    CATEGORY ||--o{ NEED_REQUEST : tags
    LISTING ||--o{ LISTING_IMAGE : has
    LISTING ||--o{ PRICE_HISTORY : tracks
    LISTING ||--o{ OFFER_ITEM : included_in
    LISTING ||--o{ REQUEST_MATCH : matched
    NEED_REQUEST ||--o{ REQUEST_OFFER : receives
    NEED_REQUEST ||--o{ REQUEST_MATCH : matches
    REQUEST_OFFER ||--o{ OFFER_ITEM : includes
    REQUEST_OFFER ||--o{ COUNTER_OFFER : counters
    CONVERSATION ||--o{ MESSAGE : contains
    CONVERSATION ||--o{ TRANSACTION : may_have
    TRANSACTION ||--o{ TRANSACTION_MILESTONE : tracks
    TRANSACTION ||--o{ APPOINTMENT : schedules
    TRANSACTION ||--o{ REVIEW : may_have
```

```mermaid
erDiagram
    USER ||--o{ HOUSING_LISTING : posts
    USER ||--o{ JOB_LISTING : posts
    USER ||--o{ SERVICE_LISTING : offers
    USER ||--o{ COMMUNITY_POST : writes
    USER ||--o{ COMMUNITY_EVENT : organizes
    USER ||--o{ LOST_FOUND_ITEM : posts
    USER ||--o{ GIVEAWAY : posts
    HOUSING_LISTING ||--o{ HOUSING_IMAGE : has
    JOB_LISTING ||--o{ JOB_APPLICATION : receives
    JOB_LISTING ||--o{ JOB_SAVE : bookmarked
    SERVICE_LISTING ||--o{ SERVICE_QUOTE : receives
    COMMUNITY_POST ||--o{ COMMUNITY_REACTION : has
    COMMUNITY_POST ||--o{ COMMUNITY_COMMENT : has
    COMMUNITY_EVENT ||--o{ COMMUNITY_EVENT_RSVP : has
```

## TARGET

Tables and constraints the earlier design named that are **not** in `schema.prisma`. Do not document UI as if these exist.

### Identity and safety

`Verification`, `DeviceSession`. `StaffRoleAssignment` and `BlockedUser` are implemented (see above).

### Marketplace extras

`ListingCategory` (category is a single FK today), `ListingAttribute`, `ListingAvailability`, `ListingLocation` (location columns live on `Listing`), `Wishlist` separate from `Favorite`.

### Request extras

`RequestCategory`, `RequestRequirement`, `OfferStatusHistory`, `MatchPreference`.

### Money and disputes

`Payment`, `Payout`, `Refund`, `Dispute`, `Evidence`, `GuaranteeClaim`, `PickupDetails` (appointment has `locationNote` only).

### Messaging extras

`MessageAttachment`, `MessageReadReceipt`, `TypingStatus`.

### Trust extras

`ReviewResponse`, `TrustPassport`, `TrustEvent`, `ReputationMetric`, `SafetyIncident`. `Report` and `ModerationAction` are implemented. Profile stars and "Verified Neighbor" on Dashboard and Profile are fixture copy, not these tables.

### Community and verticals

`Neighborhood`, `TrustCircle`, `TrustCircleMember`, `NeighborhoodMission`, `MissionContributor`, `MissionTask`, `CommunityGoal`, `CommunityVote`, `VehicleListing`, `BorrowAgreement`, `SkillSwap`, `Bounty`, `Team`, `Bundle`, `BundleItem`.

`HousingListing`, `JobListing`, `ServiceListing`, `ServiceQuote`, `CommunityPost`, `CommunityComment`, `CommunityReaction`, `CommunityEvent`, `LostFoundItem`, and `Giveaway` are implemented (see above). The older names `ServiceProviderProfile` and `ServiceOffer` were not added. Housing, jobs, services, and community screens still read `src/data/index.ts` until the wiring PR.

### Target constraints worth keeping when those tables are added

- UUID primary keys, `createdAt` / `updatedAt`, and `deletedAt` on user-generated content that can be moderated.
- Unique active conversation membership.
- One `Review` per `(transactionId, authorId)`.
- Check constraints for non-negative cents and legal status values (enums already cover status).
- Radius search uses `ST_DWithin` on `geog`. The PostGIS behavior is covered by `listings.integration.spec.ts` and `migrations/0015-postgis.integration.spec.ts`, which run in the CI integration job against `postgis/postgis:16-3.4`. Do not treat that job as passed until it has run on the commit.
- Full-text index on listing and request text as ordinary Postgres text search. Not embeddings.

### Schema rows that still have no writer

Accept creates `Conversation`, `ConversationParticipant`, `Transaction`, and `TransactionParticipant`. `POST /reviews` writes `Review`. These still have no insert route:

| Model | Needed for |
| --- | --- |
| `Appointment` | Dashboard meetup cards |
| `RequestMatch` | Any "matches" list (deterministic, not semantic) |
| `PriceHistory` | Saved Items price alerts without the fake $100 drop |
| `ListingImage` | Create Listing photos |
