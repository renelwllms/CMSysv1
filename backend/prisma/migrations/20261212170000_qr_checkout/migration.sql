-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderStatus" ADD VALUE 'AWAITING_PAYMENT';
ALTER TYPE "OrderStatus" ADD VALUE 'EXPIRED';
ALTER TYPE "OrderStatus" ADD VALUE 'READY';

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "modifiers" JSONB;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "activePaymentUntil" TIMESTAMP(3),
ADD COLUMN     "cashierName" TEXT,
ADD COLUMN     "checkoutDetails" JSONB,
ADD COLUMN     "checkoutDigest" TEXT,
ADD COLUMN     "checkoutDiscount" DECIMAL(10,2),
ADD COLUMN     "checkoutKey" TEXT,
ADD COLUMN     "checkoutMethod" TEXT,
ADD COLUMN     "checkoutService" DECIMAL(10,2),
ADD COLUMN     "checkoutSubtotal" DECIMAL(10,2),
ADD COLUMN     "checkoutTax" DECIMAL(10,2),
ADD COLUMN     "consentAt" TIMESTAMP(3),
ADD COLUMN     "consentStatus" TEXT,
ADD COLUMN     "consentVersion" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "proofRejection" TEXT,
ADD COLUMN     "proofReviewUntil" TIMESTAMP(3),
ADD COLUMN     "readyAt" TIMESTAMP(3),
ADD COLUMN     "receiptNumber" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "productSnapshot" JSONB;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "cashTendered" DECIMAL(10,2),
ADD COLUMN     "cashierId" TEXT,
ADD COLUMN     "changeDue" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "CheckoutSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "counterEnabled" BOOLEAN NOT NULL DEFAULT true,
    "qrisEnabled" BOOLEAN NOT NULL DEFAULT false,
    "transferEnabled" BOOLEAN NOT NULL DEFAULT false,
    "proofUploadsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "expiryMinutes" INTEGER NOT NULL DEFAULT 30,
    "reviewMinutes" INTEGER NOT NULL DEFAULT 30,
    "qrisAssetId" TEXT,
    "counterId" TEXT,
    "counterEn" TEXT,
    "qrisId" TEXT,
    "qrisEn" TEXT,
    "transferId" TEXT,
    "transferEn" TEXT,
    "orderMessagesEnabled" BOOLEAN NOT NULL DEFAULT false,
    "receiptMessagesEnabled" BOOLEAN NOT NULL DEFAULT false,
    "kitchenSound" BOOLEAN NOT NULL DEFAULT true,
    "cashierSound" BOOLEAN NOT NULL DEFAULT true,
    "receiptAccent" TEXT NOT NULL DEFAULT '#492477',
    "receiptLogoAssetId" TEXT,
    "receiptBusinessName" TEXT,
    "trayId" TEXT,
    "trayEn" TEXT,
    "templateCounterId" TEXT NOT NULL DEFAULT 'octopus_order_counter',
    "templateCounterEn" TEXT NOT NULL DEFAULT 'octopus_order_counter',
    "templateQrisId" TEXT NOT NULL DEFAULT 'octopus_order_qris',
    "templateQrisEn" TEXT NOT NULL DEFAULT 'octopus_order_qris',
    "templateTransferId" TEXT NOT NULL DEFAULT 'octopus_order_transfer',
    "templateTransferEn" TEXT NOT NULL DEFAULT 'octopus_order_transfer',
    "templateReceiptId" TEXT NOT NULL DEFAULT 'octopus_payment_receipt',
    "templateReceiptEn" TEXT NOT NULL DEFAULT 'octopus_payment_receipt',

    CONSTRAINT "CheckoutSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutQrisAsset" (
    "id" TEXT NOT NULL,
    "png" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutQrisAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutProof" (
    "id" TEXT NOT NULL,
    "orderId" TEXT,
    "source" TEXT NOT NULL,
    "providerId" TEXT,
    "sender" TEXT,
    "fingerprint" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutProof_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutInbound" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "contextId" TEXT,
    "mediaId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutInbound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutMessage" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "providerId" TEXT,
    "phoneNumberId" TEXT,
    "businessId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CheckoutMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutProof_providerId_key" ON "CheckoutProof"("providerId");

-- CreateIndex
CREATE INDEX "CheckoutProof_status_createdAt_idx" ON "CheckoutProof"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutProof_orderId_fingerprint_key" ON "CheckoutProof"("orderId", "fingerprint");

-- CreateIndex
CREATE INDEX "CheckoutEvent_orderId_createdAt_idx" ON "CheckoutEvent"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "CheckoutInbound_state_nextAttempt_idx" ON "CheckoutInbound"("state", "nextAttempt");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutMessage_providerId_key" ON "CheckoutMessage"("providerId");

-- CreateIndex
CREATE INDEX "CheckoutMessage_status_nextAttempt_idx" ON "CheckoutMessage"("status", "nextAttempt");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutMessage_orderId_kind_key" ON "CheckoutMessage"("orderId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Order_checkoutKey_key" ON "Order"("checkoutKey");

-- CreateIndex
CREATE UNIQUE INDEX "Order_receiptNumber_key" ON "Order"("receiptNumber");

-- CreateIndex
CREATE INDEX "Order_status_expiresAt_idx" ON "Order"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "CheckoutProof" ADD CONSTRAINT "CheckoutProof_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutEvent" ADD CONSTRAINT "CheckoutEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutMessage" ADD CONSTRAINT "CheckoutMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO "CheckoutSettings" ("id") VALUES (1);
