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
 * ApprovalManager — Sistema de Aprovação Humana com Atomicidade Estrita (Etapa 3).
 *
 * Garantias obrigatórias de concorrência e integridade no backend:
 * 1. Somente aprovações em estado `PENDING` podem transicionar para `APPROVED`, `REJECTED`, `EXPIRED` ou `CANCELLED`.
 * 2. Toda transição usa `updateMany` condicional (id + companyId + taskId + stepId + status = PENDING [+ expiresAt + parametersHash])
 *    dentro de transação, verificando `count === 1` antes de prosseguir.
 * 3. Se `count !== 1`, retorna conflito de estado (`ALREADY_DECIDED`) e nenhuma operação é executada.
 * 4. Qualquer alteração nos parâmetros invalida o hash SHA-256 e impede aprovação/execução.
 * 5. Apenas perfis autorizados (`requiredRoles` ∩ `policy.approverRoles`) podem aprovar ou rejeitar.
 */

const DEFAULT_APPROVAL_TTL_HOURS = 24;

type ApprovalConflictCode = "ALREADY_DECIDED" | "EXPIRED";

class ApprovalStateConflictError extends Error {
  readonly code: ApprovalConflictCode;

  constructor(code: ApprovalConflictCode = "ALREADY_DECIDED", message = "Conflito de estado na aprovação.") {
    super(message);
    this.name = "ApprovalStateConflictError";
    this.code = code;
  }
}

export type CreateApprovalRequestInput = {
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
};

function buildApprovalCreateData(input: CreateApprovalRequestInput) {
  const parametersHash = computeParametersHash(input.operationId, input.parameters);
  const ttlHours = input.ttlHours ?? DEFAULT_APPROVAL_TTL_HOURS;
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);

  // Sem fallback ampliativo: armazena apenas a interseção efetiva entre os perfis
  // exigidos pela operação e os autorizados pela política da empresa.
  const effectiveRoles: CompanyRole[] = input.requiredRoles.filter((r) =>
    input.policy.approverRoles.includes(r),
  );

  return {
    expiresAt,
    ttlHours,
    parametersHash,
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
      status: "PENDING" as const,
      expiresAt,
    },
  };
}

/**
 * Dispara os efeitos colaterais observáveis (auditoria e notificação) da solicitação
 * de aprovação. Deve ser chamado somente depois que a transação de criação for confirmada.
 */
export async function emitApprovalRequestedSideEffects(input: CreateApprovalRequestInput): Promise<void> {
  const ttlHours = input.ttlHours ?? DEFAULT_APPROVAL_TTL_HOURS;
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
      message: `${input.impact.estimatedImpact} Expira em ${ttlHours}h.`,
      link: "/operacoes-autonomas?tab=aprovacoes",
    }),
  ]);
}

export async function createApprovalRequest(
  input: CreateApprovalRequestInput,
  options?: {
    /** Cliente transacional Prisma para criar a aprovação atomicamente com a etapa. */
    tx?: Prisma.TransactionClient;
    /** Quando true, os efeitos colaterais devem ser emitidos pelo chamador após o commit. */
    deferSideEffects?: boolean;
  },
) {
  const prepared = buildApprovalCreateData(input);
  if (prepared.data.requiredRoles.length === 0) {
    // Fail-closed: sem interseção válida entre operação e política, não cria aprovação.
    throw new Error(
      "APPROVER_ROLES_UNCONFIGURED: nenhum perfil aprovador compatível entre a operação e a política da empresa.",
    );
  }
  const client = options?.tx ?? db;
  const approval = await client.autonomousApproval.create({ data: prepared.data });

  if (!options?.deferSideEffects) {
    await emitApprovalRequestedSideEffects(input);
  }

  return approval;
}

export type ApprovalValidationResult =
  | {
      ok: true;
      approvalId: string;
      taskId: string;
      stepId: string;
      parametersHash: string;
      approvedParameters: Record<string, unknown>;
    }
  | {
      ok: false;
      code:
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "ALREADY_DECIDED"
        | "EXPIRED"
        | "PARAMETERS_MISMATCH";
      message: string;
    };

export async function validateAndApproveRequest(input: {
  ctx: AiTenantContext;
  policy: AutonomousPolicyConfig;
  approvalId: string;
  now?: Date;
}): Promise<ApprovalValidationResult> {
  const now = input.now ?? new Date();
  const approval = await db.autonomousApproval.findFirst({
    where: { id: input.approvalId, companyId: input.ctx.companyId },
    include: {
      step: {
        select: {
          id: true,
          companyId: true,
          taskId: true,
          operationId: true,
          parameters: true,
          parametersHash: true,
          status: true,
        },
      },
      task: { select: { id: true, companyId: true, correlationId: true } },
    },
  });

  if (!approval) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Solicitação de aprovação não encontrada para esta empresa.",
    };
  }

  // Defesa em profundidade: confirma vínculo consistente entre empresa, tarefa e etapa.
  if (
    approval.companyId !== input.ctx.companyId ||
    approval.task.companyId !== input.ctx.companyId ||
    approval.step.companyId !== input.ctx.companyId ||
    approval.step.taskId !== approval.taskId
  ) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "Vínculo de aprovação inconsistente para esta empresa.",
    };
  }

  if (approval.status !== "PENDING") {
    return {
      ok: false,
      code: "ALREADY_DECIDED",
      message: `Esta aprovação já foi processada (status atual: ${approval.status}).`,
    };
  }

  // 1) Expiração atômica: somente transiciona se ainda estiver PENDING e expirada.
  if (approval.expiresAt.getTime() <= now.getTime()) {
    const expiredResult = await db.$transaction(async (tx) => {
      const expired = await tx.autonomousApproval.updateMany({
        where: {
          id: approval.id,
          companyId: input.ctx.companyId,
          taskId: approval.taskId,
          stepId: approval.stepId,
          status: "PENDING",
          expiresAt: { lte: now },
        },
        data: { status: "EXPIRED", decidedAt: now },
      });

      if (expired.count !== 1) {
        return "CONFLICT" as const;
      }

      await tx.autonomousTaskStep.updateMany({
        where: {
          id: approval.stepId,
          companyId: input.ctx.companyId,
          taskId: approval.taskId,
          status: "WAITING_APPROVAL",
        },
        data: { status: "EXPIRED", completedAt: now },
      });

      await tx.autonomousTask.updateMany({
        where: {
          id: approval.taskId,
          companyId: input.ctx.companyId,
          status: "WAITING_APPROVAL",
        },
        data: { status: "EXPIRED", completedAt: now },
      });

      return "EXPIRED" as const;
    });

    if (expiredResult === "CONFLICT") {
      return {
        ok: false,
        code: "ALREADY_DECIDED",
        message: "Esta aprovação já foi processada por outra requisição concorrente.",
      };
    }

    await recordAutonomousAudit({
      correlationId: approval.task.correlationId,
      companyId: input.ctx.companyId,
      taskId: approval.taskId,
      stepId: approval.stepId,
      actorUserId: input.ctx.userId,
      agentId: approval.agentId,
      operationId: approval.operationId,
      action: "approval_expired",
      outcome: "EXPIRED",
      policyVersion: input.policy.policyVersion,
    });

    return {
      ok: false,
      code: "EXPIRED",
      message: "Esta solicitação de aprovação expirou e não pode mais ser utilizada.",
    };
  }

  // 2) Verifica autorização do aprovador (perfil atual da sessão).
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

  // 3) Verifica integridade criptográfica SHA-256 entre aprovação e etapa.
  const approvedParams = (approval.parameters ?? {}) as Record<string, unknown>;
  const approvalPayloadHash = computeParametersHash(approval.operationId, approvedParams);
  const currentStepHash = computeParametersHash(
    approval.step.operationId,
    (approval.step.parameters ?? {}) as Record<string, unknown>,
  );

  if (
    approvalPayloadHash !== approval.parametersHash ||
    currentStepHash !== approval.parametersHash ||
    approval.step.parametersHash !== approval.parametersHash
  ) {
    await db.autonomousApproval.updateMany({
      where: {
        id: approval.id,
        companyId: input.ctx.companyId,
        status: "PENDING",
      },
      data: {
        status: "CANCELLED",
        rejectionReason: "Parâmetros alterados após solicitação de aprovação.",
        decidedAt: now,
      },
    });
    return {
      ok: false,
      code: "PARAMETERS_MISMATCH",
      message: "Os parâmetros da operação mudaram após a solicitação. A aprovação foi invalidada.",
    };
  }

  // 4) Transição atômica única: PENDING -> APPROVED + etapa WAITING_APPROVAL -> APPROVED.
  //    Se qualquer condição falhar (corrida com aprovação, rejeição, expiração ou tampering),
  //    nenhuma linha é confirmada e a transação é revertida.
  try {
    await db.$transaction(async (tx) => {
      const updated = await tx.autonomousApproval.updateMany({
        where: {
          id: approval.id,
          companyId: input.ctx.companyId,
          taskId: approval.taskId,
          stepId: approval.stepId,
          status: "PENDING",
          expiresAt: { gt: now },
          parametersHash: approval.parametersHash,
        },
        data: {
          status: "APPROVED",
          approverUserId: input.ctx.userId,
          decidedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new ApprovalStateConflictError(
          "ALREADY_DECIDED",
          "Aprovação já decidida ou expirada concorrentemente.",
        );
      }

      const stepUpdated = await tx.autonomousTaskStep.updateMany({
        where: {
          id: approval.stepId,
          companyId: input.ctx.companyId,
          taskId: approval.taskId,
          status: "WAITING_APPROVAL",
          parametersHash: approval.parametersHash,
        },
        data: { status: "APPROVED" },
      });

      if (stepUpdated.count !== 1) {
        throw new ApprovalStateConflictError(
          "ALREADY_DECIDED",
          "Etapa não está mais aguardando aprovação ou teve parâmetros alterados.",
        );
      }
    });
  } catch (err) {
    if (err instanceof ApprovalStateConflictError) {
      return {
        ok: false,
        code: err.code,
        message: err.message,
      };
    }
    throw err;
  }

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
    parameters: approvedParams,
    policyVersion: input.policy.policyVersion,
  });

  return {
    ok: true,
    approvalId: approval.id,
    taskId: approval.taskId,
    stepId: approval.stepId,
    parametersHash: approval.parametersHash,
    approvedParameters: approvedParams,
  };
}

export async function rejectApprovalRequest(input: {
  ctx: AiTenantContext;
  policy: AutonomousPolicyConfig;
  approvalId: string;
  reason?: string;
  now?: Date;
}): Promise<ApprovalValidationResult> {
  const now = input.now ?? new Date();
  const approval = await db.autonomousApproval.findFirst({
    where: { id: input.approvalId, companyId: input.ctx.companyId },
    include: { task: { select: { id: true, companyId: true, correlationId: true } } },
  });

  if (!approval || approval.task.companyId !== input.ctx.companyId) {
    return { ok: false, code: "NOT_FOUND", message: "Solicitação de aprovação não encontrada." };
  }

  if (approval.status !== "PENDING") {
    if (approval.status === "EXPIRED") {
      return {
        ok: false,
        code: "EXPIRED",
        message: "Esta solicitação de aprovação expirou e não pode ser rejeitada.",
      };
    }
    return { ok: false, code: "ALREADY_DECIDED", message: "Esta aprovação já foi decidida." };
  }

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
      action: "approval_reject_denied_unauthorized",
      outcome: "FORBIDDEN",
      policyVersion: input.policy.policyVersion,
    });
    return { ok: false, code: "FORBIDDEN", message: "Sem permissão para rejeitar esta operação." };
  }

  const rejectionReason = input.reason?.trim() || "Rejeitada pelo aprovador.";

  // Transição atômica condicional PENDING (não expirada) -> REJECTED.
  // Qualquer count !== 1 lança erro e reverte toda a transação (aprovação, etapa e tarefa).
  try {
    await db.$transaction(async (tx) => {
      const updated = await tx.autonomousApproval.updateMany({
        where: {
          id: approval.id,
          companyId: input.ctx.companyId,
          taskId: approval.taskId,
          stepId: approval.stepId,
          status: "PENDING",
          expiresAt: { gt: now },
        },
        data: {
          status: "REJECTED",
          approverUserId: input.ctx.userId,
          rejectionReason,
          decidedAt: now,
        },
      });

      if (updated.count !== 1) {
        const current = await tx.autonomousApproval.findFirst({
          where: { id: approval.id, companyId: input.ctx.companyId },
          select: { status: true, expiresAt: true },
        });

        if (
          current?.status === "EXPIRED" ||
          (current?.status === "PENDING" && current.expiresAt.getTime() <= now.getTime())
        ) {
          throw new ApprovalStateConflictError(
            "EXPIRED",
            "Esta solicitação de aprovação expirou e não pode ser rejeitada.",
          );
        }

        throw new ApprovalStateConflictError(
          "ALREADY_DECIDED",
          "Esta aprovação já foi processada por outra requisição concorrente.",
        );
      }

      const stepUpdated = await tx.autonomousTaskStep.updateMany({
        where: {
          id: approval.stepId,
          companyId: input.ctx.companyId,
          taskId: approval.taskId,
          status: "WAITING_APPROVAL",
        },
        data: { status: "REJECTED", errorMessage: rejectionReason, completedAt: now },
      });

      if (stepUpdated.count !== 1) {
        throw new ApprovalStateConflictError(
          "ALREADY_DECIDED",
          "Etapa inexistente ou não está mais aguardando aprovação; rejeição revertida.",
        );
      }

      const taskUpdated = await tx.autonomousTask.updateMany({
        where: {
          id: approval.taskId,
          companyId: input.ctx.companyId,
          status: { in: ["WAITING_APPROVAL", "PENDING", "PLANNING"] },
        },
        data: { status: "REJECTED", errorMessage: rejectionReason, completedAt: now },
      });

      if (taskUpdated.count !== 1) {
        throw new ApprovalStateConflictError(
          "ALREADY_DECIDED",
          "Tarefa já foi encerrada ou não está mais aguardando decisão; rejeição revertida.",
        );
      }
    });
  } catch (err) {
    if (err instanceof ApprovalStateConflictError) {
      return {
        ok: false,
        code: err.code,
        message: err.message,
      };
    }
    throw err;
  }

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
    parametersHash: approval.parametersHash,
    approvedParameters: (approval.parameters ?? {}) as Record<string, unknown>,
  };
}
