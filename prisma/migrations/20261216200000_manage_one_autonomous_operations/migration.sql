-- Manage One Autonomous Operations — Etapa 3
-- Migration incremental, aditiva e reversível: preserva 100% dos dados existentes
-- das Etapas 1 e 2 e dos módulos do ManageOne.
--
-- Reversibilidade (rollback manual se necessário):
--   DROP TABLE IF EXISTS "AutonomousAuditLog";
--   DROP TABLE IF EXISTS "AutonomousApproval";
--   DROP TABLE IF EXISTS "AutonomousTaskStep";
--   DROP TABLE IF EXISTS "AutonomousTask";
--   DROP TABLE IF EXISTS "AutonomousSchedule";
--   DROP TABLE IF EXISTS "AutonomousPolicy";
--   DROP TYPE IF EXISTS "AutonomousScheduleFrequency";
--   DROP TYPE IF EXISTS "AutonomousApprovalStatus";
--   DROP TYPE IF EXISTS "AutonomousRiskLevel";
--   DROP TYPE IF EXISTS "AutonomousTaskStatus";

-- CreateEnum
CREATE TYPE "AutonomousTaskStatus" AS ENUM (
  'PENDING',
  'PLANNING',
  'WAITING_APPROVAL',
  'APPROVED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'PARTIALLY_COMPLETED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED'
);

CREATE TYPE "AutonomousRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

CREATE TYPE "AutonomousApprovalStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED'
);

CREATE TYPE "AutonomousScheduleFrequency" AS ENUM ('ONCE', 'DAILY', 'WEEKLY', 'MONTHLY');

-- CreateTable AutonomousPolicy
CREATE TABLE "AutonomousPolicy" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "policyVersion" INTEGER NOT NULL DEFAULT 1,
  "autonomyLevel" INTEGER NOT NULL DEFAULT 1,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "allowedAgents" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "allowedOperations" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "approvalRequiredOps" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "maxFinancialCents" INTEGER NOT NULL DEFAULT 0,
  "maxQuantityPerOperation" INTEGER NOT NULL DEFAULT 50,
  "maxConcurrentTasks" INTEGER NOT NULL DEFAULT 3,
  "maxStepsPerPlan" INTEGER NOT NULL DEFAULT 6,
  "maxDailyExecutions" INTEGER NOT NULL DEFAULT 30,
  "maxExternalMessagesDay" INTEGER NOT NULL DEFAULT 0,
  "maxScheduledAutomations" INTEGER NOT NULL DEFAULT 10,
  "allowedHoursStart" INTEGER NOT NULL DEFAULT 0,
  "allowedHoursEnd" INTEGER NOT NULL DEFAULT 23,
  "allowedDaysOfWeek" INTEGER[] DEFAULT ARRAY[0, 1, 2, 3, 4, 5, 6]::INTEGER[],
  "allowedChannels" TEXT[] DEFAULT ARRAY['INTERNAL']::TEXT[],
  "approverRoles" "CompanyRole"[] DEFAULT ARRAY['PROPRIETARIO', 'ADMINISTRADOR']::"CompanyRole"[],
  "notifyOnApproval" BOOLEAN NOT NULL DEFAULT true,
  "notifyOnCompletion" BOOLEAN NOT NULL DEFAULT true,
  "notifyOnFailure" BOOLEAN NOT NULL DEFAULT true,
  "emergencyStop" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AutonomousPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable AutonomousSchedule
CREATE TABLE "AutonomousSchedule" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "requestPrompt" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "frequency" "AutonomousScheduleFrequency" NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endsAt" TIMESTAMP(3),
  "nextRunAt" TIMESTAMP(3),
  "lastRunAt" TIMESTAMP(3),
  "lastStatus" "AutonomousTaskStatus",
  "lastError" TEXT,
  "runCount" INTEGER NOT NULL DEFAULT 0,
  "maxRuns" INTEGER,
  "lockedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AutonomousSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable AutonomousTask
CREATE TABLE "AutonomousTask" (
  "id" TEXT NOT NULL,
  "correlationId" TEXT NOT NULL,
  "idempotencyKey" TEXT,
  "companyId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "scheduleId" TEXT,
  "title" TEXT NOT NULL,
  "originalRequest" TEXT NOT NULL,
  "planSummary" TEXT,
  "primaryAgentId" TEXT NOT NULL,
  "moduleKey" TEXT,
  "status" "AutonomousTaskStatus" NOT NULL DEFAULT 'PENDING',
  "priority" "Priority" NOT NULL DEFAULT 'MEDIA',
  "riskLevel" "AutonomousRiskLevel" NOT NULL DEFAULT 'LOW',
  "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
  "policyVersion" INTEGER NOT NULL DEFAULT 1,
  "source" TEXT NOT NULL DEFAULT 'UI',
  "result" JSONB,
  "errorMessage" TEXT,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "durationMs" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AutonomousTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable AutonomousTaskStep
CREATE TABLE "AutonomousTaskStep" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "stepOrder" INTEGER NOT NULL,
  "operationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "parameters" JSONB NOT NULL,
  "parametersHash" TEXT NOT NULL,
  "dependsOnStepIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" "AutonomousTaskStatus" NOT NULL DEFAULT 'PENDING',
  "riskLevel" "AutonomousRiskLevel" NOT NULL DEFAULT 'LOW',
  "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 2,
  "result" JSONB,
  "errorMessage" TEXT,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "durationMs" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AutonomousTaskStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable AutonomousApproval
CREATE TABLE "AutonomousApproval" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "stepId" TEXT NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "approverUserId" TEXT,
  "operationId" TEXT NOT NULL,
  "operationName" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "parameters" JSONB NOT NULL,
  "parametersHash" TEXT NOT NULL,
  "changesSummary" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "recipientsSummary" TEXT,
  "estimatedImpact" TEXT,
  "risks" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "requiredRoles" "CompanyRole"[] DEFAULT ARRAY['PROPRIETARIO', 'ADMINISTRADOR']::"CompanyRole"[],
  "riskLevel" "AutonomousRiskLevel" NOT NULL DEFAULT 'MEDIUM',
  "status" "AutonomousApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "rejectionReason" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AutonomousApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable AutonomousAuditLog
CREATE TABLE "AutonomousAuditLog" (
  "id" TEXT NOT NULL,
  "correlationId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "taskId" TEXT,
  "stepId" TEXT,
  "actorUserId" TEXT,
  "approverUserId" TEXT,
  "agentId" TEXT,
  "operationId" TEXT,
  "action" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "parameters" JSONB,
  "previousState" JSONB,
  "nextState" JSONB,
  "errorMessage" TEXT,
  "source" TEXT NOT NULL DEFAULT 'UI',
  "policyVersion" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AutonomousAuditLog_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE UNIQUE INDEX "AutonomousPolicy_companyId_key" ON "AutonomousPolicy"("companyId");
CREATE INDEX "AutonomousSchedule_companyId_enabled_nextRunAt_idx" ON "AutonomousSchedule"("companyId", "enabled", "nextRunAt");
CREATE INDEX "AutonomousSchedule_enabled_nextRunAt_idx" ON "AutonomousSchedule"("enabled", "nextRunAt");
CREATE UNIQUE INDEX "AutonomousTask_correlationId_key" ON "AutonomousTask"("correlationId");
CREATE UNIQUE INDEX "AutonomousTask_companyId_idempotencyKey_key" ON "AutonomousTask"("companyId", "idempotencyKey");
CREATE INDEX "AutonomousTask_companyId_status_createdAt_idx" ON "AutonomousTask"("companyId", "status", "createdAt");
CREATE INDEX "AutonomousTask_companyId_userId_createdAt_idx" ON "AutonomousTask"("companyId", "userId", "createdAt");
CREATE INDEX "AutonomousTask_companyId_createdAt_idx" ON "AutonomousTask"("companyId", "createdAt");
CREATE INDEX "AutonomousTaskStep_taskId_stepOrder_idx" ON "AutonomousTaskStep"("taskId", "stepOrder");
CREATE INDEX "AutonomousTaskStep_companyId_status_idx" ON "AutonomousTaskStep"("companyId", "status");
CREATE INDEX "AutonomousApproval_companyId_status_expiresAt_idx" ON "AutonomousApproval"("companyId", "status", "expiresAt");
CREATE INDEX "AutonomousApproval_taskId_idx" ON "AutonomousApproval"("taskId");
CREATE INDEX "AutonomousAuditLog_companyId_createdAt_idx" ON "AutonomousAuditLog"("companyId", "createdAt");
CREATE INDEX "AutonomousAuditLog_companyId_taskId_createdAt_idx" ON "AutonomousAuditLog"("companyId", "taskId", "createdAt");
CREATE INDEX "AutonomousAuditLog_correlationId_idx" ON "AutonomousAuditLog"("correlationId");

-- ForeignKeys
ALTER TABLE "AutonomousPolicy"
  ADD CONSTRAINT "AutonomousPolicy_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousSchedule"
  ADD CONSTRAINT "AutonomousSchedule_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousSchedule"
  ADD CONSTRAINT "AutonomousSchedule_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousSchedule"
  ADD CONSTRAINT "AutonomousSchedule_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId") REFERENCES "Membership"("companyId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousTask"
  ADD CONSTRAINT "AutonomousTask_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousTask"
  ADD CONSTRAINT "AutonomousTask_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousTask"
  ADD CONSTRAINT "AutonomousTask_companyId_userId_membership_fkey"
  FOREIGN KEY ("companyId", "userId") REFERENCES "Membership"("companyId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousTask"
  ADD CONSTRAINT "AutonomousTask_scheduleId_fkey"
  FOREIGN KEY ("scheduleId") REFERENCES "AutonomousSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AutonomousTaskStep"
  ADD CONSTRAINT "AutonomousTaskStep_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "AutonomousTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "AutonomousTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_stepId_fkey"
  FOREIGN KEY ("stepId") REFERENCES "AutonomousTaskStep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_requestedByUserId_fkey"
  FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_approverUserId_fkey"
  FOREIGN KEY ("approverUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "AutonomousTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
