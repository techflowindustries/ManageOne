import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AiTenantContext } from "@/lib/ai/registry";
import type { AiHealthReport, AiMetricsSummary } from "@/lib/ai/core/types";

const dbMocks = vi.hoisted(() => ({
  autonomousPolicy: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  autonomousTask: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    groupBy: vi.fn(),
    aggregate: vi.fn(),
  },
  autonomousTaskStep: {
    create: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  autonomousApproval: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  autonomousSchedule: {
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  autonomousAuditLog: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  membership: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  notification: {
    findFirst: vi.fn(),
    create: vi.fn(),
  },
  aiUsageLog: {
    create: vi.fn(),
  },
  aiAgentConfig: {
    findMany: vi.fn(async () => []),
  },
  $queryRaw: vi.fn(async (..._args: unknown[]): Promise<unknown[]> => [{ ok: 1 }]),
  $transaction: vi.fn(async (ops: unknown) => {
    if (Array.isArray(ops)) return Promise.all(ops);
    if (typeof ops === "function") return ops(dbMocks);
    return [];
  }),
}));

const getCompanyAiMetricsMock = vi.hoisted(() => vi.fn());
const resilienceState = vi.hoisted(() => ({
  provider: "groq" as const,
  configured: true,
  maxRetries: 2,
  retryBaseDelayMs: 150,
  retryMaxDelayMs: 1000,
  circuitFailureThreshold: 5,
  circuitCooldownMs: 30_000,
  maxConcurrentRequests: 4,
  inFlight: 0,
  queued: 0,
  circuits: [] as Array<{
    model: string;
    state: "closed" | "open" | "half-open";
    consecutiveFailures: number;
    retryAfterSeconds: number;
  }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: dbMocks }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/services/notifications", () => ({
  notifyCompany: vi.fn(async () => undefined),
  upsertReminder: vi.fn(async () => true),
}));
vi.mock("@/lib/ai/core/observability", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/core/observability")>(
    "@/lib/ai/core/observability",
  );
  return {
    ...actual,
    getCompanyAiMetrics: (...args: unknown[]) => getCompanyAiMetricsMock(...args),
  };
});
vi.mock("@/lib/ai/core/provider", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/core/provider")>(
    "@/lib/ai/core/provider",
  );
  return {
    ...actual,
    getAiResilienceSnapshot: () => resilienceState,
  };
});

import { notifyCompany } from "@/lib/services/notifications";
import { OperationRegistry } from "@/lib/ai/autonomous/operations";
import { ManageOneAutonomousOperationsEngine } from "@/lib/ai/autonomous/engine";
import {
  resolveEstimatedCostRates,
  sanitizeObservabilityMetadata,
} from "@/lib/ai/core/observability";
import { emitAiHealthAlerts, getAiHealthReport } from "@/lib/ai/core/health";

const notifyCompanyMock = vi.mocked(notifyCompany);

const ownerCtx: AiTenantContext = {
  companyId: "company_alpha",
  userId: "user_owner",
  role: "PROPRIETARIO",
  moduleAccess: ["IA", "AGENDA", "ESTOQUE"],
  enabledModules: [
    { key: "IA", enabled: true },
    { key: "AGENDA", enabled: true },
    { key: "ESTOQUE", enabled: true },
  ],
};

const baseOp = {
  name: "Operação",
  description: "Descrição",
  moduleKey: null,
  category: "READ" as const,
  authorizedAgents: ["gestao"] as const,
  requiredRoles: ["PROPRIETARIO", "ADMINISTRADOR"] as const,
  riskLevel: "LOW" as const,
  defaultRequiresApproval: false,
  supportsAutoExecution: true,
  reversible: true,
  idempotent: true,
  available: true,
  parametersSchema: z.strictObject({}),
  previewImpact: () => ({ changesSummary: ["ok"], estimatedImpact: "ok", risks: [] }),
  execute: async () => ({ ok: true, summary: "ok" }),
};

function makeMetrics(overrides: Partial<AiMetricsSummary> = {}): AiMetricsSummary {
  return {
    periodDays: 30,
    totalRequests: 20,
    successCount: 18,
    errorCount: 2,
    blockedCount: 0,
    rateLimitedCount: 0,
    timeoutCount: 1,
    errorRate: 0.1,
    averageDurationMs: 300,
    p95DurationMs: 900,
    lastRequestAt: "2026-12-17T10:00:00.000Z",
    totalInputTokens: 1000,
    totalOutputTokens: 500,
    totalTokens: 1500,
    usageByUser: [],
    usageByModel: [],
    errorsByAgent: [],
    errorsByEndpoint: [],
    recentErrors: [],
    providerFailures: { total: 0, rateLimited: 0, timeout: 0, unavailable: 0, other: 0 },
    estimatedCost: {
      configured: false,
      currency: "USD",
      inputTokens: 1000,
      outputTokens: 500,
      inputUsdPerMillion: 0,
      outputUsdPerMillion: 0,
      estimatedUsd: null,
    },
    quotas: { period: "2026-12", limit: 100, used: 10, remaining: 90, usagePercent: 10 },
    autonomousOperations: {
      totalTasks: 5,
      running: 1,
      waitingApproval: 1,
      completed: 3,
      failed: 0,
      partiallyCompleted: 0,
      scheduledActive: 2,
      schedulesDue: 0,
      failedSchedules: 0,
      staleLocks: 0,
      pendingApprovals: 1,
      overdueApprovals: 0,
      decidedApprovals: 2,
      rejectedApprovals: 0,
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resilienceState.configured = true;
  resilienceState.circuits = [];
  resilienceState.inFlight = 0;
  resilienceState.queued = 0;

  dbMocks.autonomousPolicy.findUnique.mockResolvedValue(null);
  dbMocks.autonomousTaskStep.updateMany.mockResolvedValue({ count: 1 });
  dbMocks.autonomousTaskStep.update.mockResolvedValue({});
  dbMocks.autonomousTask.updateMany.mockResolvedValue({ count: 1 });
  dbMocks.autonomousTask.update.mockResolvedValue({});
  dbMocks.autonomousApproval.updateMany.mockResolvedValue({ count: 1 });
  dbMocks.autonomousTaskStep.findMany.mockResolvedValue([]);
  dbMocks.autonomousTask.findMany.mockResolvedValue([]);
  dbMocks.autonomousTask.findFirst.mockResolvedValue(null);
  dbMocks.autonomousAuditLog.create.mockResolvedValue({});
  dbMocks.aiUsageLog.create.mockResolvedValue({ id: "log_1" });
  dbMocks.$queryRaw.mockResolvedValue([{ ok: 1 }]);
  dbMocks.membership.findMany.mockResolvedValue([]);
  dbMocks.notification.findFirst.mockResolvedValue(null);
  dbMocks.notification.create.mockResolvedValue({});
  dbMocks.aiAgentConfig.findMany.mockResolvedValue([]);
});

describe("Etapa 4 — Recuperação de operações presas e expiração de aprovações", () => {
  it("reenfileira etapa idempotente com tentativas restantes, falha etapa não idempotente e retoma a tarefa", async () => {
    const registry = new OperationRegistry();
    registry.register({ ...baseOp, id: "idempotent_op", idempotent: true });
    registry.register({ ...baseOp, id: "non_idempotent_op", idempotent: false });
    const engine = new ManageOneAutonomousOperationsEngine({ operationRegistry: registry });

    dbMocks.autonomousTaskStep.findMany.mockResolvedValueOnce([
      {
        id: "step_a",
        companyId: "company_alpha",
        taskId: "task_rec",
        operationId: "idempotent_op",
        agentId: "gestao",
        attempts: 1,
        maxAttempts: 2,
        startedAt: new Date(Date.now() - 3_600_000),
        task: {
          id: "task_rec",
          userId: "user_owner",
          correlationId: "corr_rec",
          source: "UI",
          policyVersion: 1,
          status: "RUNNING",
        },
      },
      {
        id: "step_b",
        companyId: "company_alpha",
        taskId: "task_rec",
        operationId: "non_idempotent_op",
        agentId: "gestao",
        attempts: 0,
        maxAttempts: 2,
        startedAt: new Date(Date.now() - 3_600_000),
        task: {
          id: "task_rec",
          userId: "user_owner",
          correlationId: "corr_rec",
          source: "UI",
          policyVersion: 1,
          status: "RUNNING",
        },
      },
    ]);

    dbMocks.membership.findUnique.mockResolvedValueOnce({
      active: true,
      companyId: "company_alpha",
      userId: "user_owner",
      role: "PROPRIETARIO",
      moduleAccess: ["IA"],
      company: { modules: [{ key: "IA", enabled: true }] },
    });
    dbMocks.autonomousTask.findFirst.mockResolvedValueOnce({
      id: "task_rec",
      correlationId: "corr_rec",
      companyId: "company_alpha",
      userId: "user_owner",
      title: "Tarefa recuperada",
      status: "RUNNING",
      source: "UI",
      policyVersion: 1,
      startedAt: null,
      result: {},
      steps: [
        {
          id: "step_a",
          stepOrder: 1,
          operationId: "idempotent_op",
          agentId: "gestao",
          description: "Etapa concluída",
          parameters: {},
          parametersHash: "hash",
          dependsOnStepIds: [],
          status: "COMPLETED",
          maxAttempts: 2,
          result: null,
          errorMessage: null,
        },
      ],
    });

    const result = await engine.recoverStuckOperations(new Date());

    expect(result.requeuedSteps).toBe(1);
    expect(result.failedSteps).toBe(1);
    expect(result.resumedTasks).toBe(1);
    expect(dbMocks.autonomousTaskStep.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({ status: "PENDING", startedAt: null }),
      }),
    );
    expect(dbMocks.autonomousTaskStep.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({ status: "FAILED" }),
      }),
    );
    expect(dbMocks.autonomousAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "step_lock_recovered" }),
      }),
    );
    expect(dbMocks.autonomousAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "step_lock_expired" }),
      }),
    );
  });

  it("marca tarefa como FAILED quando o responsável está inativo na recuperação", async () => {
    const engine = new ManageOneAutonomousOperationsEngine({ operationRegistry: new OperationRegistry() });
    dbMocks.autonomousTask.findMany.mockResolvedValueOnce([
      { id: "task_stale", companyId: "company_beta", userId: "user_beta" },
    ]);
    dbMocks.membership.findUnique.mockResolvedValueOnce(null);

    const result = await engine.recoverStuckOperations(new Date());

    expect(result.skippedTasks).toBe(1);
    expect(result.resumedTasks).toBe(0);
    expect(dbMocks.autonomousTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "task_stale", companyId: "company_beta" }),
        data: expect.objectContaining({ status: "FAILED" }),
      }),
    );
  });

  it("expira aprovações vencidas de forma condicional e audita o evento", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    const now = new Date();
    dbMocks.autonomousApproval.findMany.mockResolvedValueOnce([
      {
        id: "app_overdue",
        companyId: "company_alpha",
        taskId: "task_1",
        stepId: "step_1",
        agentId: "gestao",
        operationId: "update_work_order_status",
        task: { correlationId: "corr_1" },
      },
    ]);

    const result = await engine.expireOverdueApprovals(now);

    expect(result.expired).toBe(1);
    expect(dbMocks.autonomousApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "app_overdue",
          companyId: "company_alpha",
          status: "PENDING",
          expiresAt: { lte: now },
        }),
        data: expect.objectContaining({ status: "EXPIRED" }),
      }),
    );
    expect(dbMocks.autonomousTaskStep.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "EXPIRED" }) }),
    );
    expect(dbMocks.autonomousTask.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "EXPIRED" }) }),
    );
    expect(dbMocks.autonomousAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: "approval_expired" }) }),
    );
  });

  it("não expira aprovação já decidida por concorrência", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousApproval.findMany.mockResolvedValueOnce([
      {
        id: "app_race",
        companyId: "company_alpha",
        taskId: "task_1",
        stepId: "step_1",
        agentId: "gestao",
        operationId: "op",
        task: { correlationId: "corr_1" },
      },
    ]);
    dbMocks.autonomousApproval.updateMany.mockResolvedValueOnce({ count: 0 });

    const result = await engine.expireOverdueApprovals(new Date());

    expect(result.expired).toBe(0);
    expect(dbMocks.autonomousTaskStep.updateMany).not.toHaveBeenCalled();
    expect(dbMocks.autonomousTask.updateMany).not.toHaveBeenCalled();
  });

  it("update final condicional não sobrescreve tarefa cancelada concorrentemente", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousTask.findFirst
      .mockResolvedValueOnce({
        id: "task_cancel",
        correlationId: "corr_cancel",
        companyId: "company_alpha",
        userId: "user_owner",
        title: "Cancelada durante execução",
        status: "RUNNING",
        source: "UI",
        policyVersion: 1,
        startedAt: null,
        result: {},
        steps: [
          {
            id: "step_done",
            stepOrder: 1,
            operationId: "op",
            agentId: "gestao",
            description: "Etapa já concluída",
            parameters: {},
            parametersHash: "hash",
            dependsOnStepIds: [],
            status: "COMPLETED",
            maxAttempts: 1,
            result: null,
            errorMessage: null,
          },
        ],
      })
      .mockResolvedValueOnce({ status: "CANCELLED" });
    dbMocks.autonomousTask.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    const status = await engine.executeTaskSteps(ownerCtx, "task_cancel");

    expect(status).toBe("CANCELLED");
    expect(dbMocks.autonomousTask.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "task_cancel",
          companyId: "company_alpha",
          status: { notIn: ["COMPLETED", "CANCELLED", "REJECTED"] },
        }),
      }),
    );
    expect(notifyCompanyMock).not.toHaveBeenCalled();
  });
});

describe("Etapa 4 — Paginação com limites explícitos", () => {
  it("listTasks retorna hasMore/nextOffset e respeita skip/take", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousTask.findMany
      .mockResolvedValueOnce([{ id: "t1" }, { id: "t2" }, { id: "t3" }])
      .mockResolvedValueOnce([{ id: "t3" }]);

    const page1 = await engine.listTasks("company_alpha", { limit: 2, offset: 0 });
    expect(page1.items.map((i) => i.id)).toEqual(["t1", "t2"]);
    expect(page1.pagination).toEqual({ limit: 2, offset: 0, hasMore: true, nextOffset: 2 });
    expect(dbMocks.autonomousTask.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ skip: 0, take: 3 }),
    );

    const page2 = await engine.listTasks("company_alpha", { limit: 2, offset: 2 });
    expect(page2.items.map((i) => i.id)).toEqual(["t3"]);
    expect(page2.pagination).toEqual({ limit: 2, offset: 2, hasMore: false, nextOffset: null });
    expect(dbMocks.autonomousTask.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ skip: 2, take: 3 }),
    );
  });

  it("limita o teto de page size e pagina aprovações, agendamentos e auditoria por empresa", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousApproval.findMany.mockResolvedValueOnce([{ id: "a1" }, { id: "a2" }]);
    dbMocks.autonomousSchedule.findMany.mockResolvedValueOnce([{ id: "s1" }, { id: "s2" }]);
    dbMocks.autonomousAuditLog.findMany.mockResolvedValueOnce([{ id: "l1" }, { id: "l2" }]);

    const approvals = await engine.listApprovals("company_alpha", "PENDING", {
      limit: 500,
      offset: 0,
    });
    expect(approvals.pagination.limit).toBe(100);
    expect(approvals.pagination.hasMore).toBe(false);
    expect(dbMocks.autonomousApproval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: "company_alpha", status: "PENDING" },
        skip: 0,
        take: 101,
      }),
    );

    const schedules = await engine.listSchedules("company_alpha", { limit: 1, offset: 0 });
    expect(schedules.pagination).toEqual({ limit: 1, offset: 0, hasMore: true, nextOffset: 1 });

    const logs = await engine.listAuditLogs("company_alpha", { limit: 1, offset: 0 });
    expect(logs.pagination).toEqual({ limit: 1, offset: 0, hasMore: true, nextOffset: 1 });
    expect(dbMocks.autonomousAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: "company_alpha" },
        skip: 0,
        take: 2,
      }),
    );
  });
});

describe("Etapa 9 — Agendamentos exigem gestor também na execução pelo cron", () => {
  it("desativa agendamento antigo de FUNCIONARIO sem executá-lo", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousSchedule.findMany.mockResolvedValueOnce([
      {
        id: "sched_emp",
        companyId: "company_alpha",
        userId: "user_emp",
        name: "Automação antiga",
        requestPrompt: "Gerar resumo semanal",
        agentId: "gestao",
        frequency: "WEEKLY",
        timezone: "America/Sao_Paulo",
        startsAt: null,
        endsAt: null,
        maxRuns: null,
        runCount: 0,
        nextRunAt: new Date("2026-12-17T12:00:00Z"),
      },
    ]);
    dbMocks.autonomousSchedule.updateMany.mockResolvedValueOnce({ count: 1 });
    dbMocks.membership.findUnique.mockResolvedValueOnce({
      active: true,
      companyId: "company_alpha",
      userId: "user_emp",
      role: "FUNCIONARIO",
      moduleAccess: ["IA"],
      company: { modules: [{ key: "IA", enabled: true }] },
    });

    const result = await engine.runDueSchedules(new Date("2026-12-17T12:05:00Z"));

    expect(result).toMatchObject({ processed: 1, succeeded: 0, failed: 1 });
    expect(dbMocks.autonomousSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "sched_emp" },
        data: expect.objectContaining({
          enabled: false,
          lastStatus: "CANCELLED",
          lockedAt: null,
        }),
      }),
    );
    expect(dbMocks.autonomousTask.create).not.toHaveBeenCalled();
  });
});

describe("Etapa 4 — Observabilidade sanitizada e custos configuráveis", () => {
  it("sanitiza metadados com redação de chaves sensíveis, limites de profundidade/array/string", () => {
    const sanitized = sanitizeObservabilityMetadata({
      apiKey: "gsk_secret",
      nested: { password: "123", ok: "valor" },
      deeply: { a: { b: { c: "muito profundo" } } },
      bigArray: Array.from({ length: 30 }, (_, i) => i),
      longText: "texto longo ".repeat(100),
      note: "Bearer gsk_abcdefghijklmnop12345678",
    }) as Record<string, unknown>;

    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).ok).toBe("valor");
    expect((sanitized.bigArray as unknown[]).length).toBe(20);
    expect((sanitized.longText as string).length).toBe(500);
    const deep = sanitized.deeply as Record<string, unknown>;
    const level2 = deep.a as Record<string, unknown>;
    expect(level2.b).toBe("[TRUNCATED]");
    expect(String(sanitized.note)).not.toContain("gsk_abcdefghijklmnop12345678");
  });

  it("calcula tarifas de custo apenas quando configuradas (nunca inventa preço)", () => {
    expect(resolveEstimatedCostRates({} as NodeJS.ProcessEnv).configured).toBe(false);

    const rates = resolveEstimatedCostRates({
      AI_COST_INPUT_USD_PER_1M: "0.59",
      AI_COST_OUTPUT_USD_PER_1M: "0.79",
    } as unknown as NodeJS.ProcessEnv);
    expect(rates).toEqual({
      configured: true,
      inputUsdPerMillion: 0.59,
      outputUsdPerMillion: 0.79,
    });
  });

  it("recordAiUsageLog persiste endpoint e metadados sanitizados", async () => {
    const { recordAiUsageLog } = await import("@/lib/ai/core/observability");
    await recordAiUsageLog({
      companyId: "company_alpha",
      userId: "user_owner",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      agentDomain: "geral",
      status: "ERROR",
      durationMs: 120,
      errorCode: "PROVIDER_ERROR",
      errorMessage: "Falha com Authorization: Bearer gsk_1234567890abcdefghij",
      endpoint: "chat",
      metadata: { requestId: "req_1", apiKey: "gsk_secret_value_12345", nested: { token: "tok_1" } },
    });

    expect(dbMocks.aiUsageLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: "company_alpha",
          errorCode: "PROVIDER_ERROR",
          metadata: expect.objectContaining({
            endpoint: "chat",
            apiKey: "[REDACTED]",
            nested: { token: "[REDACTED]" },
          }),
        }),
      }),
    );
    const call = dbMocks.aiUsageLog.create.mock.calls[0]?.[0] as {
      data: { errorMessage: string | null };
    };
    expect(call.data.errorMessage ?? "").not.toContain("gsk_1234567890abcdefghij");
  });
});

describe("Etapa 4 — Saúde da IA e alertas internos deduplicados", () => {
  it("consolida status DEGRADADO com alertas quando há falhas do provedor, locks e aprovações vencidas", async () => {
    getCompanyAiMetricsMock.mockResolvedValueOnce(
      makeMetrics({
        providerFailures: { total: 6, rateLimited: 3, timeout: 1, unavailable: 2, other: 0 },
        quotas: { period: "2026-12", limit: 100, used: 95, remaining: 5, usagePercent: 95 },
        autonomousOperations: {
          totalTasks: 5,
          running: 1,
          waitingApproval: 1,
          completed: 2,
          failed: 2,
          partiallyCompleted: 0,
          scheduledActive: 2,
          schedulesDue: 1,
          failedSchedules: 1,
          staleLocks: 1,
          pendingApprovals: 2,
          overdueApprovals: 1,
          decidedApprovals: 1,
          rejectedApprovals: 0,
        },
      }),
    );

    const report = await getAiHealthReport({ ctx: ownerCtx, periodDays: 30 });

    expect(report.companyId).toBe("company_alpha");
    expect(report.status).toBe("DEGRADADO");
    expect(report.components.provider.status).toBe("DEGRADADO");
    expect(report.components.scheduler.status).toBe("DEGRADADO");
    expect(report.metrics.p95DurationMs).toBe(900);
    const alertKinds = report.alerts.map((a) => a.kind);
    expect(alertKinds).toContain("provider_failures");
    expect(alertKinds).toContain("quota_near_limit");
    expect(alertKinds).toContain("stale_locks");
    expect(alertKinds).toContain("overdue_approvals");
    expect(alertKinds).toContain("scheduler_failures");
    expect(alertKinds).toContain("autonomous_failures");
    expect(JSON.stringify(report)).not.toContain("apiKey");
  });

  it("retorna INDISPONIVEL quando o provedor não está configurado ou o circuit breaker está aberto", async () => {
    getCompanyAiMetricsMock.mockResolvedValue(makeMetrics());
    resilienceState.configured = false;

    const notConfigured = await getAiHealthReport({ ctx: ownerCtx });
    expect(notConfigured.status).toBe("INDISPONIVEL");
    expect(notConfigured.components.provider.status).toBe("INDISPONIVEL");
    expect(notConfigured.alerts.map((a) => a.kind)).toContain("provider_not_configured");

    resilienceState.configured = true;
    resilienceState.circuits = [
      {
        model: "llama-3.3-70b-versatile",
        state: "open",
        consecutiveFailures: 5,
        retryAfterSeconds: 25,
      },
    ];
    const openCircuit = await getAiHealthReport({ ctx: ownerCtx });
    expect(openCircuit.status).toBe("INDISPONIVEL");
    expect(openCircuit.components.provider.circuitState).toBe("open");
    expect(openCircuit.components.provider.retryAfterSeconds).toBe(25);
    expect(openCircuit.alerts.map((a) => a.kind)).toContain("provider_circuit_open");
  });

  it("emite alertas internos com reivindicação atômica e deduplica execuções concorrentes", async () => {
    const report = {
      generatedAt: new Date().toISOString(),
      companyId: "company_alpha",
      periodDays: 30,
      status: "DEGRADADO",
      components: {},
      metrics: {},
      resilience: resilienceState,
      alerts: [
        {
          kind: "provider_failures",
          severity: "ALTA",
          title: "Falhas recorrentes",
          message: "Muitas falhas do provedor.",
        },
      ],
    } as unknown as AiHealthReport;

    // Duas execuções simultâneas: a primeira reivindica a linha atômica; a segunda
    // recebe zero linhas (ON CONFLICT ... WHERE) e conta como deduplicada.
    dbMocks.membership.findMany.mockResolvedValue([{ userId: "admin_1" }, { userId: "admin_2" }]);
    dbMocks.$queryRaw
      .mockResolvedValueOnce([{ id: "claim_1" }])
      .mockResolvedValueOnce([]);
    dbMocks.notification.create.mockClear();

    const [first, second] = await Promise.all([
      emitAiHealthAlerts(report),
      emitAiHealthAlerts(report),
    ]);
    expect(first.emitted + second.emitted).toBe(1);
    expect(first.deduplicated + second.deduplicated).toBe(1);

    expect(dbMocks.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: "company_alpha",
          active: true,
          role: { in: ["PROPRIETARIO", "ADMINISTRADOR"] },
        }),
      }),
    );
    expect(dbMocks.$transaction).toHaveBeenCalledTimes(2);
    expect(dbMocks.notification.create).toHaveBeenCalledTimes(2);
    for (const [payload] of dbMocks.notification.create.mock.calls) {
      expect(payload.data.type).toBe("SISTEMA");
      expect(payload.data.userId).toMatch(/^admin_/);
      expect(payload.data.companyId).toBe("company_alpha");
    }
    // A reivindicação recebe companyId e kind como parâmetros da query parametrizada.
    const claimValues = dbMocks.$queryRaw.mock.calls[0].slice(1) as unknown[];
    expect(claimValues).toContain("company_alpha");
    expect(claimValues).toContain("provider_failures");
  });

  it("não compartilha alertas entre empresas e tolera falha de emissão sem lançar", async () => {
    const makeReport = (companyId: string) =>
      ({
        generatedAt: new Date().toISOString(),
        companyId,
        periodDays: 30,
        status: "DEGRADADO",
        components: {},
        metrics: {},
        resilience: resilienceState,
        alerts: [
          {
            kind: "provider_failures",
            severity: "ALTA",
            title: "Falhas recorrentes",
            message: "Muitas falhas do provedor.",
          },
        ],
      }) as unknown as AiHealthReport;

    dbMocks.membership.findMany.mockResolvedValue([]);
    dbMocks.$queryRaw
      .mockResolvedValueOnce([{ id: "claim_a" }])
      .mockResolvedValueOnce([{ id: "claim_b" }]);
    dbMocks.notification.create.mockClear();

    const a = await emitAiHealthAlerts(makeReport("company_alpha"));
    const b = await emitAiHealthAlerts(makeReport("company_beta"));
    expect(a).toEqual({ emitted: 1, deduplicated: 0 });
    expect(b).toEqual({ emitted: 1, deduplicated: 0 });
    expect(dbMocks.notification.create).toHaveBeenCalledTimes(2);
    const companies = dbMocks.notification.create.mock.calls.map((c) => c[0].data.companyId);
    expect(companies).toEqual(["company_alpha", "company_beta"]);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    dbMocks.membership.findMany.mockRejectedValueOnce(new Error("db down"));
    await expect(emitAiHealthAlerts(makeReport("company_alpha"))).resolves.toEqual({
      emitted: 0,
      deduplicated: 0,
    });
    errorSpy.mockRestore();
  });
});
