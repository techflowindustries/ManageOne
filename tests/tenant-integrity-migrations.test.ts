import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function migration(name: string): string {
  return readFileSync(
    path.join(process.cwd(), "prisma", "migrations", name, "migration.sql"),
    "utf8",
  ).replace(/\s+/g, " ");
}

describe("contratos de integridade entre empresas", () => {
  const core = migration("20261214103000_tenant_composite_constraints");

  it("mantém chaves únicas compostas para entidades pertencentes à empresa", () => {
    for (const table of ["Customer", "Service", "Category", "Product"]) {
      expect(core).toContain(`CREATE UNIQUE INDEX "${table}_companyId_id_key" ON "${table}"("companyId", "id")`);
    }
  });

  it("impede vínculos entre empresas em agendamentos, orçamentos, estoque e ordens", () => {
    const constraints = [
      ["Appointment_companyId_customerId_tenant_fkey", "Appointment", "Customer"],
      ["Appointment_companyId_serviceId_tenant_fkey", "Appointment", "Service"],
      ["Quote_companyId_customerId_tenant_fkey", "Quote", "Customer"],
      ["Product_companyId_categoryId_tenant_fkey", "Product", "Category"],
      ["StockMovement_companyId_productId_tenant_fkey", "StockMovement", "Product"],
      ["WorkOrder_companyId_customerId_tenant_fkey", "WorkOrder", "Customer"],
    ] as const;

    for (const [name, source, target] of constraints) {
      expect(core).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId",`);
      expect(core).toContain(`REFERENCES "${target}"("companyId", "id")`);
      expect(core).toContain(`ALTER TABLE "${source}"`);
    }
  });

  it("mantém a validação prévia que aborta migração se já houver dados cruzados", () => {
    expect(core).toContain("Tenant integrity check failed");
    for (const relation of [
      'FROM "Appointment" a JOIN "Customer" c',
      'FROM "Appointment" a JOIN "Service" s',
      'FROM "Quote" q JOIN "Customer" c',
      'FROM "Product" p JOIN "Category" c',
      'FROM "StockMovement" sm JOIN "Product" p',
      'FROM "WorkOrder" wo JOIN "Customer" c',
    ]) {
      expect(core).toContain(relation);
    }
  });

  it("exige que funcionários atribuídos pertençam à mesma empresa", () => {
    const appointment = migration("20261214180000_appointment_employee_membership");
    const workOrder = migration("20261214193000_work_order_assignee_membership");

    expect(appointment).toContain('FOREIGN KEY ("companyId", "employeeId") REFERENCES "Membership"("companyId", "userId")');
    expect(workOrder).toContain('FOREIGN KEY ("companyId", "assigneeId") REFERENCES "Membership"("companyId", "userId")');
  });

  it("exige que responsáveis, criadores e destinatários sejam membros da empresa", () => {
    const reminders = migration("20261214200000_reminder_notification_membership");
    const actors = migration("20261214203000_activity_actor_membership");

    for (const name of [
      "Reminder_companyId_assignedToId_membership_fkey",
      "Reminder_companyId_createdById_membership_fkey",
      "Notification_companyId_userId_membership_fkey",
    ]) {
      expect(reminders).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId",`);
      expect(reminders).toContain('REFERENCES "Membership"("companyId", "userId")');
    }

    for (const name of [
      "StockMovement_companyId_userId_membership_fkey",
      "Quote_companyId_createdById_membership_fkey",
      "WorkOrder_companyId_createdById_membership_fkey",
      "AuditLog_companyId_actorUserId_membership_fkey",
    ]) {
      expect(actors).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId",`);
      expect(actors).toContain('REFERENCES "Membership"("companyId", "userId")');
    }
  });

  it("vincula conversas, chamados e sessão à associação da empresa ativa", () => {
    const aiSupport = migration("20261214210000_ai_support_membership");
    const session = migration("20261214211000_session_active_membership");

    expect(aiSupport).toContain('FOREIGN KEY ("companyId", "userId") REFERENCES "Membership"("companyId", "userId")');
    expect(session).toContain('FOREIGN KEY ("activeCompanyId", "userId") REFERENCES "Membership"("companyId", "userId")');
  });

  it("exige que o criador de agendamento pertença à mesma empresa", () => {
    const appointmentCreator = migration("20261214230000_appointment_creator_membership");
    expect(appointmentCreator).toContain(
      'FOREIGN KEY ("companyId", "createdById") REFERENCES "Membership"("companyId", "userId")',
    );
  });

  it("preserva a integridade referencial dos responsáveis por solicitações LGPD", () => {
    const lgpd = migration("20261214230000_data_request_reviewer_foreign_keys");

    expect(lgpd).toContain('FOREIGN KEY ("identityVerifiedById") REFERENCES "User"("id")');
    expect(lgpd).toContain('FOREIGN KEY ("handledById") REFERENCES "User"("id")');
  });

  it("Etapa 4: deduplicação de alertas de saúde com unicidade por empresa/tipo e FK de empresa", () => {
    const alerts = migration("20261217100000_ai_health_alert_dedupe");

    expect(alerts).toContain('CREATE TABLE "AiHealthAlert"');
    expect(alerts).toContain(
      'CREATE UNIQUE INDEX "AiHealthAlert_companyId_kind_key" ON "AiHealthAlert"("companyId", "kind")',
    );
    expect(alerts).toContain(
      'CREATE INDEX "AiHealthAlert_companyId_lastEmittedAt_idx" ON "AiHealthAlert"("companyId", "lastEmittedAt")',
    );
    expect(alerts).toContain('FOREIGN KEY ("companyId") REFERENCES "Company"("id")');
    expect(alerts).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(alerts).not.toMatch(/\bTRUNCATE\b/i);
    expect(alerts).not.toMatch(/\bDELETE\s+FROM\b/i);
  });
});
