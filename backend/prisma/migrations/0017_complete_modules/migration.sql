/*
  Milestone 16. Additive only: new enum values, nullable columns and two new
  tables. The one write to existing rows, at the end, fills coordinates that
  were NULL; it never changes a coordinate that was already there.
*/

-- AlterEnum
ALTER TYPE "ListingStatus" ADD VALUE 'RESERVED';

-- AlterEnum
ALTER TYPE "QuoteStatus" ADD VALUE 'DECLINED';

-- AlterTable
ALTER TABLE "CommunityEvent" ADD COLUMN     "startsAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ServiceQuote" ADD COLUMN     "priceCents" INTEGER;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "listingOfferId" UUID;

-- AlterTable
ALTER TABLE "TransactionMilestone" ADD COLUMN     "actorId" UUID,
ADD COLUMN     "note" TEXT;

-- CreateTable
CREATE TABLE "ListingOffer" (
    "id" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "buyerId" UUID NOT NULL,
    "amountCents" INTEGER,
    "proposedById" UUID NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ListingOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListingOfferRevision" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "fromUserId" UUID NOT NULL,
    "amountCents" INTEGER,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ListingOfferRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ListingOffer_listingId_status_createdAt_idx" ON "ListingOffer"("listingId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ListingOffer_buyerId_status_createdAt_idx" ON "ListingOffer"("buyerId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ListingOfferRevision_offerId_createdAt_idx" ON "ListingOfferRevision"("offerId", "createdAt");

-- CreateIndex
CREATE INDEX "CommunityEvent_status_startsAt_idx" ON "CommunityEvent"("status", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_listingOfferId_key" ON "Transaction"("listingOfferId");

-- AddForeignKey
ALTER TABLE "ListingOffer" ADD CONSTRAINT "ListingOffer_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListingOffer" ADD CONSTRAINT "ListingOffer_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListingOfferRevision" ADD CONSTRAINT "ListingOfferRevision_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ListingOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_listingOfferId_fkey" FOREIGN KEY ("listingOfferId") REFERENCES "ListingOffer"("id") ON DELETE SET NULL ON UPDATE CASCADE;


/*
  Approximate locations for posts written before the API set them.

  Radius search skips a row without coordinates, and no form ever sent any.
  Each row gets the center of the neighborhood it names, or of Atlanta when
  it names only the city. These are the points in
  backend/src/common/neighborhoods.ts, never an address. The geography
  triggers from 0015 fill "geog" from this update.
*/
CREATE TEMP TABLE "_center" ("name" TEXT, "lat" NUMERIC(9,6), "lng" NUMERIC(9,6)) ON COMMIT DROP;
INSERT INTO "_center" VALUES
  ('inman park', 33.76, -84.35),
  ('decatur', 33.77, -84.30),
  ('midtown', 33.78, -84.38),
  ('west midtown', 33.79, -84.41),
  ('buckhead', 33.84, -84.38),
  ('grant park', 33.74, -84.37),
  ('little five points', 33.76, -84.35),
  ('little 5 points', 33.76, -84.35),
  ('east atlanta', 33.74, -84.34),
  ('east atl', 33.74, -84.34),
  ('westside', 33.79, -84.41),
  ('ponce city market', 33.77, -84.37),
  ('candler park', 33.76, -84.34),
  ('atlanta', 33.75, -84.39);

CREATE FUNCTION pg_temp.center_of(place TEXT) RETURNS "_center" LANGUAGE sql STABLE AS $$
  SELECT c FROM "_center" c
  WHERE lower(place) ~ ('\m' || c."name" || '\M')
  -- The city is the fallback, and the longest name wins otherwise.
  ORDER BY (c."name" = 'atlanta'), length(c."name") DESC
  LIMIT 1
$$;

UPDATE "Listing" SET
  "latitude" = (pg_temp.center_of(concat_ws(', ', "neighborhood", "city")))."lat",
  "longitude" = (pg_temp.center_of(concat_ws(', ', "neighborhood", "city")))."lng"
WHERE "latitude" IS NULL AND "longitude" IS NULL;

UPDATE "NeedRequest" SET
  "latitude" = (pg_temp.center_of(concat_ws(', ', "neighborhood", "city")))."lat",
  "longitude" = (pg_temp.center_of(concat_ws(', ', "neighborhood", "city")))."lng"
WHERE "latitude" IS NULL AND "longitude" IS NULL;

UPDATE "HousingListing" SET
  "latitude" = (pg_temp.center_of(concat_ws(', ', "neighborhood", "city")))."lat",
  "longitude" = (pg_temp.center_of(concat_ws(', ', "neighborhood", "city")))."lng"
WHERE "latitude" IS NULL AND "longitude" IS NULL;

UPDATE "JobListing" SET
  "latitude" = (pg_temp.center_of("location"))."lat",
  "longitude" = (pg_temp.center_of("location"))."lng"
WHERE "latitude" IS NULL AND "longitude" IS NULL;

UPDATE "ServiceListing" SET
  "latitude" = (pg_temp.center_of("location"))."lat",
  "longitude" = (pg_temp.center_of("location"))."lng"
WHERE "latitude" IS NULL AND "longitude" IS NULL;
