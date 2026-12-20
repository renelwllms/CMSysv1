BEGIN;

-- CreateTable
CREATE TABLE "WhatsAppConversation" (
    "id" TEXT NOT NULL,
    "businessAccountId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "customerWaId" TEXT NOT NULL,
    "customerName" TEXT,
    "lastInboundAt" TIMESTAMP(3) NOT NULL,
    "lastActivityAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppInboxMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "direction" "WhatsAppMessageDirection" NOT NULL,
    "providerId" TEXT,
    "clientId" TEXT,
    "staffId" TEXT,
    "kind" TEXT NOT NULL,
    "body" TEXT,
    "state" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppInboxMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WhatsAppConversation_businessAccountId_phoneNumberId_lastAc_idx" ON "WhatsAppConversation"("businessAccountId", "phoneNumberId", "lastActivityAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppConversation_businessAccountId_phoneNumberId_custom_key" ON "WhatsAppConversation"("businessAccountId", "phoneNumberId", "customerWaId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppInboxMessage_providerId_key" ON "WhatsAppInboxMessage"("providerId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppInboxMessage_clientId_key" ON "WhatsAppInboxMessage"("clientId");

-- CreateIndex
CREATE INDEX "WhatsAppInboxMessage_conversationId_occurredAt_id_idx" ON "WhatsAppInboxMessage"("conversationId", "occurredAt", "id");

-- AddForeignKey
ALTER TABLE "WhatsAppInboxMessage" ADD CONSTRAINT "WhatsAppInboxMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "WhatsAppConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
