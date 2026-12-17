import "server-only";
import type { CompanyRole, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { AiTenantContext } from "@/lib/ai/registry";
import { computeParametersHash } from "@/lib/ai/autonomous/policy";
import { notifyAutonomousEvent, recordAutonomousAudit } from "@/lib/ai/autonomous/audit";
import type {
  AutonomousPolicyConfig,
  AutonomousRiskLevel,
  OperationImpactPreview,
} from "@/lib/ai/autonomous/types";

/**
 * ApprovalManager — Sistema de Aprovação Humana (Etapa 3).
 *
 * Regras obrigatórias garantidas no backend:
 * 1. Aprovação vinculada a `companyId`, `taskId`, `stepId` e `parametersHash` (SHA-256).
 * 2. Expiração automática: aprovações vencidas não podem ser usadas.
 * 3. Alteração nos parâmetros após criação/aprovação invalida a aprovação.
 * 4. Apenas perfis autorizados (`requiredRoles` ∩ `policy.approverRoles`) podem aprovar/rejeitar.
 * 5. Aprovações já decididas não podem ser reutilizadas.
 */

const DEFAULT_APPROVAL_TTL_HOURS = 24;

export async function createApprovalRequest(input: {
  policy: AutonomousPolicyConfig;
  correlationId: string;
  taskId: string;
  stepId: string;
  requestedByUserId: string;
  operationId: string;
  operationName: string;
  agentId: string;
  reason: string;
  parameters: Record<string, unknown>;
  riskLevel: AutonomousRiskLevel;
  requiredRoles: readonly CompanyRole[];
  impact: OperationImpactPreview;
  ttlHours?: number;
}) {
  const parametersHash = computeParametersHash(input.operationId, input.parameters);
  const expiresAt = new Date(
    Date.now() + (input.ttlHours ?? DEFAULT_APPROVAL_TTL_HOURS) * 3_600_000,
  );

  const allowedApprovers = input.requiredRoles.filter((r) =>
    input.policy.approverRoles.includes(r),
  );
  const effectiveRoles: CompanyRole[] =
    allowedApprovers.length > 0 ? allowedApprovers : ["PROPRIETARIO", "ADMINISTRADOR"];

  const approval = await db.autonomousApproval.create({
    data: {
      companyId: input.policy.companyId,
      taskId: input.taskId,
      stepId: input.stepId,
      requestedByUserId: input.requestedByUserId,
      operationId: input.operationId,
      operationName: input.operationName,
      agentId: input.agentId,
      reason: input.reason,
      parameters: input.parameters as Prisma.InputJsonValue,
      parametersHash,
      changesSummary: input.impact.changesSummary,
      recipientsSummary: input.impact.recipientsSummary ?? null,
      estimatedImpact: input.impact.estimatedImpact,
      risks: input.impact.risks,
      requiredRoles: effectiveRoles,
      riskLevel: input.riskLevel,
      status: "PENDING",
      expiresAt,
    },
  });

  await Promise.all([
    recordAutonomousAudit({
      correlationId: input.correlationId,
      companyId: input.policy.companyId,
      taskId: input.taskId,
      stepId: input.stepId,
      actorUserId: input.requestedByUserId,
      agentId: input.agentId,
      operationId: input.operationId,
      action: "approval_requested",
      outcome: "WAITING_APPROVAL",
      parameters: input.parameters,
      policyVersion: input.policy.policyVersion,
    }),
    notifyAutonomousEvent({
      policy: input.policy,
      event: "approval_pending",
      title: `Aprovação pendente: ${input.operationName}`,
      message: `${input.impact.estimatedImpact} Expira em ${DEFAULT_APPROVAL_TTL_HOURS}h.`,
      link: "/operacoes-autonomas?tab=aprovacoes",
    }),
  ]);

  return approval;
}

export type ApprovalValidationResult =
  | { ok: true; approvalId: string; taskId: string; stepId: string }
  | { ok: false; code: "NOT_FOUND" | "FORBIDDEN" | "ALREADY_DECIDED" | "EXPIRED" | "PARAMETERS_MISMATCH"; message: string };

export async function validateAndApproveRequest(input: {
  ctx: AiTenantContext;
  policy: AutonomousPolicyConfig;
  approvalId: string;
}): Promise<ApprovalValidationResult> {
  const approval = await db.autonomousApproval.findFirst({
    where: { id: input.approvalId, companyId: input.ctx.companyId },
    include: {
      step: { select: { id: true, operationId: true, parameters: true, parametersHash: true } },
      task: { select: { id: true, correlationId: true } },
    },
  });

  if (!approval) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Solicitação de aprovação não encontrada para esta empresa.",
    };
  }

  if (approval.status !== "PENDING") {
    return {
      ok: false,
      code: "ALREADY_DECIDED",
      message: `Esta aprovação já foi processada (status atual: ${approval.status}).`,
    };
  }

  if (approval.expiresAt.getTime() <= Date.now()) {
    await db.$transaction([
      db.autonomousApproval.update({
        where: { id: approval.id },
        data: { status: "EXPIRED", decidedAt: new Date() },
      }),
      db.autonomousTaskStep.update({
        where: { id: approval.stepId },
        data: { status: "EXPIRED" },
      }),
      db.autonomousTask.update({
        where: { id: approval.taskId },
        data: { status: "EXPIRED", completedAt: new Date() },
      }),
    ]);

    return {
      ok: false,
      code: "EXPIRED",
      message: "Esta solicitação de aprovação expirou e não pode mais ser utilizada.",
    };
  }

  // Verifica autorização do aprovador (perfil atual da sessão).
  if (
    !approval.requiredRoles.includes(input.ctx.role as CompanyRole) ||
    !input.policy.approverRoles.includes(input.ctx.role)
  ) {
    await recordAutonomousAudit({
      correlationId: approval.task.correlationId,
      companyId: input.ctx.companyId,
      taskId: approval.taskId,
      stepId: approval.stepId,
      actorUserId: input.ctx.userId,
      agentId: approval.agentId,
      operationId: approval.operationId,
      action: "approval_denied_unauthorized",
      outcome: "FORBIDDEN",
      policyVersion: input.policy.policyVersion,
    });

    return {
      ok: false,
      code: "FORBIDDEN",
      message: "Você não possui permissão para aprovar esta operação.",
    };
  }

  // Verifica integridade criptográfica dos parâmetros (impede alteração pós-solicitação).
  const currentStepHash = computeParametersHash(
    approval.step.operationId,
    (approval.step.parameters ?? {}) as Record<string, unknown>,
  );
  if (currentStepHash !== approval.parametersHash || approval.step.parametersHash !== approval.parametersHash) {
    await db.autonomousApproval.update({
      where: { id: approval.id },
      data: {
        status: "CANCELLED",
        rejectionReason: "Parâmetros alterados após solicitação de aprovação.",
        decidedAt: new Date(),
      },
    });
    return {
      ok: false,
      code: "PARAMETERS_MISMATCH",
      message: "Os parâmetros da operação mudaram após a solicitação. A aprovação foi invalidada.",
    };
  }

  // Marca aprovação de forma atômica (impede corrida / dupla aprovação).
  const updated = await db.autonomousApproval.updateMany({
    where: { id: approval.id, companyId: input.ctx.companyId, status: "PENDING" },
    data: {
      status: "APPROVED",
      approverUserId: input.ctx.userId,
      decidedAt: new Date(),
    },
  });

  if (updated.count !== 1) {
    return {
      ok: false,
      code: "ALREADY_DECIDED",
      message: "Esta aprovação já foi decidida por outro usuário.",
    };
  }

  await db.autonomousTaskStep.update({
    where: { id: approval.stepId },
    data: { status: "APPROVED" },
  });

  await recordAutonomousAudit({
    correlationId: approval.task.correlationId,
    companyId: input.ctx.companyId,
    taskId: approval.taskId,
    stepId: approval.stepId,
    actorUserId: approval.requestedByUserId,
    approverUserId: input.ctx.userId,
    agentId: approval.agentId,
    operationId: approval.operationId,
    action: "approval_granted",
    outcome: "APPROVED",
    parameters: (approval.parameters ?? {}) as Record<string, unknown>,
    policyVersion: input.policy.policyVersion,
  });

  return {
    ok: true,
    approvalId: approval.id,
    taskId: approval.taskId,
    stepId: approval.stepId,
  };
}

export async function rejectApprovalRequest(input: {
  ctx: AiTenantContext;
  policy: AutonomousPolicyConfig;
  approvalId: string;
  reason?: string;
}): Promise<ApprovalValidationResult> {
  const approval = await db.autonomousApproval.findFirst({
    where: { id: input.approvalId, companyId: input.ctx.companyId },
    include: { task: { select: { id: true, correlationId: true } } },
  });

  if (!approval) {
    return { ok: false, code: "NOT_FOUND", message: "Solicitação de aprovação não encontrada." };
  }

  if (approval.status !== "PENDING") {
    return { ok: false, code: "ALREADY_DECIDED", message: "Esta aprovação já foi decidida." };
  }

  if (
    !approval.requiredRoles.includes(input.ctx.role as CompanyRole) ||
    !input.policy.approverRoles.includes(input.ctx.role)
  ) {
    return { ok: false, code: "FORBIDDEN", message: "Sem permissão para rejeitar esta operação." };
  }

  const rejectionReason = input.reason?.trim() || "Rejeitada pelo aprovador.";

  await db.$transaction([
    db.autonomousApproval.update({
      where: { id: approval.id },
      data: {
        status: "REJECTED",
        approverUserId: input.ctx.userId,
        rejectionReason,
        decidedAt: new Date(),
      },
    }),
    db.autonomousTaskStep.update({
      where: { id: approval.stepId },
      data: { status: "REJECTED", errorMessage: rejectionReason, completedAt: new Date() },
    }),
    db.autonomousTask.update({
      where: { id: approval.taskId },
      data: { status: "REJECTED", errorMessage: rejectionReason, completedAt: new Date() },
    }),
  ]);

  await recordAutonomousAudit({
    correlationId: approval.task.correlationId,
    companyId: input.ctx.companyId,
    taskId: approval.taskId,
    stepId: approval.stepId,
    actorUserId: approval.requestedByUserId,
    approverUserId: input.ctx.userId,
    agentId: approval.agentId,
    operationId: approval.operationId,
    action: "approval_rejected",
    outcome: "REJECTED",
    errorMessage: rejectionReason,
    policyVersion: input.policy.policyVersion,
  });

  return {
    ok: true,
    approvalId: approval.id,
    taskId: approval.taskId,
    stepId: approval.stepId,
  };
}
