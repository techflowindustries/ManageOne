-- Cobrança Pix automática (Mercado Pago).
-- Cada cobrança guarda o identificador no provedor, o QR e a validade.
-- O índice único em providerPaymentId garante que o mesmo pagamento do provedor
-- nunca seja aplicado duas vezes (idempotência do webhook).

ALTER TABLE "Payment" ADD COLUMN "provider" TEXT;
ALTER TABLE "Payment" ADD COLUMN "providerPaymentId" TEXT;
ALTER TABLE "Payment" ADD COLUMN "pixCode" TEXT;
ALTER TABLE "Payment" ADD COLUMN "pixQrBase64" TEXT;
ALTER TABLE "Payment" ADD COLUMN "pixExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Payment_providerPaymentId_key" ON "Payment"("providerPaymentId");
