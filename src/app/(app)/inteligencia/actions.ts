"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { canAccessModule, isManager } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { toFieldErrors } from "@/lib/validation/form";
import {
  biAutomationIdSchema,
  biAutomationRuleSchema,
  biReportIdSchema,
  biReportSchema,
  parseBiThreshold,
} from "@/lib/validation/intelligence";
import { createBiReport } from "@/lib/bi/service";
import type { ActionState } from "@/lib/action-state";

function revalidateIntelligence() {
  revalidatePath("/inteligencia");
  revalidatePath("/relatorios");
}

const MANAGER_ONLY = "Ação restrita a proprietário ou administrador.";

export async function createBiReportAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireModule("RELATORIOS");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = biReportSchema.safeParse({
    title: formData.get("title"),
    preset: formData.get("preset") ?? "mes",
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const companyId = session.membership.companyId;
  const created = await createBiReport({
    companyId,
    userId: session.user.id,
    title: parsed.data.title,
    preset: parsed.data.preset,
    options: {
      includeFinance: canAccessModule(session.membership, "FINANCEIRO"),
      includeCrm: canAccessModule(session.membership, "CRM"),
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "bi.report_created",
    entity: "BiReport",
    entityId: created.id,
    metadata: { preset: parsed.data.preset },
  });
  revalidateIntelligence();
  return { success: "Relatório inteligente salvo." };
}

export async function deleteBiReportAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireModule("RELATORIOS");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = biReportIdSchema.safeParse({ reportId: formData.get("reportId") });
  if (!parsed.success) return { error: "Relatório inválido." };

  const companyId = session.membership.companyId;
  const deleted = await db.biReport.deleteMany({
    where: { id: parsed.data.reportId, companyId },
  });
  if (deleted.count === 0) return { error: "Relatório não encontrado nesta empresa." };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "bi.report_deleted",
    entity: "BiReport",
    entityId: parsed.data.reportId,
  });
  revalidateIntelligence();
  return { success: "Relatório removido." };
}

export async function createBiAutomationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireModule("RELATORIOS");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = biAutomationRuleSchema.safeParse({
    name: formData.get("name"),
    metric: formData.get("metric"),
    operator: formData.get("operator"),
    threshold: formData.get("threshold") ?? "",
    action: formData.get("action"),
    priority: formData.get("priority") ?? "MEDIA",
    message: formData.get("message"),
    cooldownHours: formData.get("cooldownHours") ?? "",
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const data = parsed.data;
  const threshold = parseBiThreshold(data.metric, data.threshold);
  if (threshold === null) {
    return {
      fieldErrors: {
        threshold:
          data.metric === "RECEITA_MES"
            ? "Informe um valor em reais válido (ex.: 10000,00)."
            : "Informe um número inteiro maior ou igual a zero.",
      },
      error: "Revise os campos destacados.",
    };
  }

  const companyId = session.membership.companyId;
  const created = await db.biAutomationRule.create({
    data: {
      companyId,
      name: data.name,
      metric: data.metric,
      operator: data.operator,
      threshold,
      action: data.action,
      priority: data.priority,
      message: data.message,
      cooldownHours: data.cooldownHours,
      createdById: session.user.id,
    },
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "bi.automation_created",
    entity: "BiAutomationRule",
    entityId: created.id,
    metadata: {
      metric: data.metric,
      operator: data.operator,
      threshold,
      action: data.action,
      priority: data.priority,
      cooldownHours: data.cooldownHours,
    },
  });
  revalidateIntelligence();
  return { success: "Automação criada. Ela será avaliada na próxima execução do cron." };
}

export async function toggleBiAutomationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireModule("RELATORIOS");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = biAutomationIdSchema.safeParse({ ruleId: formData.get("ruleId") });
  if (!parsed.success) return { error: "Automação inválida." };
  const active = formData.get("active") === "true";

  const companyId = session.membership.companyId;
  const updated = await db.biAutomationRule.updateMany({
    where: { id: parsed.data.ruleId, companyId },
    data: { active },
  });
  if (updated.count === 0) return { error: "Automação não encontrada nesta empresa." };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "bi.automation_toggled",
    entity: "BiAutomationRule",
    entityId: parsed.data.ruleId,
    metadata: { active },
  });
  revalidateIntelligence();
  return { success: active ? "Automação reativada." : "Automação pausada." };
}

export async function deleteBiAutomationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireModule("RELATORIOS");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = biAutomationIdSchema.safeParse({ ruleId: formData.get("ruleId") });
  if (!parsed.success) return { error: "Automação inválida." };

  const companyId = session.membership.companyId;
  const deleted = await db.biAutomationRule.deleteMany({
    where: { id: parsed.data.ruleId, companyId },
  });
  if (deleted.count === 0) return { error: "Automação não encontrada nesta empresa." };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "bi.automation_deleted",
    entity: "BiAutomationRule",
    entityId: parsed.data.ruleId,
  });
  revalidateIntelligence();
  return { success: "Automação removida." };
}
