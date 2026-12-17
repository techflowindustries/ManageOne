-- Manage One Autonomous Operations — Etapa 3 (Hardening de Integridade Multiempresa e Auditoria Append-Only)
-- Migration aditiva e compatível com dados existentes:
--   1) Valida ausência de vínculos cruzados entre empresas antes de aplicar FKs compostas.
--   2) Garante integridade referencial multiempresa diretamente no PostgreSQL via FKs compostas.
--   3) Protege AutonomousAuditLog como tabela append-only via trigger BEFORE UPDATE OR DELETE
--      e constraints ON DELETE RESTRICT.

-- =========================================================================
-- 1. Validação prévia de integridade entre empresas (aborta se houver dados cruzados)
-- =========================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "AutonomousTask" t
    JOIN "AutonomousSchedule" s ON s."id" = t."scheduleId"
    WHERE t."scheduleId" IS NOT NULL AND t."companyId" <> s."companyId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity check failed: AutonomousTask.scheduleId references another company';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "AutonomousTaskStep" st
    JOIN "AutonomousTask" t ON t."id" = st."taskId"
    WHERE st."companyId" <> t."companyId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity check failed: AutonomousTaskStep.taskId references another company';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "AutonomousApproval" a
    JOIN "AutonomousTask" t ON t."id" = a."taskId"
    WHERE a."companyId" <> t."companyId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity check failed: AutonomousApproval.taskId references another company';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "AutonomousApproval" a
    JOIN "AutonomousTaskStep" st ON st."id" = a."stepId"
    WHERE a."companyId" <> st."companyId" OR a."taskId" <> st."taskId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity check failed: AutonomousApproval.stepId references another company or task';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "AutonomousAuditLog" l
    JOIN "AutonomousTask" t ON t."id" = l."taskId"
    WHERE l."taskId" IS NOT NULL AND l."companyId" <> t."companyId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity check failed: AutonomousAuditLog.taskId references another company';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "AutonomousAuditLog" l
    JOIN "AutonomousTaskStep" st ON st."id" = l."stepId"
    WHERE l."stepId" IS NOT NULL AND l."companyId" <> st."companyId"
  ) THEN
    RAISE EXCEPTION 'Tenant integrity check failed: AutonomousAuditLog.stepId references another company';
  END IF;
END $$;

-- =========================================================================
-- 2. Índices únicos compostos para chaves referenciadas por empresa
-- =========================================================================
CREATE UNIQUE INDEX "AutonomousSchedule_companyId_id_key" ON "AutonomousSchedule"("companyId", "id");
CREATE UNIQUE INDEX "AutonomousTask_companyId_id_key" ON "AutonomousTask"("companyId", "id");
CREATE UNIQUE INDEX "AutonomousTaskStep_companyId_id_key" ON "AutonomousTaskStep"("companyId", "id");
CREATE UNIQUE INDEX "AutonomousTaskStep_companyId_taskId_id_key" ON "AutonomousTaskStep"("companyId", "taskId", "id");

-- =========================================================================
-- 3. Substituição das FKs simples por FKs compostas multiempresa
-- =========================================================================

-- AutonomousTask -> AutonomousSchedule (mesma empresa)
ALTER TABLE "AutonomousTask" DROP CONSTRAINT IF EXISTS "AutonomousTask_scheduleId_fkey";
ALTER TABLE "AutonomousTask"
  ADD CONSTRAINT "AutonomousTask_companyId_scheduleId_tenant_fkey"
  FOREIGN KEY ("companyId", "scheduleId")
  REFERENCES "AutonomousSchedule"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AutonomousTaskStep -> AutonomousTask (mesma empresa)
ALTER TABLE "AutonomousTaskStep" DROP CONSTRAINT IF EXISTS "AutonomousTaskStep_taskId_fkey";
ALTER TABLE "AutonomousTaskStep"
  ADD CONSTRAINT "AutonomousTaskStep_companyId_taskId_tenant_fkey"
  FOREIGN KEY ("companyId", "taskId")
  REFERENCES "AutonomousTask"("companyId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- AutonomousApproval -> AutonomousTask & AutonomousTaskStep (mesma empresa e mesma tarefa) + Membership
ALTER TABLE "AutonomousApproval" DROP CONSTRAINT IF EXISTS "AutonomousApproval_taskId_fkey";
ALTER TABLE "AutonomousApproval" DROP CONSTRAINT IF EXISTS "AutonomousApproval_stepId_fkey";

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_companyId_taskId_tenant_fkey"
  FOREIGN KEY ("companyId", "taskId")
  REFERENCES "AutonomousTask"("companyId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_companyId_taskId_stepId_tenant_fkey"
  FOREIGN KEY ("companyId", "taskId", "stepId")
  REFERENCES "AutonomousTaskStep"("companyId", "taskId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_companyId_requestedByUserId_membership_fkey"
  FOREIGN KEY ("companyId", "requestedByUserId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AutonomousApproval"
  ADD CONSTRAINT "AutonomousApproval_companyId_approverUserId_membership_fkey"
  FOREIGN KEY ("companyId", "approverUserId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AutonomousAuditLog -> Company, AutonomousTask, AutonomousTaskStep e Membership com ON DELETE RESTRICT
ALTER TABLE "AutonomousAuditLog" DROP CONSTRAINT IF EXISTS "AutonomousAuditLog_companyId_fkey";
ALTER TABLE "AutonomousAuditLog" DROP CONSTRAINT IF EXISTS "AutonomousAuditLog_taskId_fkey";

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_companyId_fkey"
  FOREIGN KEY ("companyId")
  REFERENCES "Company"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_companyId_taskId_tenant_fkey"
  FOREIGN KEY ("companyId", "taskId")
  REFERENCES "AutonomousTask"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_companyId_stepId_tenant_fkey"
  FOREIGN KEY ("companyId", "stepId")
  REFERENCES "AutonomousTaskStep"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_companyId_actorUserId_membership_fkey"
  FOREIGN KEY ("companyId", "actorUserId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AutonomousAuditLog"
  ADD CONSTRAINT "AutonomousAuditLog_companyId_approverUserId_membership_fkey"
  FOREIGN KEY ("companyId", "approverUserId")
  REFERENCES "Membership"("companyId", "userId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- =========================================================================
-- 4. Proteção append-only da tabela AutonomousAuditLog (bloqueia UPDATE e DELETE)
--    Nota operacional: superusuários ou roles com privilégio ALTER TABLE/DROP TRIGGER
--    no PostgreSQL ainda podem administrar DDL; a role da aplicação não tem permissão
--    para mutar registros em execução normal.
-- =========================================================================
CREATE OR REPLACE FUNCTION prevent_autonomous_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'AutonomousAuditLog is append-only: % operations are forbidden', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS "AutonomousAuditLog_append_only_trigger" ON "AutonomousAuditLog";

CREATE TRIGGER "AutonomousAuditLog_append_only_trigger"
BEFORE UPDATE OR DELETE ON "AutonomousAuditLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_autonomous_audit_log_mutation();
