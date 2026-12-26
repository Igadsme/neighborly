/*
  Three new tables and nothing else: following a neighbor, and saving a home or
  a service the way a listing or a job can already be saved. No existing table
  or row changes.
*/

-- CreateTable
CREATE TABLE "HousingSave" (
    "userId" UUID NOT NULL,
    "housingId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HousingSave_pkey" PRIMARY KEY ("userId","housingId")
);

-- CreateTable
CREATE TABLE "ServiceSave" (
    "userId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceSave_pkey" PRIMARY KEY ("userId","serviceId")
);

-- CreateTable
CREATE TABLE "NeighborFollow" (
    "followerId" UUID NOT NULL,
    "followedId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NeighborFollow_pkey" PRIMARY KEY ("followerId","followedId")
);

-- CreateIndex
CREATE INDEX "HousingSave_housingId_idx" ON "HousingSave"("housingId");

-- CreateIndex
CREATE INDEX "ServiceSave_serviceId_idx" ON "ServiceSave"("serviceId");

-- CreateIndex
CREATE INDEX "NeighborFollow_followedId_idx" ON "NeighborFollow"("followedId");

-- AddForeignKey
ALTER TABLE "HousingSave" ADD CONSTRAINT "HousingSave_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HousingSave" ADD CONSTRAINT "HousingSave_housingId_fkey" FOREIGN KEY ("housingId") REFERENCES "HousingListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceSave" ADD CONSTRAINT "ServiceSave_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceSave" ADD CONSTRAINT "ServiceSave_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "ServiceListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborFollow" ADD CONSTRAINT "NeighborFollow_followerId_fkey" FOREIGN KEY ("followerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NeighborFollow" ADD CONSTRAINT "NeighborFollow_followedId_fkey" FOREIGN KEY ("followedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
