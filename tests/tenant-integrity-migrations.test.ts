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

  it("Etapa 5: impede vínculos cruzados entre empresas no financeiro, CRM, compras, RH e documentos", () => {
    const business = migration("20261217150000_business_management");

    // Chaves únicas compostas que sustentam as FKs multiempresa.
    for (const table of [
      "FinancialCategory",
      "CostCenter",
      "BankAccount",
      "Supplier",
      "PurchaseOrder",
      "CustomerTag",
      "Department",
      "Position",
      "EmployeeProfile",
    ]) {
      expect(business).toContain(`CREATE UNIQUE INDEX "${table}_companyId_id_key" ON "${table}"("companyId", "id")`);
    }

    // FKs compostas para entidades da mesma empresa.
    for (const name of [
      "FinancialEntry_companyId_categoryId_tenant_fkey",
      "FinancialEntry_companyId_costCenterId_tenant_fkey",
      "FinancialEntry_companyId_bankAccountId_tenant_fkey",
      "FinancialEntry_companyId_customerId_tenant_fkey",
      "FinancialEntry_companyId_supplierId_tenant_fkey",
      "PurchaseOrder_companyId_supplierId_tenant_fkey",
      "PurchaseOrderItem_companyId_purchaseOrderId_tenant_fkey",
      "PurchaseOrderItem_companyId_productId_tenant_fkey",
      "CrmOpportunity_companyId_customerId_tenant_fkey",
      "CustomerTagLink_companyId_customerId_tenant_fkey",
      "CustomerTagLink_companyId_tagId_tenant_fkey",
      "Position_companyId_departmentId_tenant_fkey",
      "EmployeeProfile_companyId_departmentId_tenant_fkey",
      "EmployeeProfile_companyId_positionId_tenant_fkey",
    ]) {
      expect(business).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId",`);
    }

    // Autores/gestores precisam ser membros da mesma empresa.
    for (const name of [
      "FinancialEntry_companyId_createdById_membership_fkey",
      "PurchaseOrder_companyId_createdById_membership_fkey",
      "CrmOpportunity_companyId_ownerId_membership_fkey",
      "CrmOpportunity_companyId_createdById_membership_fkey",
      "EmployeeProfile_companyId_userId_membership_fkey",
      "Document_companyId_createdById_membership_fkey",
    ]) {
      expect(business).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY`);
      expect(business).toContain('REFERENCES "Membership"("companyId", "userId")');
    }

    // Novos módulos no enum ModuleKey.
    for (const key of ["FINANCEIRO", "CRM", "COMPRAS", "DOCUMENTOS"]) {
      expect(business).toContain(`ADD VALUE '${key}'`);
    }

    // Migration aditiva: sem remoção de tabelas ou dados.
    expect(business).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(business).not.toMatch(/\bTRUNCATE\b/i);
  });

  it("Etapa 6: WhatsApp com chaves compostas, vínculos cruzados bloqueados e módulo próprio", () => {
    const whatsapp = migration("20261217180000_whatsapp_commercial");

    for (const table of [
      "WhatsAppAccount",
      "WhatsAppContact",
      "WhatsAppConversation",
      "WhatsAppMessage",
      "WhatsAppAutomation",
    ]) {
      expect(whatsapp).toContain(`CREATE TABLE "${table}"`);
      expect(whatsapp).toContain(`CREATE UNIQUE INDEX "${table}_companyId_id_key" ON "${table}"("companyId", "id")`);
    }

    // Contato vinculado a cliente, conversa vinculada a contato e mensagem
    // vinculada à conversa nunca podem atravessar empresas.
    for (const [name, source, target] of [
      ["WhatsAppContact_companyId_customerId_tenant_fkey", "WhatsAppContact", "Customer"],
      ["WhatsAppConversation_companyId_contactId_tenant_fkey", "WhatsAppConversation", "WhatsAppContact"],
      ["WhatsAppMessage_companyId_conversationId_tenant_fkey", "WhatsAppMessage", "WhatsAppConversation"],
    ] as const) {
      expect(whatsapp).toContain(`ALTER TABLE "${source}" ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId",`);
      expect(whatsapp).toContain(`REFERENCES "${target}"("companyId", "id")`);
    }

    // Responsável pela conversa e autor da mensagem precisam ser membros da empresa.
    for (const name of [
      "WhatsAppConversation_companyId_assignedToId_membership_fkey",
      "WhatsAppMessage_companyId_authorUserId_membership_fkey",
    ]) {
      expect(whatsapp).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId",`);
      expect(whatsapp).toContain('REFERENCES "Membership"("companyId", "userId")');
    }

    // Deduplicação por waMessageId e telefone dentro da empresa; Phone Number ID
    // e hash do verify token únicos globalmente.
    expect(whatsapp).toContain(
      'CREATE UNIQUE INDEX "WhatsAppMessage_companyId_waMessageId_key" ON "WhatsAppMessage"("companyId", "waMessageId")',
    );
    expect(whatsapp).toContain(
      'CREATE UNIQUE INDEX "WhatsAppContact_companyId_phone_key" ON "WhatsAppContact"("companyId", "phone")',
    );
    expect(whatsapp).toContain('CREATE UNIQUE INDEX "WhatsAppAccount_phoneNumberId_key" ON "WhatsAppAccount"("phoneNumberId")');
    expect(whatsapp).toContain(
      'CREATE UNIQUE INDEX "WhatsAppAccount_verifyTokenHash_key" ON "WhatsAppAccount"("verifyTokenHash")',
    );

    expect(whatsapp).toContain(`ADD VALUE 'WHATSAPP'`);

    // Migration aditiva: sem remoção de tabelas/dados.
    expect(whatsapp).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(whatsapp).not.toMatch(/\bTRUNCATE\b/i);
  });

  it("Etapa 7: BI com chaves compostas, vínculos cruzados bloqueados e histórico por regra", () => {
    const bi = migration("20261217200000_intelligence_bi");

    for (const table of ["BiReport", "BiAutomationRule", "BiAutomationRun"]) {
      expect(bi).toContain(`CREATE TABLE "${table}"`);
      expect(bi).toContain(`CREATE UNIQUE INDEX "${table}_companyId_id_key" ON "${table}"("companyId", "id")`);
    }

    for (const type of ["BiAutomationMetric", "BiAutomationOperator", "BiAutomationAction"]) {
      expect(bi).toContain(`CREATE TYPE "${type}" AS ENUM`);
    }

    // Criador do relatório/regra precisa ser membro da mesma empresa.
    for (const name of [
      "BiReport_companyId_createdById_membership_fkey",
      "BiAutomationRule_companyId_createdById_membership_fkey",
    ]) {
      expect(bi).toContain(`ADD CONSTRAINT "${name}" FOREIGN KEY ("companyId", "createdById")`);
      expect(bi).toContain('REFERENCES "Membership"("companyId", "userId")');
    }

    // Disparo só pode referenciar regra da mesma empresa.
    expect(bi).toContain(
      'ALTER TABLE "BiAutomationRun" ADD CONSTRAINT "BiAutomationRun_companyId_ruleId_tenant_fkey" FOREIGN KEY ("companyId", "ruleId")',
    );
    expect(bi).toContain('REFERENCES "BiAutomationRule"("companyId", "id")');

    // Empresas removidas limpam os registros de BI (sem tocar em outras empresas).
    for (const table of ["BiReport", "BiAutomationRule", "BiAutomationRun"]) {
      expect(bi).toContain(
        `ALTER TABLE "${table}" ADD CONSTRAINT "${table}_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE`,
      );
    }

    // Migration aditiva: sem remoção de tabelas/dados.
    expect(bi).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(bi).not.toMatch(/\bTRUNCATE\b/i);
  });

  it("Etapa 8: unidades e chaves de API com chaves compostas, vínculos cruzados bloqueados e padrão única", () => {
    const platform = migration("20261217230000_multiunit_api_ux");

    // Enums e colunas novas (aditivas).
    expect(platform).toContain('CREATE TYPE "ApiScope" AS ENUM');
    expect(platform).toContain('ALTER TABLE "CompanySettings" ADD COLUMN "brandColor" TEXT');
    expect(platform).toContain('ALTER TABLE "Membership" ADD COLUMN "unitId" TEXT');

    // Tabelas novas com chave composta por empresa.
    for (const table of ["Unit", "ApiKey"]) {
      expect(platform).toContain(`CREATE TABLE "${table}"`);
      expect(platform).toContain(`CREATE UNIQUE INDEX "${table}_companyId_id_key" ON "${table}"("companyId", "id")`);
      expect(platform).toContain(
        `ALTER TABLE "${table}" ADD CONSTRAINT "${table}_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE`,
      );
    }

    // Código de unidade único por empresa e chave de API única por hash (global).
    expect(platform).toContain('CREATE UNIQUE INDEX "Unit_companyId_code_key" ON "Unit"("companyId", "code")');
    expect(platform).toContain('CREATE INDEX "Unit_companyId_active_idx" ON "Unit"("companyId", "active")');
    expect(platform).toContain('CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey"("keyHash")');
    expect(platform).toContain('CREATE INDEX "ApiKey_companyId_createdAt_idx" ON "ApiKey"("companyId", "createdAt")');

    // No máximo uma unidade padrão por empresa (índice parcial único).
    expect(platform).toContain(
      'CREATE UNIQUE INDEX "Unit_companyId_default_key" ON "Unit"("companyId") WHERE "isDefault" = true',
    );

    // Membro só pode ser vinculado a unidade da mesma empresa.
    expect(platform).toContain(
      'ALTER TABLE "Membership" ADD CONSTRAINT "Membership_companyId_unitId_tenant_fkey" FOREIGN KEY ("companyId", "unitId")',
    );
    expect(platform).toContain('REFERENCES "Unit"("companyId", "id")');

    // Criador da chave precisa ser membro da mesma empresa.
    expect(platform).toContain(
      'ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_companyId_createdById_membership_fkey" FOREIGN KEY ("companyId", "createdById")',
    );
    expect(platform).toContain('REFERENCES "Membership"("companyId", "userId")');

    // Migration aditiva: sem remoção de tabelas/dados.
    expect(platform).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(platform).not.toMatch(/\bTRUNCATE\b/i);
  });

  it("Etapa 8: índice de prefixo para localizar chaves de API candidatas", () => {
    const prefixIndex = migration("20261217233000_api_key_prefix_index");

    expect(prefixIndex).toContain('CREATE INDEX "ApiKey_keyPrefix_idx" ON "ApiKey"("keyPrefix")');
    expect(prefixIndex).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(prefixIndex).not.toMatch(/\bTRUNCATE\b/i);
  });

  it("Etapa 9: índices aditivos de escala para pipeline, tags e chaves ativas", () => {
    const scale = migration("20261217234500_ecosystem_scale_indexes");

    expect(scale).toContain(
      'CREATE INDEX "ApiKey_companyId_active_idx" ON "ApiKey"("companyId", "active")',
    );
    expect(scale).toContain(
      'CREATE INDEX "CrmOpportunity_companyId_updatedAt_idx" ON "CrmOpportunity"("companyId", "updatedAt")',
    );
    expect(scale).toContain(
      'CREATE INDEX "CustomerTagLink_companyId_createdAt_idx" ON "CustomerTagLink"("companyId", "createdAt")',
    );

    // Migration aditiva: somente índices, sem alteração de colunas ou dados.
    expect(scale).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
    expect(scale).not.toMatch(/\bTRUNCATE\b/i);
    expect(scale).not.toMatch(/\bDELETE\b/i);
    expect(scale).not.toMatch(/\bALTER\s+TABLE\b/i);
  });
});
