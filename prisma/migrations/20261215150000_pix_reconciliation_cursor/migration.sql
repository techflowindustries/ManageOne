CREATE TABLE "PaymentReconciliationCursor" (
  "id" TEXT NOT NULL DEFAULT 'pix',
  "lastCreatedAt" TIMESTAMP(3),
  "lastPaymentId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentReconciliationCursor_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Payment_provider_status_createdAt_id_idx"
  ON "Payment"("provider", "status", "createdAt", "id");
