import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AiTenantContext } from "@/lib/ai/registry";
import {
  DEFAULT_AUTONOMOUS_POLICY,
  type AutonomousOperationPublicMeta,
  type AutonomousPolicyConfig,
} from "@/lib/ai/autonomous/types";
import {
  computeParametersHash,
  evaluateEffectiveRisk,
  evaluateOperationPolicy,
  isForbiddenAutonomousOperation,
  isWithinScheduleWindow,
} from "@/lib/ai/autonomous/policy";
import {
  buildScheduleIdempotencyKey,
  computeNextRunAt,
  getZonedParts,
  isValidIanaTimeZone,
} from "@/lib/ai/autonomous/scheduler";
import { sanitizeAuditValue } from "@/lib/ai/autonomous/audit";

// Mock server-only, db, audit e notifications para testar approvals, planner e engine isoladamente.
vi.mock("server-only", () => ({}));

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
  aiAgentConfig: {
    findMany: vi.fn(async () => []),
  },
  $transaction: vi.fn(async (ops: unknown) => {
    if (Array.isArray(ops)) return Promise.all(ops);
    if (typeof ops === "function") return ops(dbMocks);
    return [];
  }),
}));

vi.mock("@/lib/db", () => ({ db: dbMocks }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/services/notifications", () => ({
  notifyCompany: vi.fn(async () => undefined),
  upsertReminder: vi.fn(async () => true),
}));

import { defaultSpecializedAgentRegistry } from "@/lib/ai/agents";
import { buildAutonomousTaskPlan } from "@/lib/ai/autonomous/planner";
import {
  OperationRegistry,
  createDefaultOperationRegistry,
} from "@/lib/ai/autonomous/operations";
import {
  rejectApprovalRequest,
  validateAndApproveRequest,
} from "@/lib/ai/autonomous/approvals";
import { ManageOneAutonomousOperationsEngine } from "@/lib/ai/autonomous/engine";

const ALL_MODULES = [
  { key: "AGENDA", enabled: true },
  { key: "ORCAMENTOS", enabled: true },
  { key: "CLIENTES", enabled: true },
  { key: "ESTOQUE", enabled: true },
  { key: "ORDENS", enabled: true },
  { key: "RELATORIOS", enabled: true },
  { key: "IA", enabled: true },
];

const ownerCtx: AiTenantContext = {
  companyId: "company_alpha",
  userId: "user_owner",
  role: "PROPRIETARIO",
  moduleAccess: ["AGENDA", "ORCAMENTOS", "CLIENTES", "ESTOQUE", "ORDENS", "RELATORIOS", "IA"],
  enabledModules: ALL_MODULES,
};

const employeeCtx: AiTenantContext = {
  companyId: "company_alpha",
  userId: "user_emp",
  role: "FUNCIONARIO",
  moduleAccess: ["AGENDA", "CLIENTES", "IA"],
  enabledModules: ALL_MODULES,
};

const betaOwnerCtx: AiTenantContext = {
  companyId: "company_beta",
  userId: "user_beta",
  role: "PROPRIETARIO",
  moduleAccess: ["AGENDA", "ORCAMENTOS", "CLIENTES", "ESTOQUE", "ORDENS", "RELATORIOS", "IA"],
  enabledModules: ALL_MODULES,
};

function makePolicy(overrides: Partial<AutonomousPolicyConfig> = {}): AutonomousPolicyConfig {
  return {
    companyId: "company_alpha",
    ...DEFAULT_AUTONOMOUS_POLICY,
    ...overrides,
  };
}

const sampleLowOp: AutonomousOperationPublicMeta = {
  id: "create_internal_reminder",
  name: "Criar Lembrete Interno",
  description: "Cria lembrete interno.",
  moduleKey: null,
  category: "INTERNAL_LOW_RISK",
  authorizedAgents: ["gestao"],
  requiredRoles: ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"],
  riskLevel: "LOW",
  defaultRequiresApproval: false,
  supportsAutoExecution: true,
  reversible: true,
  idempotent: true,
  available: true,
};

const sampleMediumOp: AutonomousOperationPublicMeta = {
  id: "update_work_order_status",
  name: "Atualizar OS",
  description: "Atualiza status de OS.",
  moduleKey: "ORDENS",
  category: "BUSINESS_REQUIRES_APPROVAL",
  authorizedAgents: ["operacoes"],
  requiredRoles: ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"],
  riskLevel: "MEDIUM",
  defaultRequiresApproval: true,
  supportsAutoExecution: true,
  reversible: true,
  idempotent: true,
  available: true,
};

const sampleHighOp: AutonomousOperationPublicMeta = {
  id: "register_stock_adjustment",
  name: "Ajustar Estoque",
  description: "Movimenta estoque.",
  moduleKey: "ESTOQUE",
  category: "BUSINESS_REQUIRES_APPROVAL",
  authorizedAgents: ["estoque"],
  requiredRoles: ["PROPRIETARIO", "ADMINISTRADOR"],
  riskLevel: "HIGH",
  defaultRequiresApproval: true,
  supportsAutoExecution: false,
  reversible: false,
  idempotent: false,
  available: true,
};

const sampleReadOp: AutonomousOperationPublicMeta = {
  id: "analyze_company_overview",
  name: "Consultar Visão Geral",
  description: "Consulta KPIs.",
  moduleKey: null,
  category: "READ",
  authorizedAgents: ["gestao"],
  requiredRoles: ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"],
  riskLevel: "LOW",
  defaultRequiresApproval: false,
  supportsAutoExecution: true,
  reversible: true,
  idempotent: true,
  available: true,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Etapa 3 — Políticas, Risco, Permissões e Hash de Parâmetros", () => {
  it("gera hash SHA-256 determinístico independentemente da ordem das chaves e detecta alterações", () => {
    const h1 = computeParametersHash("update_quote_status", { quoteId: "q1", newStatus: "ENVIADO" });
    const h2 = computeParametersHash("update_quote_status", { newStatus: "ENVIADO", quoteId: "q1" });
    const h3 = computeParametersHash("update_quote_status", { quoteId: "q1", newStatus: "RASCUNHO" });

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("bloqueia estruturalmente operações proibidas da Categoria D", () => {
    expect(isForbiddenAutonomousOperation("delete_customers")).toBe(true);
    expect(isForbiddenAutonomousOperation("transfer_pix_now")).toBe(true);
    expect(isForbiddenAutonomousOperation("grant_admin_role")).toBe(true);
    expect(isForbiddenAutonomousOperation("drop_database")).toBe(true);
    expect(isForbiddenAutonomousOperation("create_internal_reminder")).toBe(false);
  });

  it("respeita estritamente os Níveis de Autonomia 0, 1, 2 e 3", () => {
    // Nível 0: permite READ, bloqueia escrita
    const d0Read = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 0 }),
      operation: sampleReadOp,
      agentId: "gestao",
    });
    expect(d0Read.allowed).toBe(true);
    if (d0Read.allowed) expect(d0Read.mode).toBe("AUTO_EXECUTE");

    const d0Write = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 0 }),
      operation: sampleLowOp,
      agentId: "gestao",
    });
    expect(d0Write.allowed).toBe(false);
    if (!d0Write.allowed) expect(d0Write.code).toBe("AUTONOMY_LEVEL_BLOCKED");

    // Nível 1: toda alteração exige aprovação
    const d1Low = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 1 }),
      operation: sampleLowOp,
      agentId: "gestao",
    });
    expect(d1Low.allowed).toBe(true);
    if (d1Low.allowed) expect(d1Low.mode).toBe("REQUIRES_APPROVAL");

    // Nível 2: baixo risco interno roda automático; médio risco exige aprovação
    const d2Low = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 2 }),
      operation: sampleLowOp,
      agentId: "gestao",
    });
    expect(d2Low.allowed && d2Low.mode === "AUTO_EXECUTE").toBe(true);

    const d2Med = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 2 }),
      operation: sampleMediumOp,
      agentId: "operacoes",
    });
    expect(d2Med.allowed && d2Med.mode === "REQUIRES_APPROVAL").toBe(true);

    // Nível 3: médio risco com supportsAutoExecution roda automático; alto risco SEMPRE exige aprovação
    const d3Med = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 3 }),
      operation: sampleMediumOp,
      agentId: "operacoes",
    });
    expect(d3Med.allowed && d3Med.mode === "AUTO_EXECUTE").toBe(true);

    const d3High = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 3 }),
      operation: sampleHighOp,
      agentId: "estoque",
    });
    expect(d3High.allowed && d3High.mode === "REQUIRES_APPROVAL").toBe(true);
  });

  it("bloqueia em parada de emergência, política desativada, perfil sem permissão e módulo bloqueado", () => {
    const emergency = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ emergencyStop: true, autonomyLevel: 3 }),
      operation: sampleLowOp,
      agentId: "gestao",
    });
    expect(emergency.allowed).toBe(false);
    if (!emergency.allowed) expect(emergency.code).toBe("EMERGENCY_STOP");

    // Funcionário não pode executar operação restrita a gestores (mesmo no Nível 3)
    const roleDenied = evaluateOperationPolicy({
      ctx: employeeCtx,
      policy: makePolicy({ autonomyLevel: 3 }),
      operation: sampleHighOp,
      agentId: "estoque",
    });
    expect(roleDenied.allowed).toBe(false);
    if (!roleDenied.allowed) expect(roleDenied.code).toBe("ROLE_DENIED");

    // Funcionário sem acesso ao módulo ORDENS
    const modDenied = evaluateOperationPolicy({
      ctx: employeeCtx,
      policy: makePolicy({ autonomyLevel: 3 }),
      operation: sampleMediumOp,
      agentId: "operacoes",
    });
    expect(modDenied.allowed).toBe(false);
    if (!modDenied.allowed) expect(modDenied.code).toBe("MODULE_DENIED");
  });

  it("aplica limites financeiros, de quantidade e janela de horário", () => {
    const overFinancial = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 3, maxFinancialCents: 100_00 }),
      operation: sampleMediumOp,
      agentId: "operacoes",
      impact: { financialCents: 250_00 },
    });
    expect(overFinancial.allowed).toBe(false);
    if (!overFinancial.allowed) expect(overFinancial.code).toBe("FINANCIAL_LIMIT_EXCEEDED");

    const overQty = evaluateOperationPolicy({
      ctx: ownerCtx,
      policy: makePolicy({ autonomyLevel: 3, maxQuantityPerOperation: 10 }),
      operation: sampleMediumOp,
      agentId: "operacoes",
      impact: { quantity: 25 },
    });
    expect(overQty.allowed).toBe(false);
    if (!overQty.allowed) expect(overQty.code).toBe("QUANTITY_LIMIT_EXCEEDED");

    // 03:00 UTC em São Paulo = 00:00 (fora da janela 08h-18h)
    const midnightSp = new Date("2026-12-16T03:00:00Z");
    expect(
      isWithinScheduleWindow(
        makePolicy({ allowedHoursStart: 8, allowedHoursEnd: 18 }),
        midnightSp,
        "America/Sao_Paulo",
      ),
    ).toBe(false);

    expect(evaluateEffectiveRisk(sampleMediumOp, { financialCents: 600_00 })).toBe("HIGH");
  });
});

describe("Etapa 3 — OperationRegistry e Transparência", () => {
  it("rejeita o registro de operações proibidas e expõe WhatsApp explicitamente como indisponível", () => {
    const customRegistry = new OperationRegistry();
    expect(() =>
      customRegistry.register({
        ...sampleLowOp,
        id: "delete_all_records",
        parametersSchema: z.strictObject({}),
        previewImpact: () => ({ changesSummary: [], estimatedImpact: "", risks: [] }),
        execute: async () => ({ ok: true, summary: "" }),
      }),
    ).toThrow(/Operação proibida/);

    const defaults = createDefaultOperationRegistry();
    const list = defaults.listPublicMeta();
    const availableOps = list.filter((o) => o.available);
    const whatsapp = defaults.get("send_whatsapp_campaign");

    expect(availableOps.length).toBe(17);
    expect(whatsapp).not.toBeNull();
    expect(whatsapp?.available).toBe(false);
    expect(whatsapp?.unavailableReason).toContain("WhatsApp");
  });

  it("rejeita injeção de companyId via z.strictObject nos parâmetros das operações", () => {
    const defaults = createDefaultOperationRegistry();
    const op = defaults.get("create_internal_reminder");
    expect(op).not.toBeNull();
    const parsed = op!.parametersSchema.safeParse({
      title: "Revisar pedidos",
      companyId: "company_beta",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("Etapa 3 — TaskPlanner e TaskScheduler", () => {
  it("elabora plano multi-etapas para reativação de clientes inativos e sinaliza transparência sobre WhatsApp", async () => {
    const availableAgents = defaultSpecializedAgentRegistry.listAvailableAgents(ownerCtx);
    const plan = await buildAutonomousTaskPlan({
      request: "Identifique clientes inativos e envie mensagem no WhatsApp para reativar vendas",
      availableAgents,
    });

    expect(plan.primaryAgentId).toBe("clientes");
    expect(plan.steps.map((s) => s.operationId)).toEqual([
      "query_inactive_customers",
      "prepare_reactivation_draft",
      "create_internal_reminder",
    ]);
    expect(plan.steps[1].dependsOnOrders).toEqual([1]);
    expect(plan.steps[2].dependsOnOrders).toEqual([2]);
    expect(plan.unsupportedActions.length).toBeGreaterThan(0);
    expect(plan.unsupportedActions[0]).toContain("WhatsApp");
  });

  it("calcula recorrências persistentes (ONCE, DAILY, WEEKLY, MONTHLY, maxRuns, endsAt) e chave de idempotência", () => {
    const base = new Date("2026-12-16T12:00:00Z");

    expect(computeNextRunAt({ frequency: "ONCE", from: base, isInitial: false })).toBeNull();

    const daily = computeNextRunAt({ frequency: "DAILY", from: base, isInitial: false });
    expect(daily?.toISOString()).toBe("2026-12-17T12:00:00.000Z");

    const weekly = computeNextRunAt({ frequency: "WEEKLY", from: base, isInitial: false });
    expect(weekly?.toISOString()).toBe("2026-12-23T12:00:00.000Z");

    const monthly = computeNextRunAt({ frequency: "MONTHLY", from: base, isInitial: false });
    expect(monthly?.toISOString()).toBe("2027-01-16T12:00:00.000Z");

    expect(
      computeNextRunAt({ frequency: "DAILY", from: base, runCount: 5, maxRuns: 5, isInitial: false }),
    ).toBeNull();

    expect(
      computeNextRunAt({
        frequency: "DAILY",
        from: base,
        endsAt: new Date("2026-12-16T18:00:00Z"),
        isInitial: false,
      }),
    ).toBeNull();

    const k1 = buildScheduleIdempotencyKey("sched_1", new Date("2026-12-16T12:01:00Z"));
    const k2 = buildScheduleIdempotencyKey("sched_1", new Date("2026-12-16T12:04:00Z"));
    expect(k1).toBe(k2);
  });
});

describe("Etapa 3 — ApprovalManager (Validade, Expiração, Tampering, Permissão, Multi-tenant)", () => {
  const validParams = { workOrderId: "wo_1", newStatus: "EM_ANDAMENTO" };
  const validHash = computeParametersHash("update_work_order_status", validParams);

  function mockPendingApproval(overrides: Record<string, unknown> = {}) {
    return {
      id: "app_1",
      companyId: "company_alpha",
      taskId: "task_1",
      stepId: "step_1",
      requestedByUserId: "user_emp",
      operationId: "update_work_order_status",
      operationName: "Atualizar OS",
      agentId: "operacoes",
      parameters: validParams,
      parametersHash: validHash,
      requiredRoles: ["PROPRIETARIO", "ADMINISTRADOR"],
      status: "PENDING",
      expiresAt: new Date(Date.now() + 3_600_000),
      step: {
        id: "step_1",
        companyId: "company_alpha",
        taskId: "task_1",
        operationId: "update_work_order_status",
        parameters: validParams,
        parametersHash: validHash,
        status: "WAITING_APPROVAL",
      },
      task: { id: "task_1", companyId: "company_alpha", correlationId: "corr_1" },
      ...overrides,
    };
  }

  it("aprova solicitação válida com hash íntegro e perfil gestor", async () => {
    dbMocks.autonomousApproval.findFirst.mockResolvedValueOnce(mockPendingApproval());
    dbMocks.autonomousApproval.updateMany.mockResolvedValueOnce({ count: 1 });
    dbMocks.autonomousTaskStep.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await validateAndApproveRequest({
      ctx: ownerCtx,
      policy: makePolicy(),
      approvalId: "app_1",
    });

    expect(res.ok).toBe(true);
  });

  it("bloqueia aprovação expirada", async () => {
    dbMocks.autonomousApproval.findFirst.mockResolvedValueOnce(
      mockPendingApproval({ expiresAt: new Date(Date.now() - 10_000) }),
    );
    dbMocks.autonomousApproval.updateMany.mockResolvedValueOnce({ count: 1 });
    dbMocks.autonomousTaskStep.updateMany.mockResolvedValueOnce({ count: 1 });
    dbMocks.autonomousTask.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await validateAndApproveRequest({
      ctx: ownerCtx,
      policy: makePolicy(),
      approvalId: "app_1",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("EXPIRED");
  });

  it("invalida aprovação se os parâmetros foram alterados após solicitação (tampering)", async () => {
    dbMocks.autonomousApproval.findFirst.mockResolvedValueOnce(
      mockPendingApproval({
        step: {
          id: "step_1",
          companyId: "company_alpha",
          taskId: "task_1",
          operationId: "update_work_order_status",
          parameters: { workOrderId: "wo_1", newStatus: "CONCLUIDA" },
          parametersHash: validHash,
          status: "WAITING_APPROVAL",
        },
      }),
    );
    dbMocks.autonomousApproval.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await validateAndApproveRequest({
      ctx: ownerCtx,
      policy: makePolicy(),
      approvalId: "app_1",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("PARAMETERS_MISMATCH");
  });

  it("impede aprovação por usuário sem perfil autorizado e isola entre empresas", async () => {
    dbMocks.autonomousApproval.findFirst.mockResolvedValueOnce(mockPendingApproval());
    const denied = await validateAndApproveRequest({
      ctx: employeeCtx,
      policy: makePolicy(),
      approvalId: "app_1",
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("FORBIDDEN");

    // Outra empresa não encontra a aprovação (where sempre inclui companyId da sessão)
    dbMocks.autonomousApproval.findFirst.mockResolvedValueOnce(null);
    const crossTenant = await validateAndApproveRequest({
      ctx: betaOwnerCtx,
      policy: makePolicy({ companyId: "company_beta" }),
      approvalId: "app_1",
    });
    expect(crossTenant.ok).toBe(false);
    if (!crossTenant.ok) expect(crossTenant.code).toBe("NOT_FOUND");
  });

  it("permite rejeição registrada pelo aprovador autorizado", async () => {
    dbMocks.autonomousApproval.findFirst.mockResolvedValueOnce(mockPendingApproval());
    dbMocks.autonomousApproval.updateMany.mockResolvedValueOnce({ count: 1 });
    dbMocks.autonomousTaskStep.updateMany.mockResolvedValueOnce({ count: 1 });
    dbMocks.autonomousTask.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await rejectApprovalRequest({
      ctx: ownerCtx,
      policy: makePolicy(),
      approvalId: "app_1",
      reason: "Aguardar confirmação do cliente",
    });

    expect(res.ok).toBe(true);
  });

  it("garante atomicidade sob aprovação simultânea, rejeição simultânea e corrida aprovação vs rejeição", async () => {
    // Simula banco com estado em memória para testar condição de corrida real nas transições
    let approvalStatus = "PENDING";
    let stepStatus = "WAITING_APPROVAL";

    dbMocks.autonomousApproval.findFirst.mockImplementation(async () =>
      mockPendingApproval({ status: approvalStatus }),
    );
    dbMocks.autonomousApproval.updateMany.mockImplementation(async (args: { where: { status?: string }; data: { status: string } }) => {
      if (approvalStatus === args.where.status) {
        approvalStatus = args.data.status;
        return { count: 1 };
      }
      return { count: 0 };
    });
    dbMocks.autonomousTaskStep.updateMany.mockImplementation(async (args: { where: { status?: string }; data: { status: string } }) => {
      if (stepStatus === args.where.status) {
        stepStatus = args.data.status;
        return { count: 1 };
      }
      return { count: 0 };
    });
    dbMocks.autonomousTask.updateMany.mockResolvedValue({ count: 1 });

    // 1) Duas aprovações simultâneas
    const [a1, a2] = await Promise.all([
      validateAndApproveRequest({ ctx: ownerCtx, policy: makePolicy(), approvalId: "app_1" }),
      validateAndApproveRequest({ ctx: ownerCtx, policy: makePolicy(), approvalId: "app_1" }),
    ]);
    expect([a1.ok, a2.ok].filter(Boolean)).toHaveLength(1);
    const failedApprove = a1.ok ? a2 : a1;
    expect(!failedApprove.ok && failedApprove.code === "ALREADY_DECIDED").toBe(true);

    // 2) Aprovação e rejeição simultâneas
    approvalStatus = "PENDING";
    stepStatus = "WAITING_APPROVAL";
    const [raceApprove, raceReject] = await Promise.all([
      validateAndApproveRequest({ ctx: ownerCtx, policy: makePolicy(), approvalId: "app_1" }),
      rejectApprovalRequest({ ctx: ownerCtx, policy: makePolicy(), approvalId: "app_1", reason: "Conflito" }),
    ]);
    expect([raceApprove.ok, raceReject.ok].filter(Boolean)).toHaveLength(1);

    // 3) Duas rejeições simultâneas
    approvalStatus = "PENDING";
    stepStatus = "WAITING_APPROVAL";
    const [r1, r2] = await Promise.all([
      rejectApprovalRequest({ ctx: ownerCtx, policy: makePolicy(), approvalId: "app_1" }),
      rejectApprovalRequest({ ctx: ownerCtx, policy: makePolicy(), approvalId: "app_1" }),
    ]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  });
});

describe("Etapa 3 — Engine (Idempotência, Limites, Retry e Falha Parcial)", () => {
  it("retorna tarefa deduplicada quando idempotencyKey já existe", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousPolicy.findUnique.mockResolvedValueOnce(null);
    dbMocks.autonomousTask.findUnique.mockResolvedValueOnce({
      id: "task_existing",
      correlationId: "corr_existing",
      status: "COMPLETED",
    });

    const res = await engine.submitRequest({
      ctx: ownerCtx,
      request: "Crie um lembrete interno",
      idempotencyKey: "idem_key_123",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.deduplicated).toBe(true);
      expect(res.taskId).toBe("task_existing");
    }
  });

  it("bloqueia quando atinge limite de concorrência ou limite diário", async () => {
    const engine = new ManageOneAutonomousOperationsEngine();
    dbMocks.autonomousPolicy.findUnique.mockResolvedValueOnce(null);
    dbMocks.autonomousTask.count
      .mockResolvedValueOnce(3) // runningCount === maxConcurrentTasks (3)
      .mockResolvedValueOnce(5);

    const resConcurrency = await engine.submitRequest({
      ctx: ownerCtx,
      request: "Crie um lembrete interno",
    });
    expect(resConcurrency.ok).toBe(false);
    if (!resConcurrency.ok) expect(resConcurrency.code).toBe("CONCURRENCY_LIMIT_EXCEEDED");

    dbMocks.autonomousPolicy.findUnique.mockResolvedValueOnce(null);
    dbMocks.autonomousTask.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(30); // dailyCount === maxDailyExecutions (30)

    const resDaily = await engine.submitRequest({
      ctx: ownerCtx,
      request: "Crie um lembrete interno",
    });
    expect(resDaily.ok).toBe(false);
    if (!resDaily.ok) expect(resDaily.code).toBe("DAILY_LIMIT_EXCEEDED");
  });

  it("executa retry em operação idempotente e marca tarefa como PARTIALLY_COMPLETED quando 1 etapa falha", async () => {
    const customRegistry = new OperationRegistry();
    let flakyAttempts = 0;

    customRegistry.register({
      ...sampleLowOp,
      id: "flaky_idempotent_op",
      parametersSchema: z.strictObject({}),
      previewImpact: () => ({ changesSummary: ["ok"], estimatedImpact: "ok", risks: [] }),
      execute: async () => {
        flakyAttempts += 1;
        if (flakyAttempts === 1) return { ok: false, summary: "Erro transitório", errorMessage: "timeout" };
        return { ok: true, summary: "Recuperada na tentativa 2" };
      },
    });

    customRegistry.register({
      ...sampleLowOp,
      id: "failing_op",
      parametersSchema: z.strictObject({}),
      previewImpact: () => ({ changesSummary: ["fail"], estimatedImpact: "fail", risks: [] }),
      execute: async () => ({ ok: false, summary: "Falha persistente", errorMessage: "registro ausente" }),
    });

    const engine = new ManageOneAutonomousOperationsEngine({ operationRegistry: customRegistry });
    const policy = makePolicy({ autonomyLevel: 2 });

    dbMocks.autonomousTask.findFirst.mockResolvedValueOnce({
      id: "task_partial",
      correlationId: "corr_partial",
      companyId: "company_alpha",
      userId: "user_owner",
      title: "Teste parcial",
      status: "PLANNING",
      source: "UI",
      startedAt: null,
      result: {},
      steps: [
        {
          id: "step_ok",
          stepOrder: 1,
          operationId: "flaky_idempotent_op",
          agentId: "gestao",
          description: "Etapa recuperável",
          parameters: {},
          parametersHash: computeParametersHash("flaky_idempotent_op", {}),
          dependsOnStepIds: [],
          status: "PENDING",
          maxAttempts: 2,
          result: null,
          errorMessage: null,
        },
        {
          id: "step_fail",
          stepOrder: 2,
          operationId: "failing_op",
          agentId: "gestao",
          description: "Etapa com erro",
          parameters: {},
          parametersHash: computeParametersHash("failing_op", {}),
          dependsOnStepIds: [],
          status: "PENDING",
          maxAttempts: 1,
          result: null,
          errorMessage: null,
        },
      ],
    });
    dbMocks.autonomousTask.updateMany.mockResolvedValue({ count: 1 });
    dbMocks.autonomousTask.update.mockResolvedValue({});
    dbMocks.autonomousTaskStep.updateMany.mockResolvedValue({ count: 1 });
    dbMocks.autonomousTaskStep.update.mockResolvedValue({});

    const finalStatus = await engine.executeTaskSteps(ownerCtx, "task_partial", policy);
    expect(flakyAttempts).toBe(2);
    expect(finalStatus).toBe("PARTIALLY_COMPLETED");
  });

  it("impede execução duplicada de tarefa aprovada em chamadas concorrentes via lock atômico na etapa", async () => {
    const customRegistry = new OperationRegistry();
    let execCount = 0;

    customRegistry.register({
      ...sampleLowOp,
      id: "once_only_op",
      parametersSchema: z.strictObject({}),
      previewImpact: () => ({ changesSummary: ["exec"], estimatedImpact: "exec", risks: [] }),
      execute: async () => {
        execCount += 1;
        return { ok: true, summary: "Executado" };
      },
    });

    const engine = new ManageOneAutonomousOperationsEngine({ operationRegistry: customRegistry });
    const policy = makePolicy({ autonomyLevel: 2 });
    const hash = computeParametersHash("once_only_op", {});
    let stepStatus = "APPROVED";

    dbMocks.autonomousTask.findFirst.mockImplementation(async () => ({
      id: "task_race",
      correlationId: "corr_race",
      companyId: "company_alpha",
      userId: "user_owner",
      title: "Corrida de execução",
      status: "APPROVED",
      source: "UI",
      startedAt: null,
      result: {},
      steps: [
        {
          id: "step_race",
          stepOrder: 1,
          operationId: "once_only_op",
          agentId: "gestao",
          description: "Etapa única",
          parameters: {},
          parametersHash: hash,
          dependsOnStepIds: [],
          status: stepStatus,
          maxAttempts: 1,
          result: null,
          errorMessage: null,
        },
      ],
    }));

    dbMocks.autonomousTask.updateMany.mockResolvedValue({ count: 1 });
    dbMocks.autonomousTask.update.mockResolvedValue({});
    dbMocks.autonomousTaskStep.updateMany.mockImplementation(async (args: { where: { status?: string }; data: { status: string } }) => {
      if (stepStatus === args.where.status) {
        stepStatus = args.data.status;
        return { count: 1 };
      }
      return { count: 0 };
    });
    dbMocks.autonomousTaskStep.update.mockResolvedValue({});

    await Promise.all([
      engine.executeTaskSteps(ownerCtx, "task_race", policy, "user_owner"),
      engine.executeTaskSteps(ownerCtx, "task_race", policy, "user_owner"),
    ]);

    expect(execCount).toBe(1);
  });
});

describe("Etapa 3 — Timezone IANA real, DST e Sanitização de Auditoria", () => {
  it("valida identificadores IANA e rejeita timezones inválidos", () => {
    expect(isValidIanaTimeZone("America/Sao_Paulo")).toBe(true);
    expect(isValidIanaTimeZone("America/New_York")).toBe(true);
    expect(isValidIanaTimeZone("Europe/London")).toBe(true);
    expect(isValidIanaTimeZone("UTC")).toBe(true);
    expect(isValidIanaTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidIanaTimeZone("UTC-3")).toBe(false);
    expect(isValidIanaTimeZone("")).toBe(false);

    expect(() =>
      computeNextRunAt({
        frequency: "DAILY",
        from: new Date("2026-12-16T12:00:00Z"),
        timezone: "Invalid/Zone",
        isInitial: false,
      }),
    ).toThrow(/Timezone IANA inválido/);
  });

  it("preserva hora local em America/Sao_Paulo em viradas de dia, mês (31/01 -> 28/02) e ano", () => {
    // 2026-01-31 23:30 America/Sao_Paulo = 2026-02-01T02:30:00Z
    const jan31Night = new Date("2026-02-01T02:30:00Z");
    const nextDay = computeNextRunAt({
      frequency: "DAILY",
      from: jan31Night,
      startsAt: jan31Night,
      timezone: "America/Sao_Paulo",
      isInitial: false,
    });
    expect(nextDay).not.toBeNull();
    const nextDayLocal = getZonedParts(nextDay!, "America/Sao_Paulo");
    expect(nextDayLocal).toMatchObject({ year: 2026, month: 2, day: 1, hour: 23, minute: 30 });

    // Mensal a partir de 31/01 09:00 SP -> clamp para 28/02 09:00 SP
    const jan31Morning = new Date("2026-01-31T12:00:00Z");
    const nextMonth = computeNextRunAt({
      frequency: "MONTHLY",
      from: jan31Morning,
      startsAt: jan31Morning,
      timezone: "America/Sao_Paulo",
      isInitial: false,
    });
    expect(getZonedParts(nextMonth!, "America/Sao_Paulo")).toMatchObject({
      year: 2026,
      month: 2,
      day: 28,
      hour: 9,
      minute: 0,
    });

    // Virada de ano: 31/12/2026 09:00 SP -> 01/01/2027 09:00 SP
    const dec31 = new Date("2026-12-31T12:00:00Z");
    const jan1 = computeNextRunAt({
      frequency: "DAILY",
      from: dec31,
      startsAt: dec31,
      timezone: "America/Sao_Paulo",
      isInitial: false,
    });
    expect(getZonedParts(jan1!, "America/Sao_Paulo")).toMatchObject({
      year: 2027,
      month: 1,
      day: 1,
      hour: 9,
      minute: 0,
    });
  });

  it("preserva hora local em America/New_York durante spring-forward e fall-back (DST)", () => {
    // Spring-forward NY 2026: 2026-03-08 02:00 -> 03:00 (EST UTC-5 -> EDT UTC-4)
    // Agendamento diário às 09:00 local em 2026-03-07 (14:00Z) -> 2026-03-08 09:00 EDT (13:00Z = 23h reais!)
    const mar7 = new Date("2026-03-07T14:00:00Z");
    const mar8 = computeNextRunAt({
      frequency: "DAILY",
      from: mar7,
      startsAt: mar7,
      timezone: "America/New_York",
      isInitial: false,
    });
    expect(mar8!.toISOString()).toBe("2026-03-08T13:00:00.000Z");
    expect(getZonedParts(mar8!, "America/New_York")).toMatchObject({
      year: 2026,
      month: 3,
      day: 8,
      hour: 9,
      minute: 0,
    });

    // Horário inexistente (gap): 02:30 local em 2026-03-07 -> em 2026-03-08 02:30 não existe -> avança para 03:30 EDT
    const mar7Gap = new Date("2026-03-07T07:30:00Z"); // 02:30 EST
    const mar8Gap = computeNextRunAt({
      frequency: "DAILY",
      from: mar7Gap,
      startsAt: mar7Gap,
      timezone: "America/New_York",
      isInitial: false,
    });
    expect(getZonedParts(mar8Gap!, "America/New_York")).toMatchObject({
      year: 2026,
      month: 3,
      day: 8,
      hour: 3,
      minute: 30,
    });

    // Fall-back NY 2026: 2026-11-01 02:00 -> 01:00 (EDT UTC-4 -> EST UTC-5)
    // Diário às 09:00 local em 2026-10-31 (13:00Z) -> 2026-11-01 09:00 EST (14:00Z = 25h reais!)
    const oct31 = new Date("2026-10-31T13:00:00Z");
    const nov1 = computeNextRunAt({
      frequency: "DAILY",
      from: oct31,
      startsAt: oct31,
      timezone: "America/New_York",
      isInitial: false,
    });
    expect(nov1!.toISOString()).toBe("2026-11-01T14:00:00.000Z");
    expect(getZonedParts(nov1!, "America/New_York")).toMatchObject({
      year: 2026,
      month: 11,
      day: 1,
      hour: 9,
      minute: 0,
    });

    // Horário ambíguo (01:30 ocorre 2x em 2026-11-01): escolhe determinísticamente a 1ª ocorrência (EDT = 05:30Z)
    const oct31Ambig = new Date("2026-10-31T05:30:00Z"); // 01:30 EDT
    const nov1Ambig = computeNextRunAt({
      frequency: "DAILY",
      from: oct31Ambig,
      startsAt: oct31Ambig,
      timezone: "America/New_York",
      isInitial: false,
    });
    expect(nov1Ambig!.toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });

  it("preserva hora local em Europe/London em recorrência semanal cruzando DST (GMT -> BST)", () => {
    // UK DST 2026: 2026-03-29 01:00 GMT -> 02:00 BST
    // Semanal às 08:30 local em 2026-03-23 (08:30Z GMT) -> 2026-03-30 08:30 BST (07:30Z)
    const mar23 = new Date("2026-03-23T08:30:00Z");
    const mar30 = computeNextRunAt({
      frequency: "WEEKLY",
      from: mar23,
      startsAt: mar23,
      timezone: "Europe/London",
      isInitial: false,
    });
    expect(mar30!.toISOString()).toBe("2026-03-30T07:30:00.000Z");
    expect(getZonedParts(mar30!, "Europe/London")).toMatchObject({
      year: 2026,
      month: 3,
      day: 30,
      hour: 8,
      minute: 30,
    });
  });

  it("redige credenciais, senhas, tokens e segredos nos logs de auditoria", () => {
    const sanitized = sanitizeAuditValue({
      operation: "update_quote_status",
      password: "super-secret-password",
      apiKey: "sk-1234567890abcdef",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      cronSecret: "cron-secret-value",
      nested: {
        token: "tok_999",
        safeField: "ok",
      },
    }) as Record<string, unknown>;

    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.cronSecret).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).token).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).safeField).toBe("ok");
  });
});

describe("Etapa 3 — Verificações estruturais de segurança, rotas, cron e migration", () => {
  const root = process.cwd();

  it("garante existência da migration incremental e do cron protegido por CRON_SECRET", () => {
    const migrationPath = path.join(
      root,
      "prisma/migrations/20261216200000_manage_one_autonomous_operations/migration.sql",
    );
    expect(existsSync(migrationPath)).toBe(true);

    const cronRoute = readFileSync(
      path.join(root, "src/app/api/cron/autonomous/route.ts"),
      "utf8",
    );
    expect(cronRoute).toContain("CRON_SECRET");
    expect(cronRoute).toContain("timingSafeEqual");
    expect(cronRoute).toContain("runDueSchedules");

    const vercelCfg = readFileSync(path.join(root, "vercel.json"), "utf8");
    expect(vercelCfg).toContain("/api/cron/autonomous");
  });

  it("garante autenticação de sessão em todos os endpoints /api/ai/autonomous/*", () => {
    const routes = [
      "src/app/api/ai/autonomous/tasks/route.ts",
      "src/app/api/ai/autonomous/tasks/[id]/route.ts",
      "src/app/api/ai/autonomous/approvals/route.ts",
      "src/app/api/ai/autonomous/approvals/[id]/route.ts",
      "src/app/api/ai/autonomous/schedules/route.ts",
      "src/app/api/ai/autonomous/schedules/[id]/route.ts",
      "src/app/api/ai/autonomous/policy/route.ts",
      "src/app/api/ai/autonomous/operations/route.ts",
      "src/app/api/ai/autonomous/audit/route.ts",
    ];
    for (const rel of routes) {
      const src = readFileSync(path.join(root, rel), "utf8");
      expect(src, `Rota sem requireAiApiSession: ${rel}`).toContain("requireAiApiSession");
    }
  });
});
