-- Manage One Intelligence Core — Etapa 1
-- Migration aditiva e não destrutiva: preserva integralmente todos os dados
-- existentes em AiConversation, AiMessage, AiUsage e demais tabelas.
--
-- Reversibilidade (rollback manual se necessário):
--   DROP TABLE IF EXISTS "AiPermissionSetting";
--   DROP TABLE IF EXISTS "AiUsageLog";
--   DROP TABLE IF EXISTS "AiSettings";
--   DROP TYPE IF EXISTS "AiRequestStatus";
--   ALTER TABLE "AiMessage" DROP COLUMN IF EXISTS "provider", DROP COLUMN IF EXISTS "latencyMs";
--   DROP INDEX IF EXISTS "AiConversation_companyId_userId_archivedAt_idx";
--   ALTER TABLE "AiConversation" DROP COLUMN IF EXISTS "agentDomain", DROP COLUMN IF EXISTS "archivedAt", DROP COLUMN IF EXISTS "lastMessageAt", DROP COLUMN IF EXISTS "metadata";

-- CreateEnum
CREATE TYPE "AiRequestStatus" AS ENUM ('SUCCESS', 'ERROR', 'BLOCKED', 'RATE_LIMITED', 'TIMEOUT', 'PROVIDER_UNAVAILABLE');

-- AlterTable AiConversation
ALTER TABLE "AiConversation"
  ADD COLUMN "agentDomain" TEXT,
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "lastMessageAt" TIMESTAMP(3),
  ADD COLUMN "metadata" JSONB;

-- AlterTable AiMessage
ALTER TABLE "AiMessage"
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "latencyMs" INTEGER;

-- CreateTable AiSettings
CREATE TABLE "AiSettings" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "provider" TEXT,
  "model" TEXT,
  "temperature" DOUBLE PRECISION,
  "maxTokens" INTEGER,
  "contextLimit" INTEGER,
  "rateLimitPerMinute" INTEGER,
  "allowedDomains" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AiSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable AiUsageLog
CREATE TABLE "AiUsageLog" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "conversationId" TEXT,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "agentDomain" TEXT,
  "status" "AiRequestStatus" NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "totalTokens" INTEGER,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AiUsageLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable AiPermissionSetting
CREATE TABLE "AiPermissionSetting" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "role" "CompanyRole" NOT NULL,
  "canUseAi" BOOLEAN NOT NULL DEFAULT true,
  "allowedReadTools" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "allowedWriteTools" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "requireApprovalForWrites" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AiPermissionSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiConversation_companyId_userId_archivedAt_idx" ON "AiConversation"("companyId", "userId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiSettings_companyId_key" ON "AiSettings"("companyId");

-- CreateIndex
CREATE INDEX "AiUsageLog_companyId_createdAt_idx" ON "AiUsageLog"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageLog_companyId_userId_createdAt_idx" ON "AiUsageLog"("companyId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageLog_companyId_status_createdAt_idx" ON "AiUsageLog"("companyId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageLog_provider_model_createdAt_idx" ON "AiUsageLog"("provider", "model", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiPermissionSetting_companyId_role_key" ON "AiPermissionSetting"("companyId", "role");

-- CreateIndex
CREATE INDEX "AiPermissionSetting_companyId_idx" ON "AiPermissionSetting"("companyId");

-- AddForeignKey
ALTER TABLE "AiSettings"
  ADD CONSTRAINT "AiSettings_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsageLog"
  ADD CONSTRAINT "AiUsageLog_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsageLog"
  ADD CONSTRAINT "AiUsageLog_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey (isolamento multiempresa via Membership)
ALTER TABLE "AiUsageLog"
  ADD CONSTRAINT "AiUsageLog_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId") REFERENCES "Membership"("companyId", "userId")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsageLog"
  ADD CONSTRAINT "AiUsageLog_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiPermissionSetting"
  ADD CONSTRAINT "AiPermissionSetting_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
