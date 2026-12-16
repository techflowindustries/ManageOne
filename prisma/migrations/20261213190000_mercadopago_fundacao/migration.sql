-- ===========================================================================
-- Mercado Pago - fundacao (Fase 1)
--
-- ATENCAO: esta migracao foi CRIADA mas NAO FOI APLICADA em nenhum banco.
-- Enquanto ela nao for aplicada, o build novo consultaria colunas que ainda
-- nao existem. Aplique apenas quando o codigo que usa os campos novos estiver
-- pronto (Fase 2) e nunca junto com um deploy nao testado.
--
-- Nenhum dado existente e alterado ou removido: apenas colunas novas,
-- nullable ou com default, e uma tabela nova.
-- ===========================================================================

-- Forma de cobranca por empresa (Pix manual ou cartao recorrente).
CREATE TYPE "BillingMode" AS ENUM ('PIX_MANUAL', 'CARD_RECURRING');

-- Cartao no Checkout Transparente (Orders API).
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARTAO';

-- Assinatura recorrente no provedor.
ALTER TABLE "Subscription"
  ADD COLUMN "billingMode" "BillingMode" NOT NULL DEFAULT 'PIX_MANUAL',
  ADD COLUMN "providerPreapprovalId" TEXT,
  ADD COLUMN "providerStatus" TEXT,
  ADD COLUMN "cardBrand" TEXT,
  ADD COLUMN "cardLast4" TEXT,
  ADD COLUMN "nextChargeAt" TIMESTAMP(3),
  ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "Subscription_providerPreapprovalId_key"
  ON "Subscription"("providerPreapprovalId");
CREATE INDEX "Subscription_nextChargeAt_idx"
  ON "Subscription"("nextChargeAt");

-- Cobrancas via Orders API e cobrancas recorrentes.
ALTER TABLE "Payment"
  ADD COLUMN "providerOrderId" TEXT,
  ADD COLUMN "providerAuthorizedPaymentId" TEXT,
  ADD COLUMN "providerStatus" TEXT,
  ADD COLUMN "providerStatusDetail" TEXT,
  ADD COLUMN "pixTicketUrl" TEXT;

CREATE UNIQUE INDEX "Payment_providerOrderId_key"
  ON "Payment"("providerOrderId");
CREATE UNIQUE INDEX "Payment_providerAuthorizedPaymentId_key"
  ON "Payment"("providerAuthorizedPaymentId");

-- Deduplicacao de notificacoes do provedor.
CREATE TABLE "WebhookEvent" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "resourceId" TEXT NOT NULL,
  "eventId" TEXT,
  "action" TEXT,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "result" TEXT,
  CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WebhookEvent_dedupeKey_key" ON "WebhookEvent"("dedupeKey");
CREATE INDEX "WebhookEvent_topic_resourceId_idx" ON "WebhookEvent"("topic", "resourceId");
CREATE INDEX "WebhookEvent_receivedAt_idx" ON "WebhookEvent"("receivedAt");
CREATE INDEX "WebhookEvent_provider_idx" ON "WebhookEvent"("provider");
