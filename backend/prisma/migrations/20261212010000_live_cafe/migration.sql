BEGIN;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "recoveryCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "totpCounter" BIGINT,
ADD COLUMN     "totpSecret" TEXT;

-- AlterTable
ALTER TABLE "Order" ALTER COLUMN "customerPhone" DROP NOT NULL;

-- CreateTable
CREATE TABLE "AuthGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "secret" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "freshUntil" TIMESTAMP(3),

    CONSTRAINT "AuthGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactRequest" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "company" TEXT,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactRateLimit" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContactRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "KitchenStation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "codeHash" TEXT,
    "deviceHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "pairedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),

    CONSTRAINT "KitchenStation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenStationAction" (
    "id" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KitchenStationAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenPrinter" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "agentHash" TEXT,
    "lastSeenAt" TIMESTAMP(3),
    "testedAt" TIMESTAMP(3),

    CONSTRAINT "KitchenPrinter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenPrintJob" (
    "id" TEXT NOT NULL,
    "orderId" TEXT,
    "originalKey" TEXT,
    "kind" TEXT NOT NULL,
    "ticket" TEXT NOT NULL,
    "requestedBy" TEXT,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "claimHash" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "KitchenPrintJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuthGrant_userId_kind_idx" ON "AuthGrant"("userId", "kind");

-- CreateIndex
CREATE INDEX "AuthGrant_expiresAt_idx" ON "AuthGrant"("expiresAt");

-- CreateIndex
CREATE INDEX "ContactRequest_sentAt_nextAttempt_idx" ON "ContactRequest"("sentAt", "nextAttempt");

-- CreateIndex
CREATE INDEX "ContactRateLimit_expiresAt_idx" ON "ContactRateLimit"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "KitchenStation_codeHash_key" ON "KitchenStation"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "KitchenStation_deviceHash_key" ON "KitchenStation"("deviceHash");

-- CreateIndex
CREATE UNIQUE INDEX "KitchenPrintJob_originalKey_key" ON "KitchenPrintJob"("originalKey");

-- CreateIndex
CREATE INDEX "KitchenPrintJob_state_availableAt_idx" ON "KitchenPrintJob"("state", "availableAt");

-- AddForeignKey
ALTER TABLE "AuthGrant" ADD CONSTRAINT "AuthGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitchenPrintJob" ADD CONSTRAINT "KitchenPrintJob_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Keep historical staff attribution while retiring shared seed accounts.
UPDATE "User" SET "isActive" = false WHERE "isDemo" OR lower("email") IN (
  'admin@cafe.com', 'manager@cafe.com', 'staff@cafe.com', 'kitchen@cafe.com',
  'demo-admin@cafe.com', 'demo-manager@cafe.com', 'demo-staff@cafe.com', 'demo-kitchen@cafe.com'
);

ALTER TABLE "Order" ADD COLUMN "kitchenEnteredAt" TIMESTAMP(3);
UPDATE "Order" SET "kitchenEnteredAt" = COALESCE("cookingStartedAt", "createdAt")
WHERE "cookingStartedAt" IS NOT NULL OR "status" IN ('WAITING', 'COOKING', 'COMPLETED', 'APPROVED');

COMMIT;
