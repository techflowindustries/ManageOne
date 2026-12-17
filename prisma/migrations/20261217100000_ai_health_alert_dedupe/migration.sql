-- Deduplicação atômica de alertas internos de saúde da IA (Etapa 4).
-- Aditiva: cria apenas a tabela de controle e seus índices/constraint.
CREATE TABLE "AiHealthAlert" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "lastEmittedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AiHealthAlert_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiHealthAlert_companyId_kind_key" ON "AiHealthAlert"("companyId", "kind");
CREATE INDEX "AiHealthAlert_companyId_lastEmittedAt_idx" ON "AiHealthAlert"("companyId", "lastEmittedAt");

ALTER TABLE "AiHealthAlert"
  ADD CONSTRAINT "AiHealthAlert_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
