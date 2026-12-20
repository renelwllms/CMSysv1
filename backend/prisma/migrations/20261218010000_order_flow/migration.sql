ALTER TABLE "Order" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'CASHIER';
UPDATE "Order" SET "source" = 'QR' WHERE "checkoutKey" IS NOT NULL;
ALTER TABLE "CheckoutSettings"
  ADD COLUMN "readyMessagesEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "templateReadyId" TEXT NOT NULL DEFAULT 'octopus_order_ready',
  ADD COLUMN "templateReadyEn" TEXT NOT NULL DEFAULT 'octopus_order_ready';
ALTER TABLE "KitchenPrinter" ADD COLUMN "destination" TEXT NOT NULL DEFAULT 'KITCHEN';
CREATE UNIQUE INDEX "KitchenPrinter_destination_key" ON "KitchenPrinter"("destination");
ALTER TABLE "KitchenPrintJob"
  ADD COLUMN "destination" TEXT NOT NULL DEFAULT 'KITCHEN',
  ADD COLUMN "ticketType" TEXT NOT NULL DEFAULT 'PREPARATION';
UPDATE "KitchenPrintJob" SET "ticketType" = 'TEST' WHERE kind = 'TEST';
