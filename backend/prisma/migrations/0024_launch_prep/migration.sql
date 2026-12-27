-- Milestones 18 and 19: email headers (unsubscribe), consent to the terms at
-- sign-up, and private beta invites.

-- AlterTable
ALTER TABLE "EmailOutbox" ADD COLUMN     "headers" JSONB;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "betaInviteId" UUID,
ADD COLUMN     "termsAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "termsVersion" TEXT;

-- CreateTable
CREATE TABLE "BetaInvite" (
    "id" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BetaInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BetaInvite_codeHash_key" ON "BetaInvite"("codeHash");

-- CreateIndex
CREATE INDEX "BetaInvite_createdAt_idx" ON "BetaInvite"("createdAt");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_betaInviteId_fkey" FOREIGN KEY ("betaInviteId") REFERENCES "BetaInvite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BetaInvite" ADD CONSTRAINT "BetaInvite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A use can never be counted past the limit, even by a direct write.
ALTER TABLE "BetaInvite" ADD CONSTRAINT "BetaInvite_uses_check" CHECK ("maxUses" >= 1 AND "uses" >= 0 AND "uses" <= "maxUses");
