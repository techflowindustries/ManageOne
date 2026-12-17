"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/permissions";
import { aiContextFromSession } from "@/lib/services/ai";
import { SPECIALIZED_AGENT_IDS, type SpecializedAgentId } from "@/lib/ai/agents";
import {
  AUTONOMOUS_SCHEDULE_FREQUENCIES,
  autonomousOperationsEngine,
  recordAutonomousAudit,
  type AutonomousScheduleFrequency,
  type AutonomyLevel,
} from "@/lib/ai/autonomous";

export type ActionFeedback = {
  ok: boolean;
  message: string;
};

export async function submitAutonomousTaskAction(
  _prev: ActionFeedback | null,
  formData: FormData,
): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);

  const request = String(formData.get("request") ?? "").trim();
  const rawAgent = String(formData.get("agentId") ?? "").trim();
  const explicitAgentId = (SPECIALIZED_AGENT_IDS as readonly string[]).includes(rawAgent)
    ? (rawAgent as SpecializedAgentId)
    : null;

  if (request.length < 3) {
    return { ok: false, message: "Descreva a tarefa com pelo menos 3 caracteres." };
  }

  const res = await autonomousOperationsEngine.submitRequest({
    ctx,
    request,
    explicitAgentId,
    source: "UI",
  });

  revalidatePath("/operacoes-autonomas");

  if (!res.ok) {
    return { ok: false, message: res.message };
  }

  const statusLabel =
    res.status === "WAITING_APPROVAL"
      ? "Plano criado e aguardando aprovação humana na aba Aprovações."
      : res.status === "COMPLETED"
        ? "Tarefa planejada e executada com sucesso."
        : `Tarefa registrada com status: ${res.status}.`;

  return { ok: true, message: statusLabel };
}

export async function decideApprovalAction(formData: FormData): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);

  const approvalId = String(formData.get("approvalId") ?? "").trim();
  const decision = String(formData.get("decision") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();

  if (!approvalId || (decision !== "approve" && decision !== "reject")) {
    return { ok: false, message: "Decisão de aprovação inválida." };
  }

  const result =
    decision === "approve"
      ? await autonomousOperationsEngine.approveAndResume(ctx, approvalId)
      : await autonomousOperationsEngine.rejectApproval(ctx, approvalId, reason || undefined);

  revalidatePath("/operacoes-autonomas");

  if (!result.ok) {
    return { ok: false, message: result.message };
  }

  return {
    ok: true,
    message:
      decision === "approve"
        ? "Operação aprovada e retomada com sucesso."
        : "Operação rejeitada e registrada na auditoria.",
  };
}

export async function cancelTaskAction(formData: FormData): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);
  const taskId = String(formData.get("taskId") ?? "").trim();

  if (!taskId) return { ok: false, message: "Tarefa não informada." };

  const result = await autonomousOperationsEngine.cancelTask(ctx, taskId);
  revalidatePath("/operacoes-autonomas");
  return result.ok
    ? { ok: true, message: "Tarefa cancelada." }
    : { ok: false, message: result.message };
}

export async function createScheduleAction(
  _prev: ActionFeedback | null,
  formData: FormData,
): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);

  const name = String(formData.get("name") ?? "").trim();
  const requestPrompt = String(formData.get("requestPrompt") ?? "").trim();
  const rawAgent = String(formData.get("agentId") ?? "gestao").trim();
  const rawFreq = String(formData.get("frequency") ?? "DAILY").trim();
  const maxRunsRaw = String(formData.get("maxRuns") ?? "").trim();

  if (name.length < 3 || requestPrompt.length < 5) {
    return { ok: false, message: "Informe um nome (mín. 3) e uma instrução (mín. 5 caracteres)." };
  }

  const agentId = (SPECIALIZED_AGENT_IDS as readonly string[]).includes(rawAgent)
    ? (rawAgent as SpecializedAgentId)
    : "gestao";
  const frequency = (AUTONOMOUS_SCHEDULE_FREQUENCIES as readonly string[]).includes(rawFreq)
    ? (rawFreq as AutonomousScheduleFrequency)
    : "DAILY";
  const maxRuns = maxRunsRaw ? Math.max(1, Math.min(365, Number(maxRunsRaw))) : null;

  const result = await autonomousOperationsEngine.createSchedule({
    ctx,
    name,
    requestPrompt,
    agentId,
    frequency,
    maxRuns: Number.isFinite(maxRuns ?? NaN) ? maxRuns : null,
  });

  revalidatePath("/operacoes-autonomas");
  return result.ok
    ? { ok: true, message: `Automação "${name}" criada e agendada.` }
    : { ok: false, message: result.message };
}

export async function toggleScheduleAction(formData: FormData): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);
  if (!isManager(ctx.role)) {
    return { ok: false, message: "Apenas gestores podem pausar ou retomar automações." };
  }

  const scheduleId = String(formData.get("scheduleId") ?? "").trim();
  const enabled = String(formData.get("enabled") ?? "") === "true";

  const existing = await db.autonomousSchedule.findFirst({
    where: { id: scheduleId, companyId: ctx.companyId },
    select: { id: true, enabled: true },
  });
  if (!existing) return { ok: false, message: "Automação não encontrada." };

  await db.autonomousSchedule.update({
    where: { id: existing.id },
    data: { enabled, ...(enabled ? { nextRunAt: new Date() } : {}) },
  });

  await recordAutonomousAudit({
    correlationId: randomUUID(),
    companyId: ctx.companyId,
    actorUserId: ctx.userId,
    action: enabled ? "schedule_resumed" : "schedule_paused",
    outcome: "SUCCESS",
    previousState: { enabled: existing.enabled },
    nextState: { enabled },
  });

  revalidatePath("/operacoes-autonomas");
  return { ok: true, message: enabled ? "Automação retomada." : "Automação pausada." };
}

export async function deleteScheduleAction(formData: FormData): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);
  if (!isManager(ctx.role)) {
    return { ok: false, message: "Apenas gestores podem remover automações." };
  }

  const scheduleId = String(formData.get("scheduleId") ?? "").trim();
  await db.$transaction(async (tx) => {
    await tx.autonomousTask.updateMany({
      where: { companyId: ctx.companyId, scheduleId },
      data: { scheduleId: null },
    });
    await tx.autonomousSchedule.deleteMany({
      where: { id: scheduleId, companyId: ctx.companyId },
    });
  });

  await recordAutonomousAudit({
    correlationId: randomUUID(),
    companyId: ctx.companyId,
    actorUserId: ctx.userId,
    action: "schedule_deleted",
    outcome: "SUCCESS",
    parameters: { scheduleId },
  });

  revalidatePath("/operacoes-autonomas");
  return { ok: true, message: "Automação removida." };
}

export async function updatePolicyAction(
  _prev: ActionFeedback | null,
  formData: FormData,
): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);
  if (!isManager(ctx.role)) {
    return { ok: false, message: "Apenas Proprietários e Administradores podem alterar políticas." };
  }

  const autonomyLevel = Math.max(0, Math.min(3, Number(formData.get("autonomyLevel") ?? 1))) as AutonomyLevel;
  const enabled = formData.get("enabled") === "on";
  const emergencyStop = formData.get("emergencyStop") === "on";
  const maxFinancialReais = Number(formData.get("maxFinancialReais") ?? 0);
  const maxQuantityPerOperation = Math.max(1, Math.min(500, Number(formData.get("maxQuantityPerOperation") ?? 50)));
  const maxConcurrentTasks = Math.max(1, Math.min(10, Number(formData.get("maxConcurrentTasks") ?? 3)));
  const maxDailyExecutions = Math.max(1, Math.min(200, Number(formData.get("maxDailyExecutions") ?? 30)));
  const allowedHoursStart = Math.max(0, Math.min(23, Number(formData.get("allowedHoursStart") ?? 0)));
  const allowedHoursEnd = Math.max(0, Math.min(23, Number(formData.get("allowedHoursEnd") ?? 23)));
  const notifyOnApproval = formData.get("notifyOnApproval") === "on";
  const notifyOnCompletion = formData.get("notifyOnCompletion") === "on";
  const notifyOnFailure = formData.get("notifyOnFailure") === "on";

  await autonomousOperationsEngine.updateCompanyPolicy(ctx, {
    autonomyLevel,
    enabled,
    emergencyStop,
    maxFinancialCents: Number.isFinite(maxFinancialReais) && maxFinancialReais > 0 ? Math.round(maxFinancialReais * 100) : 0,
    maxQuantityPerOperation: Number.isFinite(maxQuantityPerOperation) ? maxQuantityPerOperation : 50,
    maxConcurrentTasks: Number.isFinite(maxConcurrentTasks) ? maxConcurrentTasks : 3,
    maxDailyExecutions: Number.isFinite(maxDailyExecutions) ? maxDailyExecutions : 30,
    allowedHoursStart: Number.isFinite(allowedHoursStart) ? allowedHoursStart : 0,
    allowedHoursEnd: Number.isFinite(allowedHoursEnd) ? allowedHoursEnd : 23,
    notifyOnApproval,
    notifyOnCompletion,
    notifyOnFailure,
  });

  revalidatePath("/operacoes-autonomas");
  return { ok: true, message: "Política de autonomia atualizada e versionada com sucesso." };
}

export async function toggleEmergencyStopAction(formData: FormData): Promise<ActionFeedback> {
  const session = await requireModule("IA");
  const ctx = aiContextFromSession(session);
  if (!isManager(ctx.role)) {
    return { ok: false, message: "Apenas gestores podem acionar a parada de emergência." };
  }
  const active = String(formData.get("active") ?? "") === "true";
  await autonomousOperationsEngine.updateCompanyPolicy(ctx, { emergencyStop: active });
  revalidatePath("/operacoes-autonomas");
  return {
    ok: true,
    message: active
      ? "Parada de emergência ativada: todas as operações autônomas foram bloqueadas."
      : "Parada de emergência desativada.",
  };
}
