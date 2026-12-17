import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { redactSecrets } from "@/lib/ai/policy";
import { notifyCompany } from "@/lib/services/notifications";
import type { AutonomousPolicyConfig } from "@/lib/ai/autonomous/types";

/**
 * AutonomousAuditService (Etapa 3).
 *
 * Grava trilha imutável em `AutonomousAuditLog`, replica eventos críticos no
 * `AuditLog` global do ManageOne e dispara notificações internas via
 * `notifyCompany` sem nunca registrar segredos ou credenciais.
 */

export function sanitizeAuditValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSecrets(value).slice(0, 1000);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map(sanitizeAuditValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(password|passwd|secret|token|apikey|api_key|authorization|credential|cookie|private_?key|jwt|bearer|cron_?secret)/i.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeAuditValue(v);
      }
    }
    return out;
  }
  return value;
}

export async function recordAutonomousAudit(entry: {
  correlationId: string;
  companyId: string;
  taskId?: string | null;
  stepId?: string | null;
  actorUserId?: string | null;
  approverUserId?: string | null;
  agentId?: string | null;
  operationId?: string | null;
  action: string;
  outcome: string;
  parameters?: Record<string, unknown> | null;
  previousState?: Record<string, unknown> | null;
  nextState?: Record<string, unknown> | null;
  errorMessage?: string | null;
  source?: string;
  policyVersion?: number;
}): Promise<void> {
  const safeParams = entry.parameters
    ? (sanitizeAuditValue(entry.parameters) as Prisma.InputJsonValue)
    : undefined;
  const safePrev = entry.previousState
    ? (sanitizeAuditValue(entry.previousState) as Prisma.InputJsonValue)
    : undefined;
  const safeNext = entry.nextState
    ? (sanitizeAuditValue(entry.nextState) as Prisma.InputJsonValue)
    : undefined;
  const safeError = entry.errorMessage
    ? redactSecrets(entry.errorMessage).slice(0, 500)
    : null;

  try {
    await db.autonomousAuditLog.create({
      data: {
        correlationId: entry.correlationId,
        companyId: entry.companyId,
        taskId: entry.taskId ?? null,
        stepId: entry.stepId ?? null,
        actorUserId: entry.actorUserId ?? null,
        approverUserId: entry.approverUserId ?? null,
        agentId: entry.agentId ?? null,
        operationId: entry.operationId ?? null,
        action: entry.action,
        outcome: entry.outcome,
        parameters: safeParams,
        previousState: safePrev,
        nextState: safeNext,
        errorMessage: safeError,
        source: entry.source ?? "UI",
        policyVersion: entry.policyVersion ?? 1,
      },
    });
  } catch (error) {
    console.error("[autonomous:audit] falha ao gravar AutonomousAuditLog", {
      correlationId: entry.correlationId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }

  await audit({
    companyId: entry.companyId,
    actorUserId: entry.approverUserId ?? entry.actorUserId ?? null,
    action: `autonomous.${entry.action}`,
    entity: "AutonomousTask",
    entityId: entry.taskId ?? undefined,
    metadata: {
      correlationId: entry.correlationId,
      operationId: entry.operationId ?? null,
      agentId: entry.agentId ?? null,
      outcome: entry.outcome,
      policyVersion: entry.policyVersion ?? 1,
    },
  });
}

export async function notifyAutonomousEvent(params: {
  policy: AutonomousPolicyConfig;
  event: "approval_pending" | "task_completed" | "task_partial" | "task_failed" | "schedule_executed" | "schedule_disabled";
  title: string;
  message: string;
  userId?: string | null;
  link?: string;
}): Promise<void> {
  const { policy, event, title, message, userId, link } = params;

  if (event === "approval_pending" && !policy.notifyOnApproval) return;
  if ((event === "task_completed" || event === "schedule_executed") && !policy.notifyOnCompletion) return;
  if ((event === "task_failed" || event === "task_partial" || event === "schedule_disabled") && !policy.notifyOnFailure) return;

  const priority =
    event === "task_failed" || event === "approval_pending"
      ? "ALTA"
      : event === "task_partial" || event === "schedule_disabled"
        ? "MEDIA"
        : "BAIXA";

  try {
    await notifyCompany({
      companyId: policy.companyId,
      userId: userId ?? null,
      type: "SISTEMA",
      title: title.slice(0, 120),
      message: message.slice(0, 400),
      priority,
      link: link ?? "/operacoes-autonomas",
    });
  } catch (error) {
    console.error("[autonomous:notify] falha ao criar notificação", {
      event,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}
