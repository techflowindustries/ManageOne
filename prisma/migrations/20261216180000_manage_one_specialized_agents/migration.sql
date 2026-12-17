-- Manage One Specialized AI Agents — Etapa 2
-- Migration incremental, aditiva e reversível: preserva 100% dos dados da Etapa 1
-- e demais tabelas do ManageOne.
--
-- Reversibilidade (rollback manual se necessário):
--   DROP TABLE IF EXISTS "AiAgentExecution";
--   DROP TABLE IF EXISTS "AiAgentConfig";

-- CreateTable AiAgentConfig
CREATE TABLE "AiAgentConfig" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "maxTokens" INTEGER,
  "temperature" DOUBLE PRECISION,
  "contextLimit" INTEGER,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AiAgentConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable AiAgentExecution
CREATE TABLE "AiAgentExecution" (
  "id" TEXT NOT NULL,
  "correlationId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "conversationId" TEXT,
  "primaryAgentId" TEXT NOT NULL,
  "participatingAgentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "routingReason" TEXT NOT NULL,
  "routingMethod" TEXT NOT NULL,
  "toolsUsed" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" "AiRequestStatus" NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "totalTokens" INTEGER,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AiAgentExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiAgentConfig_companyId_agentId_key" ON "AiAgentConfig"("companyId", "agentId");
CREATE INDEX "AiAgentConfig_companyId_idx" ON "AiAgentConfig"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "AiAgentExecution_correlationId_key" ON "AiAgentExecution"("correlationId");
CREATE INDEX "AiAgentExecution_companyId_createdAt_idx" ON "AiAgentExecution"("companyId", "createdAt");
CREATE INDEX "AiAgentExecution_companyId_primaryAgentId_createdAt_idx" ON "AiAgentExecution"("companyId", "primaryAgentId", "createdAt");
CREATE INDEX "AiAgentExecution_companyId_userId_createdAt_idx" ON "AiAgentExecution"("companyId", "userId", "createdAt");
CREATE INDEX "AiAgentExecution_companyId_status_createdAt_idx" ON "AiAgentExecution"("companyId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "AiAgentConfig"
  ADD CONSTRAINT "AiAgentConfig_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAgentExecution"
  ADD CONSTRAINT "AiAgentExecution_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAgentExecution"
  ADD CONSTRAINT "AiAgentExecution_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (isolamento multiempresa via Membership)
ALTER TABLE "AiAgentExecution"
  ADD CONSTRAINT "AiAgentExecution_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId") REFERENCES "Membership"("companyId", "userId")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAgentExecution"
  ADD CONSTRAINT "AiAgentExecution_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
