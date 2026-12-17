import "server-only";
import { randomUUID } from "node:crypto";
import type { CompanyRole, Priority, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { AiRole, AiTenantContext } from "@/lib/ai/registry";
import {
  defaultSpecializedAgentRegistry,
  loadCompanyAgentOverrides,
  type SpecializedAgentId,
} from "@/lib/ai/agents";
import {
  DEFAULT_AUTONOMOUS_POLICY,
  type AutonomousDashboardStats,
  type AutonomousPolicyConfig,
  type AutonomousScheduleFrequency,
  type AutonomousTaskStatus,
  type AutonomyLevel,
} from "@/lib/ai/autonomous/types";
import {
  computeParametersHash,
  evaluateOperationPolicy,
} from "@/lib/ai/autonomous/policy";
import { redactSecrets } from "@/lib/ai/policy";
import { notifyAutonomousEvent, recordAutonomousAudit } from "@/lib/ai/autonomous/audit";
import {
  defaultOperationRegistry,
  type OperationRegistry,
} from "@/lib/ai/autonomous/operations";
import { buildAutonomousTaskPlan } from "@/lib/ai/autonomous/planner";
import {
  createApprovalRequest,
  emitApprovalRequestedSideEffects,
  rejectApprovalRequest,
  validateAndApproveRequest,
} from "@/lib/ai/autonomous/approvals";
import {
  DEFAULT_SCHEDULE_TIMEZONE,
  buildScheduleIdempotencyKey,
  computeNextRunAt,
  isValidIanaTimeZone,
} from "@/lib/ai/autonomous/scheduler";

const LOCK_STALE_MS = 10 * 60_000;

export type ListPaginationMeta = {
  limit: number;
  offset: number;
  hasMore: boolean;
  nextOffset: number | null;
};

export type PaginatedList<T> = {
  items: T[];
  pagination: ListPaginationMeta;
};

function normalizePagination(
  options: { limit?: number; offset?: number } | undefined,
  defaultLimit: number,
  maxLimit: number,
): { limit: number; offset: number } {
  const rawLimit = Number(options?.limit ?? defaultLimit);
  const rawOffset = Number(options?.offset ?? 0);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(maxLimit, Math.max(1, Math.trunc(rawLimit)))
    : defaultLimit;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  return { limit, offset };
}

function toPage<T>(rows: T[], limit: number, offset: number): PaginatedList<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items,
    pagination: {
      limit,
      offset,
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
    },
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toPolicyConfig(
  companyId: string,
  row: {
    policyVersion: number;
    autonomyLevel: number;
    enabled: boolean;
    allowedAgents: string[];
    allowedOperations: string[];
    approvalRequiredOps: string[];
    maxFinancialCents: number;
    maxQuantityPerOperation: number;
    maxConcurrentTasks: number;
    maxStepsPerPlan: number;
    maxDailyExecutions: number;
    maxExternalMessagesDay: number;
    maxScheduledAutomations: number;
    allowedHoursStart: number;
    allowedHoursEnd: number;
    allowedDaysOfWeek: number[];
    allowedChannels: string[];
    approverRoles: CompanyRole[];
    notifyOnApproval: boolean;
    notifyOnCompletion: boolean;
    notifyOnFailure: boolean;
    emergencyStop: boolean;
  } | null,
): AutonomousPolicyConfig {
  if (!row) {
    return { companyId, ...DEFAULT_AUTONOMOUS_POLICY };
  }
  const safeLevel = Math.max(0, Math.min(3, row.autonomyLevel)) as AutonomyLevel;
  return {
    companyId,
    policyVersion: row.policyVersion,
    autonomyLevel: safeLevel,
    enabled: row.enabled,
    allowedAgents: row.allowedAgents,
    allowedOperations: row.allowedOperations,
    approvalRequiredOps: row.approvalRequiredOps,
    maxFinancialCents: row.maxFinancialCents,
    maxQuantityPerOperation: row.maxQuantityPerOperation,
    maxConcurrentTasks: row.maxConcurrentTasks,
    maxStepsPerPlan: row.maxStepsPerPlan,
    maxDailyExecutions: row.maxDailyExecutions,
    maxExternalMessagesDay: row.maxExternalMessagesDay,
    maxScheduledAutomations: row.maxScheduledAutomations,
    allowedHoursStart: row.allowedHoursStart,
    allowedHoursEnd: row.allowedHoursEnd,
    allowedDaysOfWeek: row.allowedDaysOfWeek,
    allowedChannels: row.allowedChannels,
    approverRoles: row.approverRoles as AiRole[],
    notifyOnApproval: row.notifyOnApproval,
    notifyOnCompletion: row.notifyOnCompletion,
    notifyOnFailure: row.notifyOnFailure,
    emergencyStop: row.emergencyStop,
  };
}

export class ManageOneAutonomousOperationsEngine {
  private readonly registry: OperationRegistry;

  constructor(deps: { operationRegistry?: OperationRegistry } = {}) {
    this.registry = deps.operationRegistry ?? defaultOperationRegistry;
  }

  listOperations() {
    return this.registry.listPublicMeta();
  }

  async getCompanyPolicy(companyId: string): Promise<AutonomousPolicyConfig> {
    const row = await db.autonomousPolicy.findUnique({ where: { companyId } }).catch(() => null);
    return toPolicyConfig(companyId, row);
  }

  async updateCompanyPolicy(
    ctx: AiTenantContext,
    patch: Partial<Omit<AutonomousPolicyConfig, "companyId" | "policyVersion">>,
  ): Promise<AutonomousPolicyConfig> {
    const current = await this.getCompanyPolicy(ctx.companyId);
    const nextVersion = current.policyVersion + 1;

    const saved = await db.autonomousPolicy.upsert({
      where: { companyId: ctx.companyId },
      create: {
        companyId: ctx.companyId,
        policyVersion: 1,
        autonomyLevel: patch.autonomyLevel ?? current.autonomyLevel,
        enabled: patch.enabled ?? current.enabled,
        allowedAgents: patch.allowedAgents ?? current.allowedAgents,
        allowedOperations: patch.allowedOperations ?? current.allowedOperations,
        approvalRequiredOps: patch.approvalRequiredOps ?? current.approvalRequiredOps,
        maxFinancialCents: patch.maxFinancialCents ?? current.maxFinancialCents,
        maxQuantityPerOperation: patch.maxQuantityPerOperation ?? current.maxQuantityPerOperation,
        maxConcurrentTasks: patch.maxConcurrentTasks ?? current.maxConcurrentTasks,
        maxStepsPerPlan: patch.maxStepsPerPlan ?? current.maxStepsPerPlan,
        maxDailyExecutions: patch.maxDailyExecutions ?? current.maxDailyExecutions,
        maxExternalMessagesDay: patch.maxExternalMessagesDay ?? current.maxExternalMessagesDay,
        maxScheduledAutomations: patch.maxScheduledAutomations ?? current.maxScheduledAutomations,
        allowedHoursStart: patch.allowedHoursStart ?? current.allowedHoursStart,
        allowedHoursEnd: patch.allowedHoursEnd ?? current.allowedHoursEnd,
        allowedDaysOfWeek: patch.allowedDaysOfWeek ?? current.allowedDaysOfWeek,
        allowedChannels: patch.allowedChannels ?? current.allowedChannels,
        approverRoles: (patch.approverRoles ?? current.approverRoles) as CompanyRole[],
        notifyOnApproval: patch.notifyOnApproval ?? current.notifyOnApproval,
        notifyOnCompletion: patch.notifyOnCompletion ?? current.notifyOnCompletion,
        notifyOnFailure: patch.notifyOnFailure ?? current.notifyOnFailure,
        emergencyStop: patch.emergencyStop ?? current.emergencyStop,
      },
      update: {
        policyVersion: nextVersion,
        ...(patch.autonomyLevel !== undefined ? { autonomyLevel: patch.autonomyLevel } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.allowedAgents !== undefined ? { allowedAgents: patch.allowedAgents } : {}),
        ...(patch.allowedOperations !== undefined ? { allowedOperations: patch.allowedOperations } : {}),
        ...(patch.approvalRequiredOps !== undefined ? { approvalRequiredOps: patch.approvalRequiredOps } : {}),
        ...(patch.maxFinancialCents !== undefined ? { maxFinancialCents: patch.maxFinancialCents } : {}),
        ...(patch.maxQuantityPerOperation !== undefined ? { maxQuantityPerOperation: patch.maxQuantityPerOperation } : {}),
        ...(patch.maxConcurrentTasks !== undefined ? { maxConcurrentTasks: patch.maxConcurrentTasks } : {}),
        ...(patch.maxStepsPerPlan !== undefined ? { maxStepsPerPlan: patch.maxStepsPerPlan } : {}),
        ...(patch.maxDailyExecutions !== undefined ? { maxDailyExecutions: patch.maxDailyExecutions } : {}),
        ...(patch.maxExternalMessagesDay !== undefined ? { maxExternalMessagesDay: patch.maxExternalMessagesDay } : {}),
        ...(patch.maxScheduledAutomations !== undefined ? { maxScheduledAutomations: patch.maxScheduledAutomations } : {}),
        ...(patch.allowedHoursStart !== undefined ? { allowedHoursStart: patch.allowedHoursStart } : {}),
        ...(patch.allowedHoursEnd !== undefined ? { allowedHoursEnd: patch.allowedHoursEnd } : {}),
        ...(patch.allowedDaysOfWeek !== undefined ? { allowedDaysOfWeek: patch.allowedDaysOfWeek } : {}),
        ...(patch.allowedChannels !== undefined ? { allowedChannels: patch.allowedChannels } : {}),
        ...(patch.approverRoles !== undefined ? { approverRoles: patch.approverRoles as CompanyRole[] } : {}),
        ...(patch.notifyOnApproval !== undefined ? { notifyOnApproval: patch.notifyOnApproval } : {}),
        ...(patch.notifyOnCompletion !== undefined ? { notifyOnCompletion: patch.notifyOnCompletion } : {}),
        ...(patch.notifyOnFailure !== undefined ? { notifyOnFailure: patch.notifyOnFailure } : {}),
        ...(patch.emergencyStop !== undefined ? { emergencyStop: patch.emergencyStop } : {}),
      },
    });

    const updated = toPolicyConfig(ctx.companyId, saved);
    await recordAutonomousAudit({
      correlationId: randomUUID(),
      companyId: ctx.companyId,
      actorUserId: ctx.userId,
      action: "policy_updated",
      outcome: "SUCCESS",
      previousState: {
        autonomyLevel: current.autonomyLevel,
        enabled: current.enabled,
        emergencyStop: current.emergencyStop,
      },
      nextState: {
        autonomyLevel: updated.autonomyLevel,
        enabled: updated.enabled,
        emergencyStop: updated.emergencyStop,
      },
      policyVersion: updated.policyVersion,
    });

    return updated;
  }

  /**
   * Recebe uma solicitação, valida limites operacionais, cria o plano estruturado,
   * persiste a tarefa e executa imediatamente as etapas autorizadas.
   */
  async submitRequest(input: {
    ctx: AiTenantContext;
    request: string;
    explicitAgentId?: SpecializedAgentId | null;
    explicitOperation?: {
      operationId: string;
      parameters: Record<string, unknown>;
      description?: string;
    } | null;
    idempotencyKey?: string | null;
    scheduleId?: string | null;
    source?: "UI" | "API" | "IA_CHAT" | "SCHEDULE";
  }): Promise<
    | { ok: true; taskId: string; correlationId: string; status: AutonomousTaskStatus; deduplicated?: boolean }
    | { ok: false; code: string; message: string }
  > {
    const { ctx } = input;
    const policy = await this.getCompanyPolicy(ctx.companyId);

    if (policy.emergencyStop) {
      return {
        ok: false,
        code: "EMERGENCY_STOP",
        message: "Interrupção de emergência ativa. Desative-a nas Configurações de Autonomia para continuar.",
      };
    }

    if (!policy.enabled) {
      return {
        ok: false,
        code: "POLICY_DISABLED",
        message: "As Operações Autônomas estão desativadas para esta empresa.",
      };
    }

    // Idempotência: se a mesma chave já existe, retorna a tarefa existente sem duplicar.
    if (input.idempotencyKey) {
      const existing = await db.autonomousTask.findUnique({
        where: {
          companyId_idempotencyKey: {
            companyId: ctx.companyId,
            idempotencyKey: input.idempotencyKey,
          },
        },
        select: { id: true, correlationId: true, status: true },
      });
      if (existing) {
        return {
          ok: true,
          taskId: existing.id,
          correlationId: existing.correlationId,
          status: existing.status as AutonomousTaskStatus,
          deduplicated: true,
        };
      }
    }

    // Limites operacionais (concorrência + execuções diárias).
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);

    const [runningCount, dailyCount] = await Promise.all([
      db.autonomousTask.count({
        where: { companyId: ctx.companyId, status: { in: ["PENDING", "PLANNING", "RUNNING"] } },
      }),
      db.autonomousTask.count({
        where: { companyId: ctx.companyId, createdAt: { gte: startOfDay } },
      }),
    ]);

    if (runningCount >= policy.maxConcurrentTasks) {
      return {
        ok: false,
        code: "CONCURRENCY_LIMIT_EXCEEDED",
        message: `Limite de ${policy.maxConcurrentTasks} tarefa(s) simultânea(s) atingido. Aguarde a conclusão.`,
      };
    }

    if (dailyCount >= policy.maxDailyExecutions) {
      return {
        ok: false,
        code: "DAILY_LIMIT_EXCEEDED",
        message: `Limite diário de ${policy.maxDailyExecutions} operações autônomas atingido.`,
      };
    }

    const correlationId = randomUUID();
    const overrides = await loadCompanyAgentOverrides(ctx.companyId);
    const availableAgents = defaultSpecializedAgentRegistry.listAvailableAgents(ctx, overrides);

    const plan = input.explicitOperation
      ? {
          title: input.explicitOperation.description || input.request.slice(0, 80),
          planSummary: `Execução direta planejada para operação ${input.explicitOperation.operationId}.`,
          primaryAgentId: (input.explicitAgentId ?? "gestao") as SpecializedAgentId,
          participatingAgentIds: [(input.explicitAgentId ?? "gestao") as SpecializedAgentId],
          moduleKey: this.registry.get(input.explicitOperation.operationId)?.moduleKey ?? null,
          priority: "MEDIA" as const,
          steps: [
            {
              stepOrder: 1,
              operationId: input.explicitOperation.operationId,
              agentId: (input.explicitAgentId ?? "gestao") as SpecializedAgentId,
              description: input.explicitOperation.description || input.request.slice(0, 140),
              parameters: input.explicitOperation.parameters,
              dependsOnOrders: [],
            },
          ],
          unsupportedActions: [] as string[],
        }
      : await buildAutonomousTaskPlan({
          request: input.request,
          availableAgents,
          explicitAgentId: input.explicitAgentId,
          maxSteps: policy.maxStepsPerPlan,
        });

    // Valida operações e parâmetros antes de persistir.
    const preparedSteps: Array<{
      stepOrder: number;
      operationId: string;
      agentId: SpecializedAgentId;
      description: string;
      parameters: Record<string, unknown>;
      parametersHash: string;
      dependsOnOrders: number[];
      riskLevel: "LOW" | "MEDIUM" | "HIGH";
      requiresApproval: boolean;
      blockedReason?: string;
    }> = [];

    for (const draftStep of plan.steps) {
      const op = this.registry.get(draftStep.operationId);
      if (!op) {
        return {
          ok: false,
          code: "OPERATION_NOT_FOUND",
          message: `Operação "${draftStep.operationId}" não registrada no OperationRegistry.`,
        };
      }
      const parsed = op.parametersSchema.safeParse(draftStep.parameters);
      if (!parsed.success) {
        return {
          ok: false,
          code: "INVALID_PARAMETERS",
          message: `Parâmetros inválidos para a operação "${op.name}".`,
        };
      }
      const validatedParams = parsed.data;
      const impact = op.previewImpact(validatedParams);
      const decision = evaluateOperationPolicy({
        ctx,
        policy,
        operation: {
          id: op.id,
          name: op.name,
          description: op.description,
          moduleKey: op.moduleKey,
          category: op.category,
          authorizedAgents: op.authorizedAgents,
          requiredRoles: op.requiredRoles,
          riskLevel: op.riskLevel,
          defaultRequiresApproval: op.defaultRequiresApproval,
          supportsAutoExecution: op.supportsAutoExecution,
          reversible: op.reversible,
          idempotent: op.idempotent,
          available: op.available,
          unavailableReason: op.unavailableReason,
        },
        agentId: draftStep.agentId,
        impact,
      });

      preparedSteps.push({
        stepOrder: draftStep.stepOrder,
        operationId: op.id,
        agentId: draftStep.agentId,
        description: draftStep.description,
        parameters: validatedParams,
        parametersHash: computeParametersHash(op.id, validatedParams),
        dependsOnOrders: draftStep.dependsOnOrders,
        riskLevel: decision.allowed ? decision.effectiveRisk : op.riskLevel,
        requiresApproval: decision.allowed ? decision.mode === "REQUIRES_APPROVAL" : false,
        blockedReason: decision.allowed ? undefined : decision.reason,
      });
    }

    const highestRisk = preparedSteps.some((s) => s.riskLevel === "HIGH")
      ? "HIGH"
      : preparedSteps.some((s) => s.riskLevel === "MEDIUM")
        ? "MEDIUM"
        : "LOW";
    const anyApproval = preparedSteps.some((s) => s.requiresApproval);

    const task = await db.autonomousTask.create({
      data: {
        correlationId,
        idempotencyKey: input.idempotencyKey ?? null,
        companyId: ctx.companyId,
        userId: ctx.userId,
        scheduleId: input.scheduleId ?? null,
        title: plan.title,
        originalRequest: input.request,
        planSummary: plan.planSummary,
        primaryAgentId: plan.primaryAgentId,
        moduleKey: plan.moduleKey,
        status: "PLANNING",
        priority: plan.priority as Priority,
        riskLevel: highestRisk,
        requiresApproval: anyApproval,
        policyVersion: policy.policyVersion,
        source: input.source ?? "UI",
        result: {
          participatingAgentIds: plan.participatingAgentIds,
          unsupportedActions: plan.unsupportedActions,
        } as Prisma.InputJsonValue,
      },
    });

    // Persiste etapas e resolve IDs de dependência.
    const orderToId = new Map<number, string>();
    for (const s of preparedSteps) {
      const depIds = s.dependsOnOrders
        .map((ord) => orderToId.get(ord))
        .filter((id): id is string => Boolean(id));

      const createdStep = await db.autonomousTaskStep.create({
        data: {
          taskId: task.id,
          companyId: ctx.companyId,
          stepOrder: s.stepOrder,
          operationId: s.operationId,
          agentId: s.agentId,
          description: s.description,
          parameters: s.parameters as Prisma.InputJsonValue,
          parametersHash: s.parametersHash,
          dependsOnStepIds: depIds,
          status: s.blockedReason ? "FAILED" : "PENDING",
          riskLevel: s.riskLevel,
          requiresApproval: s.requiresApproval,
          errorMessage: s.blockedReason ?? null,
        },
      });
      orderToId.set(s.stepOrder, createdStep.id);
    }

    await recordAutonomousAudit({
      correlationId,
      companyId: ctx.companyId,
      taskId: task.id,
      actorUserId: ctx.userId,
      agentId: plan.primaryAgentId,
      action: "task_planned",
      outcome: "PLANNING",
      parameters: { steps: preparedSteps.length, source: input.source ?? "UI" },
      source: input.source ?? "UI",
      policyVersion: policy.policyVersion,
    });

    const finalStatus = await this.executeTaskSteps(ctx, task.id, policy);
    return { ok: true, taskId: task.id, correlationId, status: finalStatus };
  }

  /**
   * Executa as etapas prontas da tarefa respeitando dependências, aprovações,
   * lock atômico por etapa (evita dupla execução concorrente), revalidação de
   * `parametersHash` no momento da execução, retry exponencial limitado (apenas
   * para operações idempotentes) e falha parcial.
   */
  async executeTaskSteps(
    ctx: AiTenantContext,
    taskId: string,
    policyOverride?: AutonomousPolicyConfig,
    approvedByUserId?: string | null,
    approvedStepLock?: {
      stepId: string;
      parametersHash: string;
      approvedParameters: Record<string, unknown>;
    } | null,
  ): Promise<AutonomousTaskStatus> {
    const policy = policyOverride ?? (await this.getCompanyPolicy(ctx.companyId));
    const task = await db.autonomousTask.findFirst({
      where: { id: taskId, companyId: ctx.companyId },
      include: { steps: { orderBy: { stepOrder: "asc" } } },
    });

    if (!task) return "FAILED";
    if (task.status === "CANCELLED" || task.status === "REJECTED") {
      return task.status as AutonomousTaskStatus;
    }

    const runStartedAt = task.startedAt ?? new Date();
    await db.autonomousTask.updateMany({
      where: {
        id: task.id,
        companyId: ctx.companyId,
        status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] },
      },
      data: { status: "RUNNING", startedAt: runStartedAt },
    });

    const stepStatusMap = new Map<string, AutonomousTaskStatus>(
      task.steps.map((s) => [s.id, s.status as AutonomousTaskStatus]),
    );
    const stepResults: Array<{
      stepOrder: number;
      operationId: string;
      agentId: string;
      status: AutonomousTaskStatus;
      summary: string;
      data?: Record<string, unknown>;
      error?: string;
    }> = [];

    for (const step of task.steps) {
      const currentStatus = stepStatusMap.get(step.id) ?? (step.status as AutonomousTaskStatus);

      if (currentStatus === "COMPLETED") {
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: "COMPLETED",
          summary: ((step.result as Record<string, unknown> | null)?.summary as string) ?? "Concluída.",
          data: (step.result as Record<string, unknown> | null)?.data as Record<string, unknown> | undefined,
        });
        continue;
      }

      if (currentStatus === "FAILED" || currentStatus === "REJECTED" || currentStatus === "CANCELLED") {
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: currentStatus,
          summary: step.errorMessage ?? "Etapa interrompida.",
          error: step.errorMessage ?? undefined,
        });
        continue;
      }

      // Verifica dependências
      const depsCompleted = step.dependsOnStepIds.every(
        (depId) => stepStatusMap.get(depId) === "COMPLETED",
      );
      if (!depsCompleted) {
        const depWaiting = step.dependsOnStepIds.some(
          (depId) => stepStatusMap.get(depId) === "WAITING_APPROVAL",
        );
        if (depWaiting) {
          stepResults.push({
            stepOrder: step.stepOrder,
            operationId: step.operationId,
            agentId: step.agentId,
            status: "PENDING",
            summary: "Aguardando aprovação de etapa anterior.",
          });
          continue;
        }
        // Dependência falhou
        await db.autonomousTaskStep.update({
          where: { id: step.id },
          data: {
            status: "CANCELLED",
            errorMessage: "Dependência anterior não concluída.",
            completedAt: new Date(),
          },
        });
        stepStatusMap.set(step.id, "CANCELLED");
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: "CANCELLED",
          summary: "Cancelada porque uma etapa dependente falhou.",
        });
        continue;
      }

      const op = this.registry.get(step.operationId);
      if (!op) {
        await db.autonomousTaskStep.update({
          where: { id: step.id },
          data: { status: "FAILED", errorMessage: "Operação não encontrada.", completedAt: new Date() },
        });
        stepStatusMap.set(step.id, "FAILED");
        continue;
      }

      const rawStepParams =
        approvedStepLock && approvedStepLock.stepId === step.id
          ? approvedStepLock.approvedParameters
          : ((step.parameters ?? {}) as Record<string, unknown>);

      const parsedParams = op.parametersSchema.safeParse(rawStepParams);
      if (!parsedParams.success) {
        await db.autonomousTaskStep.update({
          where: { id: step.id },
          data: { status: "FAILED", errorMessage: "Parâmetros inválidos na revalidação.", completedAt: new Date() },
        });
        stepStatusMap.set(step.id, "FAILED");
        continue;
      }

      // Revalida integridade criptográfica SHA-256 dos parâmetros antes de executar.
      const recomputedHash = computeParametersHash(op.id, parsedParams.data);
      const expectedHash =
        approvedStepLock && approvedStepLock.stepId === step.id
          ? approvedStepLock.parametersHash
          : step.parametersHash;

      if (expectedHash && (recomputedHash !== expectedHash || step.parametersHash !== expectedHash)) {
        const integrityMsg = "Parâmetros divergentes do hash validado. Execução bloqueada por segurança.";
        await db.autonomousTaskStep.update({
          where: { id: step.id },
          data: { status: "FAILED", errorMessage: integrityMsg, completedAt: new Date() },
        });
        stepStatusMap.set(step.id, "FAILED");
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: "FAILED",
          summary: integrityMsg,
          error: integrityMsg,
        });
        continue;
      }

      const impact = op.previewImpact(parsedParams.data);
      const decision = evaluateOperationPolicy({
        ctx,
        policy,
        operation: {
          id: op.id,
          name: op.name,
          description: op.description,
          moduleKey: op.moduleKey,
          category: op.category,
          authorizedAgents: op.authorizedAgents,
          requiredRoles: op.requiredRoles,
          riskLevel: op.riskLevel,
          defaultRequiresApproval: op.defaultRequiresApproval,
          supportsAutoExecution: op.supportsAutoExecution,
          reversible: op.reversible,
          idempotent: op.idempotent,
          available: op.available,
          unavailableReason: op.unavailableReason,
        },
        agentId: step.agentId,
        impact,
      });

      if (!decision.allowed) {
        await db.autonomousTaskStep.update({
          where: { id: step.id },
          data: { status: "FAILED", errorMessage: decision.reason, completedAt: new Date() },
        });
        stepStatusMap.set(step.id, "FAILED");
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: "FAILED",
          summary: decision.reason,
          error: decision.reason,
        });
        continue;
      }

      // Se exige aprovação e ainda não está APPROVED, reivindica atomicamente a etapa
      // (condicional ao estado anterior) e cria a aprovação na MESMA transação.
      // Apenas uma requisição concorrente consegue afetar a linha; se a criação da aprovação
      // falhar, a transição da etapa é revertida junto (rollback).
      if (decision.mode === "REQUIRES_APPROVAL" && currentStatus !== "APPROVED") {
        if (currentStatus !== "WAITING_APPROVAL") {
          // Sem fallback ampliativo: somente perfis que são simultaneamente exigidos
          // pela operação e autorizados pela política da empresa podem aprovar.
          const eligibleApproverRoles = op.requiredRoles.filter((role) =>
            policy.approverRoles.includes(role as AiRole),
          );
          if (eligibleApproverRoles.length === 0) {
            const configMsg =
              "Nenhum perfil aprovador compatível entre a operação e a política da empresa. Ajuste os perfis aprovadores nas configurações de autonomia.";
            await db.autonomousTaskStep.update({
              where: { id: step.id },
              data: { status: "FAILED", errorMessage: configMsg, completedAt: new Date() },
            });
            stepStatusMap.set(step.id, "FAILED");
            stepResults.push({
              stepOrder: step.stepOrder,
              operationId: step.operationId,
              agentId: step.agentId,
              status: "FAILED",
              summary: configMsg,
              error: configMsg,
            });
            continue;
          }

          const approvalRequestInput = {
            policy,
            correlationId: task.correlationId,
            taskId: task.id,
            stepId: step.id,
            requestedByUserId: task.userId,
            operationId: op.id,
            operationName: op.name,
            agentId: step.agentId,
            reason: decision.reason,
            parameters: parsedParams.data as Record<string, unknown>,
            riskLevel: decision.effectiveRisk,
            requiredRoles: eligibleApproverRoles as readonly CompanyRole[],
            impact,
          };

          const claimResult = await db.$transaction(async (tx) => {
            const claimedStep = await tx.autonomousTaskStep.updateMany({
              where: {
                id: step.id,
                companyId: ctx.companyId,
                taskId: task.id,
                status: currentStatus,
              },
              data: { status: "WAITING_APPROVAL", requiresApproval: true },
            });

            if (claimedStep.count !== 1) {
              // Outra requisição já reivindicou ou alterou esta etapa; não criar aprovação duplicada.
              return { claimed: false as const };
            }

            await createApprovalRequest(approvalRequestInput, {
              tx,
              deferSideEffects: true,
            });

            return { claimed: true as const };
          });

          if (claimResult.claimed) {
            await emitApprovalRequestedSideEffects(approvalRequestInput);
          }
        }
        stepStatusMap.set(step.id, "WAITING_APPROVAL");
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: "WAITING_APPROVAL",
          summary: `Aguardando aprovação humana (${decision.reason}).`,
        });
        continue;
      }

      // Reivindica atomicamente a etapa antes de executar (impede dupla execução concorrente).
      const claimed = await db.autonomousTaskStep.updateMany({
        where: {
          id: step.id,
          companyId: ctx.companyId,
          taskId: task.id,
          status: currentStatus,
          ...(expectedHash ? { parametersHash: expectedHash } : {}),
        },
        data: { status: "RUNNING", startedAt: new Date() },
      });

      if (claimed.count !== 1) {
        // Outra execução concorrente já reivindicou ou finalizou esta etapa.
        stepStatusMap.set(step.id, "RUNNING");
        stepResults.push({
          stepOrder: step.stepOrder,
          operationId: step.operationId,
          agentId: step.agentId,
          status: "RUNNING",
          summary: "Etapa já em execução concorrente; execução duplicada evitada.",
        });
        continue;
      }

      // Executa operação real com retry limitado + backoff exponencial (apenas se idempotente).
      const maxAttempts = op.idempotent ? Math.max(1, step.maxAttempts) : 1;
      const stepStartedAt = Date.now();

      let outcome = null as Awaited<ReturnType<typeof op.execute>> | null;
      let attemptsUsed = 0;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        attemptsUsed = attempt;
        try {
          outcome = await op.execute(
            {
              tenant: ctx,
              correlationId: task.correlationId,
              taskId: task.id,
              stepId: step.id,
              idempotencyKey: `${task.id}:${step.id}`,
              approvedByUserId: approvedByUserId ?? null,
            },
            parsedParams.data,
          );
          if (outcome.ok) break;
        } catch (err) {
          outcome = {
            ok: false,
            summary: `Erro inesperado ao executar ${op.name}.`,
            errorMessage: err instanceof Error ? err.message : "Erro interno",
          };
        }
        if (attempt < maxAttempts) {
          await sleep(150 * Math.pow(2, attempt - 1));
        }
      }

      const stepDurationMs = Date.now() - stepStartedAt;
      const succeeded = Boolean(outcome?.ok);
      const nextStepStatus: AutonomousTaskStatus = succeeded ? "COMPLETED" : "FAILED";

      await db.autonomousTaskStep.update({
        where: { id: step.id },
        data: {
          status: nextStepStatus,
          attempts: attemptsUsed,
          durationMs: stepDurationMs,
          completedAt: new Date(),
          result: outcome
            ? ({ summary: outcome.summary, data: outcome.data ?? null, reversible: outcome.reversible ?? op.reversible } as Prisma.InputJsonValue)
            : undefined,
          errorMessage: succeeded ? null : (outcome?.errorMessage ?? "Falha na execução."),
        },
      });
      stepStatusMap.set(step.id, nextStepStatus);

      await recordAutonomousAudit({
        correlationId: task.correlationId,
        companyId: ctx.companyId,
        taskId: task.id,
        stepId: step.id,
        actorUserId: task.userId,
        approverUserId: approvedByUserId ?? null,
        agentId: step.agentId,
        operationId: op.id,
        action: succeeded ? "step_executed" : "step_failed",
        outcome: nextStepStatus,
        parameters: parsedParams.data,
        previousState: outcome?.previousState ?? null,
        nextState: outcome?.nextState ?? null,
        errorMessage: succeeded ? null : (outcome?.errorMessage ?? null),
        source: task.source,
        policyVersion: policy.policyVersion,
      });

      stepResults.push({
        stepOrder: step.stepOrder,
        operationId: step.operationId,
        agentId: step.agentId,
        status: nextStepStatus,
        summary: outcome?.summary ?? "Falha.",
        data: outcome?.data,
        error: outcome?.errorMessage,
      });
    }

    // Determina status consolidado da tarefa.
    const statuses = Array.from(stepStatusMap.values());
    let finalStatus: AutonomousTaskStatus;
    if (statuses.includes("RUNNING")) {
      return "RUNNING";
    } else if (statuses.includes("WAITING_APPROVAL")) {
      finalStatus = "WAITING_APPROVAL";
    } else if (statuses.every((s) => s === "COMPLETED")) {
      finalStatus = "COMPLETED";
    } else if (statuses.some((s) => s === "COMPLETED") && statuses.some((s) => s === "FAILED" || s === "CANCELLED")) {
      finalStatus = "PARTIALLY_COMPLETED";
    } else {
      finalStatus = "FAILED";
    }

    const totalDurationMs = Date.now() - runStartedAt.getTime();
    const existingResult = (task.result ?? {}) as Record<string, unknown>;

    // Atualização condicional: nunca sobrescreve uma tarefa cancelada/rejeitada
    // por outra requisição enquanto esta execução estava em andamento.
    const finalUpdate = await db.autonomousTask.updateMany({
      where: {
        id: task.id,
        companyId: ctx.companyId,
        status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] },
      },
      data: {
        status: finalStatus,
        durationMs: totalDurationMs,
        completedAt: finalStatus === "WAITING_APPROVAL" ? null : new Date(),
        result: {
          ...existingResult,
          steps: stepResults,
        } as Prisma.InputJsonValue,
        errorMessage:
          finalStatus === "FAILED" || finalStatus === "PARTIALLY_COMPLETED"
            ? stepResults.find((r) => r.error)?.error ?? "Uma ou mais etapas falharam."
            : null,
      },
    });

    if ((finalUpdate?.count ?? 0) !== 1) {
      // Tarefa encerrada concorrentemente: respeita o estado persistido e não notifica.
      const persisted = await db.autonomousTask.findFirst({
        where: { id: task.id, companyId: ctx.companyId },
        select: { status: true },
      });
      const persistedStatus = persisted?.status as AutonomousTaskStatus | undefined;
      if (
        persistedStatus === "CANCELLED" ||
        persistedStatus === "REJECTED" ||
        persistedStatus === "COMPLETED"
      ) {
        return persistedStatus;
      }
      return "CANCELLED";
    }

    if (finalStatus === "COMPLETED") {
      await notifyAutonomousEvent({
        policy,
        event: "task_completed",
        title: `Tarefa autônoma concluída: ${task.title}`,
        message: `${stepResults.length} etapa(s) concluída(s) com sucesso.`,
        userId: task.userId,
      });
    } else if (finalStatus === "PARTIALLY_COMPLETED") {
      await notifyAutonomousEvent({
        policy,
        event: "task_partial",
        title: `Tarefa concluída parcialmente: ${task.title}`,
        message: "Algumas etapas foram concluídas e outras apresentaram erro. Confira os detalhes.",
        userId: task.userId,
      });
    } else if (finalStatus === "FAILED") {
      await notifyAutonomousEvent({
        policy,
        event: "task_failed",
        title: `Falha na tarefa autônoma: ${task.title}`,
        message: stepResults.find((r) => r.error)?.error ?? "Não foi possível concluir a execução.",
        userId: task.userId,
      });
    }

    return finalStatus;
  }

  async approveAndResume(ctx: AiTenantContext, approvalId: string) {
    const policy = await this.getCompanyPolicy(ctx.companyId);
    const validation = await validateAndApproveRequest({ ctx, policy, approvalId });
    if (!validation.ok) return validation;

    const taskStatus = await this.executeTaskSteps(
      ctx,
      validation.taskId,
      policy,
      ctx.userId,
      {
        stepId: validation.stepId,
        parametersHash: validation.parametersHash,
        approvedParameters: validation.approvedParameters,
      },
    );
    return {
      ok: true as const,
      approvalId: validation.approvalId,
      taskId: validation.taskId,
      taskStatus,
    };
  }

  async rejectApproval(ctx: AiTenantContext, approvalId: string, reason?: string) {
    const policy = await this.getCompanyPolicy(ctx.companyId);
    return rejectApprovalRequest({ ctx, policy, approvalId, reason });
  }

  async cancelTask(ctx: AiTenantContext, taskId: string) {
    const task = await db.autonomousTask.findFirst({
      where: { id: taskId, companyId: ctx.companyId },
      select: { id: true, correlationId: true, status: true, policyVersion: true },
    });
    if (!task) {
      return { ok: false as const, message: "Tarefa não encontrada." };
    }
    if (["COMPLETED", "CANCELLED", "REJECTED"].includes(task.status)) {
      return { ok: false as const, message: `Tarefa já encerrada (${task.status}).` };
    }

    const cancelled = await db.$transaction(async (tx) => {
      const res = await tx.autonomousTask.updateMany({
        where: {
          id: task.id,
          companyId: ctx.companyId,
          status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] },
        },
        data: { status: "CANCELLED", completedAt: new Date() },
      });
      if (res.count !== 1) return false;

      await tx.autonomousTaskStep.updateMany({
        where: {
          taskId: task.id,
          companyId: ctx.companyId,
          status: { in: ["PENDING", "WAITING_APPROVAL", "APPROVED"] },
        },
        data: { status: "CANCELLED", completedAt: new Date() },
      });
      await tx.autonomousApproval.updateMany({
        where: { taskId: task.id, companyId: ctx.companyId, status: "PENDING" },
        data: { status: "CANCELLED", decidedAt: new Date() },
      });
      return true;
    });

    if (!cancelled) {
      return { ok: false as const, message: "A tarefa já foi encerrada por outra operação." };
    }

    await recordAutonomousAudit({
      correlationId: task.correlationId,
      companyId: ctx.companyId,
      taskId: task.id,
      actorUserId: ctx.userId,
      action: "task_cancelled",
      outcome: "CANCELLED",
      policyVersion: task.policyVersion,
    });

    return { ok: true as const };
  }

  // =========================================================================
  // RECUPERAÇÃO E CONFIABILIDADE (ETAPA 4)
  // =========================================================================

  /**
   * Recupera etapas/tarefas presas após crash/timeout.
   *
   * Regras:
   * - Lock expirado = etapa em `RUNNING` com `startedAt` nulo ou anterior ao limite.
   * - Retry somente para operações idempotentes com tentativas restantes (volta a `PENDING`).
   * - Operações não idempotentes ou sem tentativas restantes são marcadas `FAILED`
   *   (nunca repetimos efeitos colaterais sem idempotência).
   * - Tarefas presas são reconciliadas por reexecução condicional (`executeTaskSteps`),
   *   que reivindica etapas atomicamente e nunca sobrescreve estados encerrados.
   */
  async recoverStuckOperations(now: Date = new Date()): Promise<{
    requeuedSteps: number;
    failedSteps: number;
    resumedTasks: number;
    skippedTasks: number;
  }> {
    const staleBefore = new Date(now.getTime() - LOCK_STALE_MS);
    const staleStepWhere = {
      status: "RUNNING" as const,
      OR: [{ startedAt: null }, { startedAt: { lt: staleBefore } }],
    };

    const staleSteps = await db.autonomousTaskStep.findMany({
      where: staleStepWhere,
      orderBy: { startedAt: "asc" },
      take: 50,
      select: {
        id: true,
        companyId: true,
        taskId: true,
        operationId: true,
        agentId: true,
        attempts: true,
        maxAttempts: true,
        startedAt: true,
        task: {
          select: {
            id: true,
            userId: true,
            correlationId: true,
            source: true,
            policyVersion: true,
            status: true,
          },
        },
      },
    });

    let requeuedSteps = 0;
    let failedSteps = 0;
    const tasksToResume = new Map<string, { companyId: string; userId: string }>();

    for (const step of staleSteps) {
      if (step.task?.status === "CANCELLED" || step.task?.status === "REJECTED") {
        // Tarefa já encerrada: apenas libera o lock da etapa sem reexecutar nada.
        await db.autonomousTaskStep.updateMany({
          where: { id: step.id, companyId: step.companyId, taskId: step.taskId, ...staleStepWhere },
          data: { status: "CANCELLED", completedAt: now },
        });
        continue;
      }

      const op = this.registry.get(step.operationId);
      const remainingAttempts = Math.max(1, step.maxAttempts) - step.attempts;
      const canRetry = Boolean(op?.idempotent) && remainingAttempts > 0;

      if (canRetry) {
        const requeued = await db.autonomousTaskStep.updateMany({
          where: { id: step.id, companyId: step.companyId, taskId: step.taskId, ...staleStepWhere },
          data: { status: "PENDING", startedAt: null, errorMessage: null },
        });
        if (requeued.count !== 1) continue;
        requeuedSteps += 1;
        await recordAutonomousAudit({
          correlationId: step.task.correlationId,
          companyId: step.companyId,
          taskId: step.taskId,
          stepId: step.id,
          actorUserId: step.task.userId,
          agentId: step.agentId,
          operationId: step.operationId,
          action: "step_lock_recovered",
          outcome: "PENDING",
          parameters: { attempts: step.attempts, maxAttempts: step.maxAttempts },
          source: step.task.source || "UI",
          policyVersion: step.task.policyVersion,
        });
      } else {
        const reason = !op?.idempotent
          ? "Execução interrompida por expiração de lock; operação não idempotente não será repetida."
          : "Execução interrompida por expiração de lock; tentativas esgotadas.";
        const failed = await db.autonomousTaskStep.updateMany({
          where: { id: step.id, companyId: step.companyId, taskId: step.taskId, ...staleStepWhere },
          data: { status: "FAILED", errorMessage: reason, completedAt: now },
        });
        if (failed.count !== 1) continue;
        failedSteps += 1;
        await recordAutonomousAudit({
          correlationId: step.task.correlationId,
          companyId: step.companyId,
          taskId: step.taskId,
          stepId: step.id,
          actorUserId: step.task.userId,
          agentId: step.agentId,
          operationId: step.operationId,
          action: "step_lock_expired",
          outcome: "FAILED",
          errorMessage: reason,
          parameters: { attempts: step.attempts, maxAttempts: step.maxAttempts },
          source: step.task.source || "UI",
          policyVersion: step.task.policyVersion,
        });
      }

      tasksToResume.set(step.taskId, {
        companyId: step.companyId,
        userId: step.task.userId,
      });
    }

    // Tarefas presas sem etapa em execução (crash antes/depois da reivindicação).
    const staleTasks = await db.autonomousTask.findMany({
      where: {
        status: { in: ["PENDING", "PLANNING", "RUNNING"] },
        OR: [
          { startedAt: null, createdAt: { lt: staleBefore } },
          { startedAt: { lt: staleBefore } },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: 10,
      select: { id: true, companyId: true, userId: true },
    });
    for (const staleTask of staleTasks) {
      if (!tasksToResume.has(staleTask.id)) {
        tasksToResume.set(staleTask.id, {
          companyId: staleTask.companyId,
          userId: staleTask.userId,
        });
      }
    }

    let resumedTasks = 0;
    let skippedTasks = 0;

    for (const [taskId, scope] of Array.from(tasksToResume.entries()).slice(0, 20)) {
      const membership = await db.membership.findUnique({
        where: {
          companyId_userId: { companyId: scope.companyId, userId: scope.userId },
        },
        include: { company: { include: { modules: { select: { key: true, enabled: true } } } } },
      });

      if (!membership || !membership.active) {
        await db.autonomousTask.updateMany({
          where: {
            id: taskId,
            companyId: scope.companyId,
            status: { in: ["PENDING", "PLANNING", "RUNNING"] },
          },
          data: {
            status: "FAILED",
            completedAt: now,
            errorMessage: "Responsável inativo durante a recuperação da tarefa.",
          },
        });
        skippedTasks += 1;
        continue;
      }

      const tenantCtx: AiTenantContext = {
        companyId: membership.companyId,
        userId: membership.userId,
        role: membership.role as AiRole,
        moduleAccess: membership.moduleAccess,
        enabledModules: membership.company.modules.map((m) => ({
          key: m.key,
          enabled: m.enabled,
        })),
      };

      try {
        const policy = await this.getCompanyPolicy(scope.companyId);
        await this.executeTaskSteps(tenantCtx, taskId, policy);
        resumedTasks += 1;
      } catch (error) {
        skippedTasks += 1;
        console.error("[autonomous:recovery] falha ao retomar tarefa", {
          taskId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }

    return { requeuedSteps, failedSteps, resumedTasks, skippedTasks };
  }

  /**
   * Expira em lote aprovações vencidas (`PENDING` com `expiresAt <= now`) de forma
   * atômica e condicional, liberando etapa/tarefa em `WAITING_APPROVAL` para `EXPIRED`.
   */
  async expireOverdueApprovals(now: Date = new Date()): Promise<{ expired: number }> {
    const overdue = await db.autonomousApproval.findMany({
      where: { status: "PENDING", expiresAt: { lte: now } },
      orderBy: { expiresAt: "asc" },
      take: 100,
      select: {
        id: true,
        companyId: true,
        taskId: true,
        stepId: true,
        agentId: true,
        operationId: true,
        task: { select: { correlationId: true } },
      },
    });

    let expired = 0;
    for (const approval of overdue) {
      const transitioned = await db.$transaction(async (tx) => {
        const updated = await tx.autonomousApproval.updateMany({
          where: {
            id: approval.id,
            companyId: approval.companyId,
            taskId: approval.taskId,
            stepId: approval.stepId,
            status: "PENDING",
            expiresAt: { lte: now },
          },
          data: { status: "EXPIRED", decidedAt: now },
        });
        if (updated.count !== 1) return false;

        await tx.autonomousTaskStep.updateMany({
          where: {
            id: approval.stepId,
            companyId: approval.companyId,
            taskId: approval.taskId,
            status: "WAITING_APPROVAL",
          },
          data: { status: "EXPIRED", completedAt: now },
        });
        await tx.autonomousTask.updateMany({
          where: {
            id: approval.taskId,
            companyId: approval.companyId,
            status: "WAITING_APPROVAL",
          },
          data: { status: "EXPIRED", completedAt: now },
        });
        return true;
      });

      if (!transitioned) continue;
      expired += 1;

      await recordAutonomousAudit({
        correlationId: approval.task.correlationId,
        companyId: approval.companyId,
        taskId: approval.taskId,
        stepId: approval.stepId,
        agentId: approval.agentId,
        operationId: approval.operationId,
        action: "approval_expired",
        outcome: "EXPIRED",
        source: "SCHEDULE",
      });
    }

    return { expired };
  }

  // =========================================================================
  // AGENDAMENTOS PERSISTENTES (FASE 5)
  // =========================================================================
  async createSchedule(input: {
    ctx: AiTenantContext;
    name: string;
    description?: string;
    requestPrompt: string;
    agentId: SpecializedAgentId;
    frequency: AutonomousScheduleFrequency;
    timezone?: string;
    startsAt?: Date;
    endsAt?: Date | null;
    maxRuns?: number | null;
  }) {
    const policy = await this.getCompanyPolicy(input.ctx.companyId);
    const activeCount = await db.autonomousSchedule.count({
      where: { companyId: input.ctx.companyId, enabled: true },
    });
    if (activeCount >= policy.maxScheduledAutomations) {
      return {
        ok: false as const,
        code: "SCHEDULE_LIMIT_EXCEEDED",
        message: `Limite de ${policy.maxScheduledAutomations} automações ativas atingido.`,
      };
    }

    const timezone = input.timezone?.trim() || DEFAULT_SCHEDULE_TIMEZONE;
    if (!isValidIanaTimeZone(timezone)) {
      return {
        ok: false as const,
        code: "INVALID_TIMEZONE",
        message: `Timezone IANA inválido: "${timezone}". Informe um identificador como America/Sao_Paulo.`,
      };
    }

    const now = new Date();
    const startsAt = input.startsAt ?? now;
    const nextRunAt = computeNextRunAt({
      frequency: input.frequency,
      from: now,
      timezone,
      startsAt,
      endsAt: input.endsAt ?? null,
      runCount: 0,
      maxRuns: input.maxRuns ?? null,
      isInitial: true,
    });

    const created = await db.autonomousSchedule.create({
      data: {
        companyId: input.ctx.companyId,
        userId: input.ctx.userId,
        name: input.name,
        description: input.description ?? null,
        requestPrompt: input.requestPrompt,
        agentId: input.agentId,
        frequency: input.frequency,
        timezone,
        enabled: true,
        startsAt,
        endsAt: input.endsAt ?? null,
        nextRunAt,
        maxRuns: input.maxRuns ?? null,
      },
    });

    await recordAutonomousAudit({
      correlationId: randomUUID(),
      companyId: input.ctx.companyId,
      actorUserId: input.ctx.userId,
      agentId: input.agentId,
      action: "schedule_created",
      outcome: "SUCCESS",
      parameters: { scheduleId: created.id, frequency: input.frequency, name: input.name },
      policyVersion: policy.policyVersion,
    });

    return { ok: true as const, schedule: created };
  }

  /**
   * Executa automações vencidas com lock otimista (`lockedAt`) e idempotência por janela.
   * Chamado por `/api/cron/autonomous`.
   */
  async runDueSchedules(now: Date = new Date()): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
  }> {
    const staleLockBefore = new Date(now.getTime() - LOCK_STALE_MS);
    const due = await db.autonomousSchedule.findMany({
      where: {
        enabled: true,
        nextRunAt: { lte: now },
        OR: [{ lockedAt: null }, { lockedAt: { lt: staleLockBefore } }],
      },
      orderBy: { nextRunAt: "asc" },
      take: 20,
    });

    let processed = 0;
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;

    for (const sched of due) {
      // Adquire lock otimista
      const acquired = await db.autonomousSchedule.updateMany({
        where: {
          id: sched.id,
          enabled: true,
          OR: [{ lockedAt: null }, { lockedAt: { lt: staleLockBefore } }],
        },
        data: { lockedAt: now },
      });

      if (acquired.count !== 1) {
        skipped += 1;
        continue;
      }

      processed += 1;
      try {
        const membership = await db.membership.findUnique({
          where: { companyId_userId: { companyId: sched.companyId, userId: sched.userId } },
          include: { company: { include: { modules: { select: { key: true, enabled: true } } } } },
        });

        if (!membership || !membership.active) {
          await db.autonomousSchedule.update({
            where: { id: sched.id },
            data: {
              enabled: false,
              lockedAt: null,
              lastRunAt: now,
              lastStatus: "CANCELLED",
              lastError: "Usuário responsável não está mais ativo na empresa.",
            },
          });
          failed += 1;
          continue;
        }

        // Etapa 9 (fail-closed): automações agendadas exigem gestor. Agendamentos
        // antigos criados por FUNCIONARIO são desativados na próxima execução em vez
        // de continuar rodando pelo cron com o perfil do funcionário.
        if (membership.role !== "PROPRIETARIO" && membership.role !== "ADMINISTRADOR") {
          await db.autonomousSchedule.update({
            where: { id: sched.id },
            data: {
              enabled: false,
              lockedAt: null,
              lastRunAt: now,
              lastStatus: "CANCELLED",
              lastError: "Automações agendadas exigem responsável gestor (proprietário ou administrador).",
            },
          });
          failed += 1;
          continue;
        }

        const tenantCtx: AiTenantContext = {
          companyId: membership.companyId,
          userId: membership.userId,
          role: membership.role as AiRole,
          moduleAccess: membership.moduleAccess,
          enabledModules: membership.company.modules.map((m) => ({
            key: m.key,
            enabled: m.enabled,
          })),
        };

        const scheduledAnchor = sched.nextRunAt ?? now;
        const safeTimezone = isValidIanaTimeZone(sched.timezone)
          ? sched.timezone
          : DEFAULT_SCHEDULE_TIMEZONE;

        const runResult = await this.submitRequest({
          ctx: tenantCtx,
          request: sched.requestPrompt,
          explicitAgentId: sched.agentId as SpecializedAgentId,
          idempotencyKey: buildScheduleIdempotencyKey(sched.id, scheduledAnchor),
          scheduleId: sched.id,
          source: "SCHEDULE",
        });

        const nextRunCount = sched.runCount + 1;
        const nextRunAt = computeNextRunAt({
          frequency: sched.frequency as AutonomousScheduleFrequency,
          from: now,
          timezone: safeTimezone,
          startsAt: sched.startsAt,
          endsAt: sched.endsAt,
          runCount: nextRunCount,
          maxRuns: sched.maxRuns,
          isInitial: false,
        });

        const shouldDisable = nextRunAt === null;
        const policy = await this.getCompanyPolicy(sched.companyId);

        await db.autonomousSchedule.update({
          where: { id: sched.id },
          data: {
            lockedAt: null,
            lastRunAt: now,
            runCount: nextRunCount,
            nextRunAt,
            enabled: !shouldDisable,
            lastStatus: runResult.ok ? runResult.status : "FAILED",
            // Mensagens persistidas são redigidas para evitar vazamento de segredos.
            lastError: runResult.ok ? null : redactSecrets(runResult.message).slice(0, 300),
          },
        });

        if (runResult.ok) {
          succeeded += 1;
          await notifyAutonomousEvent({
            policy,
            event: "schedule_executed",
            title: `Automação executada: ${sched.name}`,
            message: `Status: ${runResult.status}.`,
            userId: sched.userId,
          });
        } else {
          failed += 1;
        }

        if (shouldDisable) {
          await notifyAutonomousEvent({
            policy,
            event: "schedule_disabled",
            title: `Automação encerrada: ${sched.name}`,
            message: "A automação atingiu o limite de execuções ou data de encerramento.",
            userId: sched.userId,
          });
        }
      } catch (err) {
        failed += 1;
        await db.autonomousSchedule.update({
          where: { id: sched.id },
          data: {
            lockedAt: null,
            lastRunAt: now,
            lastStatus: "FAILED",
            lastError: redactSecrets(
              err instanceof Error ? err.message : "Erro inesperado",
            ).slice(0, 300),
          },
        });
      }
    }

    return { processed, succeeded, failed, skipped };
  }

  // =========================================================================
  // CONSULTAS E MÉTRICAS DA CENTRAL DE OPERAÇÕES AUTÔNOMAS
  // =========================================================================
  async getDashboardStats(companyId: string): Promise<AutonomousDashboardStats> {
    const [grouped, scheduledActive, durations] = await Promise.all([
      db.autonomousTask.groupBy({
        by: ["status"],
        where: { companyId },
        _count: { _all: true },
      }),
      db.autonomousSchedule.count({ where: { companyId, enabled: true } }),
      db.autonomousTask.aggregate({
        where: { companyId, durationMs: { not: null } },
        _avg: { durationMs: true },
      }),
    ]);

    const countOf = (st: AutonomousTaskStatus) =>
      grouped.find((g) => g.status === st)?._count._all ?? 0;

    const running = countOf("RUNNING") + countOf("PLANNING") + countOf("PENDING");
    const completed = countOf("COMPLETED");
    const waitingApproval = countOf("WAITING_APPROVAL");
    const failed = countOf("FAILED");
    const partiallyCompleted = countOf("PARTIALLY_COMPLETED");
    const finished = completed + failed + partiallyCompleted;

    return {
      running,
      completed,
      waitingApproval,
      failed,
      partiallyCompleted,
      scheduledActive,
      successRate: finished > 0 ? Number(((completed / finished) * 100).toFixed(1)) : 100,
      averageDurationMs: Math.round(durations._avg.durationMs ?? 0),
    };
  }

  async listTasks(
    companyId: string,
    options: { status?: AutonomousTaskStatus; limit?: number; offset?: number } = {},
  ) {
    const { limit, offset } = normalizePagination(options, 25, 50);
    const rows = await db.autonomousTask.findMany({
      where: {
        companyId,
        ...(options.status ? { status: options.status } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: limit + 1,
      include: {
        user: { select: { id: true, name: true } },
        steps: { orderBy: { stepOrder: "asc" } },
        approvals: { orderBy: { createdAt: "desc" } },
      },
    });
    return toPage(rows, limit, offset);
  }

  async getTaskDetail(companyId: string, taskId: string) {
    return db.autonomousTask.findFirst({
      where: { id: taskId, companyId },
      include: {
        user: { select: { id: true, name: true } },
        steps: { orderBy: { stepOrder: "asc" } },
        approvals: {
          orderBy: { createdAt: "desc" },
          include: {
            requestedBy: { select: { name: true } },
            approver: { select: { name: true } },
          },
        },
        auditLogs: { orderBy: { createdAt: "asc" }, take: 50 },
      },
    });
  }

  async listApprovals(
    companyId: string,
    status?: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "CANCELLED",
    options: { limit?: number; offset?: number } = {},
  ) {
    const { limit, offset } = normalizePagination(options, 40, 100);
    const rows = await db.autonomousApproval.findMany({
      where: { companyId, ...(status ? { status } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: limit + 1,
      include: {
        task: { select: { id: true, title: true, correlationId: true } },
        requestedBy: { select: { name: true } },
        approver: { select: { name: true } },
      },
    });
    return toPage(rows, limit, offset);
  }

  async listSchedules(companyId: string, options: { limit?: number; offset?: number } = {}) {
    const { limit, offset } = normalizePagination(options, 30, 100);
    const rows = await db.autonomousSchedule.findMany({
      where: { companyId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: limit + 1,
      include: {
        user: { select: { name: true } },
      },
    });
    return toPage(rows, limit, offset);
  }

  async listAuditLogs(companyId: string, options: { limit?: number; offset?: number } = {}) {
    const { limit, offset } = normalizePagination(options, 50, 100);
    const rows = await db.autonomousAuditLog.findMany({
      where: { companyId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: limit + 1,
    });
    return toPage(rows, limit, offset);
  }
}

export const autonomousOperationsEngine = new ManageOneAutonomousOperationsEngine();
