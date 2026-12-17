import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Testes reais de integração com PostgreSQL 16 descartável (via PGlite).
 *
 * Aplica todas as migrations SQL reais de `prisma/migrations/` em ordem cronológica
 * e comprova diretamente no motor PostgreSQL:
 * 1. Integridade referencial multiempresa (FKs compostas bloqueiam vínculos cruzados).
 * 2. Proteção append-only da tabela `AutonomousAuditLog` (INSERT permitido; UPDATE, DELETE e TRUNCATE bloqueados).
 * 3. Índice único parcial de `AutonomousApproval` (no máximo 1 PENDING por etapa; histórico preservado).
 * 4. Atomicidade sob chamadas concorrentes em `AutonomousApproval` e `AutonomousTaskStep`.
 */

function loadAllMigrationsInOrder(): Array<{ name: string; sql: string }> {
  const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
  const dirs = readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  return dirs.map((name) => ({
    name,
    sql: readFileSync(path.join(migrationsRoot, name, "migration.sql"), "utf8"),
  }));
}

describe("PostgreSQL real descartável — Etapa 3 (Constraints multiempresa, Auditoria append-only e Atomicidade)", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    const migrations = loadAllMigrationsInOrder();
    for (const m of migrations) {
      await pg.exec(m.sql);
    }

    // Seed mínimo: 2 empresas, 2 usuários, 2 memberships, 1 schedule/task/step para company_a.
    await pg.exec(`
      INSERT INTO "User" ("id", "name", "email", "passwordHash", "updatedAt")
      VALUES
        ('user_a', 'Alice A', 'alice@empresa-a.test', 'hash_a', NOW()),
        ('user_b', 'Bob B', 'bob@empresa-b.test', 'hash_b', NOW());

      INSERT INTO "Company" ("id", "name", "businessType", "updatedAt")
      VALUES
        ('comp_a', 'Empresa Alpha', 'SERVICOS', NOW()),
        ('comp_b', 'Empresa Beta', 'SERVICOS', NOW());

      INSERT INTO "Membership" ("id", "userId", "companyId", "role", "updatedAt")
      VALUES
        ('mem_a', 'user_a', 'comp_a', 'PROPRIETARIO', NOW()),
        ('mem_b', 'user_b', 'comp_b', 'PROPRIETARIO', NOW());

      INSERT INTO "AutonomousSchedule" ("id", "companyId", "userId", "name", "requestPrompt", "agentId", "frequency", "timezone", "updatedAt")
      VALUES
        ('sched_a', 'comp_a', 'user_a', 'Rotina A', 'Verificar estoque', 'estoque', 'DAILY', 'America/Sao_Paulo', NOW());

      INSERT INTO "AutonomousTask" ("id", "correlationId", "companyId", "userId", "scheduleId", "title", "originalRequest", "primaryAgentId", "status", "updatedAt")
      VALUES
        ('task_a1', 'corr_a1', 'comp_a', 'user_a', 'sched_a', 'Tarefa A1', 'Verificar estoque', 'estoque', 'WAITING_APPROVAL', NOW()),
        ('task_a2', 'corr_a2', 'comp_a', 'user_a', NULL, 'Tarefa A2', 'Revisar vendas', 'vendas', 'PENDING', NOW()),
        ('task_b1', 'corr_b1', 'comp_b', 'user_b', NULL, 'Tarefa B1', 'Verificar agenda', 'atendimento', 'PENDING', NOW());

      INSERT INTO "AutonomousTaskStep" ("id", "taskId", "companyId", "stepOrder", "operationId", "agentId", "description", "parameters", "parametersHash", "status", "updatedAt")
      VALUES
        ('step_a1', 'task_a1', 'comp_a', 1, 'update_work_order_status', 'operacoes', 'Atualizar OS', '{"workOrderId":"wo1","newStatus":"EM_ANDAMENTO"}'::jsonb, 'hash_valid_a1', 'WAITING_APPROVAL', NOW()),
        ('step_a2', 'task_a2', 'comp_a', 1, 'create_internal_reminder', 'vendas', 'Criar lembrete', '{"title":"Revisar"}'::jsonb, 'hash_valid_a2', 'APPROVED', NOW());
    `);
  }, 60_000);

  afterAll(async () => {
    await pg?.close();
  });

  it("rejeita associação de AutonomousTaskStep com AutonomousTask de outra empresa", async () => {
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousTaskStep" ("id", "taskId", "companyId", "stepOrder", "operationId", "agentId", "description", "parameters", "parametersHash", "updatedAt")
        VALUES ('step_cross', 'task_a1', 'comp_b', 1, 'query_low_stock', 'estoque', 'Cross tenant', '{}'::jsonb, 'h', NOW());
      `),
    ).rejects.toThrow(/AutonomousTaskStep_companyId_taskId_tenant_fkey|foreign key constraint/i);
  });

  it("rejeita associação de AutonomousTask com AutonomousSchedule de outra empresa", async () => {
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousTask" ("id", "correlationId", "companyId", "userId", "scheduleId", "title", "originalRequest", "primaryAgentId", "updatedAt")
        VALUES ('task_cross_sched', 'corr_cross_sched', 'comp_b', 'user_b', 'sched_a', 'Cross sched', 'Prompt', 'gestao', NOW());
      `),
    ).rejects.toThrow(/AutonomousTask_companyId_scheduleId_tenant_fkey|foreign key constraint/i);
  });

  it("rejeita AutonomousApproval cruzando empresa ou vinculando etapa de outra tarefa", async () => {
    // 1) Aprovação de comp_b apontando para task_a1/step_a1 de comp_a
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "expiresAt", "updatedAt")
        VALUES ('app_cross_company', 'comp_b', 'task_a1', 'step_a1', 'user_b', 'update_work_order_status', 'Atualizar OS', 'operacoes', 'Teste', '{}'::jsonb, 'h', NOW() + INTERVAL '1 hour', NOW());
      `),
    ).rejects.toThrow(/AutonomousApproval_companyId_taskId|foreign key constraint/i);

    // 2) Aprovação na mesma empresa (comp_a), mas misturando task_a2 com step_a1 (que pertence a task_a1)
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "expiresAt", "updatedAt")
        VALUES ('app_cross_task', 'comp_a', 'task_a2', 'step_a1', 'user_a', 'update_work_order_status', 'Atualizar OS', 'operacoes', 'Teste', '{}'::jsonb, 'h', NOW() + INTERVAL '1 hour', NOW());
      `),
    ).rejects.toThrow(/AutonomousApproval_companyId_taskId_stepId_tenant_fkey|foreign key constraint/i);

    // 3) Aprovação em comp_a com requestedByUserId = user_b (membro de comp_b)
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "expiresAt", "updatedAt")
        VALUES ('app_cross_user', 'comp_a', 'task_a1', 'step_a1', 'user_b', 'update_work_order_status', 'Atualizar OS', 'operacoes', 'Teste', '{}'::jsonb, 'h', NOW() + INTERVAL '1 hour', NOW());
      `),
    ).rejects.toThrow(/AutonomousApproval_companyId_requestedByUserId_membership_fkey|foreign key constraint/i);
  });

  it("rejeita AutonomousAuditLog vinculando tarefa ou etapa de outra empresa", async () => {
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousAuditLog" ("id", "correlationId", "companyId", "taskId", "actorUserId", "action", "outcome")
        VALUES ('audit_cross_task', 'corr_audit_cross', 'comp_b', 'task_a1', 'user_b', 'step_executed', 'COMPLETED');
      `),
    ).rejects.toThrow(/AutonomousAuditLog_companyId_taskId_tenant_fkey|foreign key constraint/i);

    await expect(
      pg.exec(`
        INSERT INTO "AutonomousAuditLog" ("id", "correlationId", "companyId", "stepId", "actorUserId", "action", "outcome")
        VALUES ('audit_cross_step', 'corr_audit_cross2', 'comp_b', 'step_a1', 'user_b', 'step_executed', 'COMPLETED');
      `),
    ).rejects.toThrow(/AutonomousAuditLog_companyId_stepId_tenant_fkey|foreign key constraint/i);
  });

  it("permite INSERT em AutonomousAuditLog e bloqueia UPDATE, DELETE e TRUNCATE no PostgreSQL (append-only)", async () => {
    await pg.exec(`
      INSERT INTO "AutonomousAuditLog" ("id", "correlationId", "companyId", "taskId", "stepId", "actorUserId", "action", "outcome")
      VALUES ('audit_valid_1', 'corr_a1', 'comp_a', 'task_a1', 'step_a1', 'user_a', 'approval_requested', 'WAITING_APPROVAL');
    `);

    const inserted = await pg.query<{ id: string; outcome: string }>(
      `SELECT "id", "outcome" FROM "AutonomousAuditLog" WHERE "id" = 'audit_valid_1';`,
    );
    expect(inserted.rows).toHaveLength(1);
    expect(inserted.rows[0].outcome).toBe("WAITING_APPROVAL");

    await expect(
      pg.exec(`UPDATE "AutonomousAuditLog" SET "outcome" = 'TAMPERED' WHERE "id" = 'audit_valid_1';`),
    ).rejects.toThrow(/AutonomousAuditLog is append-only: UPDATE operations are forbidden/i);

    await expect(
      pg.exec(`DELETE FROM "AutonomousAuditLog" WHERE "id" = 'audit_valid_1';`),
    ).rejects.toThrow(/AutonomousAuditLog is append-only: DELETE operations are forbidden/i);

    await expect(pg.exec(`TRUNCATE "AutonomousAuditLog";`)).rejects.toThrow(
      /AutonomousAuditLog is append-only: TRUNCATE operations are forbidden/i,
    );

    // Confirma que o registro permanece intacto após as tentativas bloqueadas
    const after = await pg.query<{ outcome: string }>(
      `SELECT "outcome" FROM "AutonomousAuditLog" WHERE "id" = 'audit_valid_1';`,
    );
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0].outcome).toBe("WAITING_APPROVAL");

    // INSERT continua permitido após as tentativas bloqueadas
    await pg.exec(`
      INSERT INTO "AutonomousAuditLog" ("id", "correlationId", "companyId", "taskId", "stepId", "actorUserId", "action", "outcome")
      VALUES ('audit_valid_2', 'corr_a1', 'comp_a', 'task_a1', 'step_a1', 'user_a', 'step_executed', 'COMPLETED');
    `);
    const insertedAfter = await pg.query<{ id: string }>(
      `SELECT "id" FROM "AutonomousAuditLog" WHERE "id" = 'audit_valid_2';`,
    );
    expect(insertedAfter.rows).toHaveLength(1);
  });

  it("impede duas aprovações PENDING para a mesma etapa via índice único parcial e preserva o histórico", async () => {
    // Usa task_a2/step_a2 (sem aprovação PENDING nas demais suítes)
    await pg.exec(`
      INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "status", "expiresAt", "updatedAt")
      VALUES ('app_pending_1', 'comp_a', 'task_a2', 'step_a2', 'user_a', 'create_internal_reminder', 'Criar lembrete', 'vendas', 'Primeira', '{"title":"Revisar"}'::jsonb, 'hash_valid_a2', 'PENDING', NOW() + INTERVAL '1 hour', NOW());
    `);

    // Segunda PENDING para a mesma (companyId, taskId, stepId) deve falhar
    await expect(
      pg.exec(`
        INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "status", "expiresAt", "updatedAt")
        VALUES ('app_pending_2', 'comp_a', 'task_a2', 'step_a2', 'user_a', 'create_internal_reminder', 'Criar lembrete', 'vendas', 'Duplicada', '{"title":"Revisar"}'::jsonb, 'hash_valid_a2', 'PENDING', NOW() + INTERVAL '1 hour', NOW());
      `),
    ).rejects.toThrow(
      /AutonomousApproval_companyId_taskId_stepId_pending_key|duplicate key value violates unique constraint/i,
    );

    // Após decidir a primeira, uma nova PENDING para a mesma etapa é permitida (histórico preservado)
    await pg.exec(`
      UPDATE "AutonomousApproval"
      SET "status" = 'REJECTED', "approverUserId" = 'user_a', "decidedAt" = NOW()
      WHERE "id" = 'app_pending_1';
    `);
    await pg.exec(`
      INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "status", "expiresAt", "updatedAt")
      VALUES ('app_pending_3', 'comp_a', 'task_a2', 'step_a2', 'user_a', 'create_internal_reminder', 'Criar lembrete', 'vendas', 'Nova tentativa', '{"title":"Revisar"}'::jsonb, 'hash_valid_a2', 'PENDING', NOW() + INTERVAL '1 hour', NOW());
    `);

    const rows = await pg.query<{ id: string; status: string }>(
      `SELECT "id", "status" FROM "AutonomousApproval" WHERE "companyId" = 'comp_a' AND "taskId" = 'task_a2' AND "stepId" = 'step_a2' ORDER BY "id";`,
    );
    expect(rows.rows).toEqual([
      { id: "app_pending_1", status: "REJECTED" },
      { id: "app_pending_3", status: "PENDING" },
    ]);

    // Mais uma aprovação já decidida (histórico) não conflita com o índice parcial
    await pg.exec(`
      INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "status", "expiresAt", "updatedAt")
      VALUES ('app_decided_extra', 'comp_a', 'task_a2', 'step_a2', 'user_a', 'create_internal_reminder', 'Criar lembrete', 'vendas', 'Histórico', '{"title":"Revisar"}'::jsonb, 'hash_valid_a2', 'APPROVED', NOW() + INTERVAL '1 hour', NOW());
    `);
  });

  it("garante atomicidade em transições concorrentes de aprovação e reivindicação de execução", async () => {
    await pg.exec(`
      INSERT INTO "AutonomousApproval" ("id", "companyId", "taskId", "stepId", "requestedByUserId", "operationId", "operationName", "agentId", "reason", "parameters", "parametersHash", "status", "expiresAt", "updatedAt")
      VALUES ('app_race_1', 'comp_a', 'task_a1', 'step_a1', 'user_a', 'update_work_order_status', 'Atualizar OS', 'operacoes', 'Teste corrida', '{"workOrderId":"wo1","newStatus":"EM_ANDAMENTO"}'::jsonb, 'hash_valid_a1', 'PENDING', NOW() + INTERVAL '1 hour', NOW());
    `);

    // Aprovação e rejeição simultâneas no mesmo registro PENDING
    const [approveRes, rejectRes] = await Promise.all([
      pg.query<{ id: string }>(
        `UPDATE "AutonomousApproval"
         SET "status" = 'APPROVED', "approverUserId" = 'user_a', "decidedAt" = NOW()
         WHERE "id" = 'app_race_1' AND "companyId" = 'comp_a' AND "status" = 'PENDING' AND "expiresAt" > NOW()
         RETURNING "id";`,
      ),
      pg.query<{ id: string }>(
        `UPDATE "AutonomousApproval"
         SET "status" = 'REJECTED', "approverUserId" = 'user_a', "decidedAt" = NOW()
         WHERE "id" = 'app_race_1' AND "companyId" = 'comp_a' AND "status" = 'PENDING'
         RETURNING "id";`,
      ),
    ]);

    expect(approveRes.rows.length + rejectRes.rows.length).toBe(1);

    // Duas tentativas concorrentes de reivindicar a execução da etapa APPROVED (step_a2)
    const [claim1, claim2] = await Promise.all([
      pg.query<{ id: string }>(
        `UPDATE "AutonomousTaskStep"
         SET "status" = 'RUNNING', "startedAt" = NOW()
         WHERE "id" = 'step_a2' AND "companyId" = 'comp_a' AND "status" = 'APPROVED' AND "parametersHash" = 'hash_valid_a2'
         RETURNING "id";`,
      ),
      pg.query<{ id: string }>(
        `UPDATE "AutonomousTaskStep"
         SET "status" = 'RUNNING', "startedAt" = NOW()
         WHERE "id" = 'step_a2' AND "companyId" = 'comp_a' AND "status" = 'APPROVED' AND "parametersHash" = 'hash_valid_a2'
         RETURNING "id";`,
      ),
    ]);

    expect(claim1.rows.length + claim2.rows.length).toBe(1);
  });
});
