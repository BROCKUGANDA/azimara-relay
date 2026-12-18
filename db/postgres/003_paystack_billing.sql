-- Paystack gateway billing (additive, non-destructive).
-- Apply after 0001_init.sql. Safe to re-run (IF NOT EXISTS everywhere).
-- The Solana collection path keeps working unchanged: existing rows default
-- to provider 'SOLANA'.

-- AlterTable
ALTER TABLE "SubscriptionInvoice"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'SOLANA',
  ADD COLUMN IF NOT EXISTS "providerReference" TEXT,
  ADD COLUMN IF NOT EXISTS "paidAmount" TEXT,
  ADD COLUMN IF NOT EXISTS "paidCurrency" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionInvoice_providerReference_key"
  ON "SubscriptionInvoice"("providerReference");

-- CreateTable
CREATE TABLE IF NOT EXISTS "PaymentGatewayEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "PaymentGatewayEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentGatewayEvent_provider_eventId_key"
  ON "PaymentGatewayEvent"("provider", "eventId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentGatewayEvent_provider_createdAt_idx"
  ON "PaymentGatewayEvent"("provider", "createdAt");
