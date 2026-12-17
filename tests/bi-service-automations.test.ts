import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Etapa 7 — serviço de BI (snapshot/relatório salvo) e automações internas.
 * Banco, relatórios e notificações são simulados de forma estrita: toda
 * consulta precisa carregar o companyId correto e nunca misturar empresas.
 */

const mocks = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(),
    financialEntry: { aggregate: vi.fn(), count: vi.fn() },
    crmOpportunity: { aggregate: vi.fn() },
    biReport: { create: vi.fn() },
    biAutomationRule: { findMany: vi.fn(), updateMany: vi.fn() },
    biAutomationRun: { create: vi.fn() },
    appointment: { aggregate: vi.fn() },
    quote: { count: vi.fn() },
    product: { count: vi.fn(), fields: { minStock: { __field: "minStock" } } },
    workOrder: { count: vi.fn() },
    customer: { count: vi.fn() },
  },
  getOperationalReport: vi.fn(),
  analyzeCompany: vi.fn(),
  notifyCompany: vi.fn(),
  upsertReminder: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/services/reports", () => ({
  getOperationalReport: (...args: unknown[]) => mocks.getOperationalReport(...args),
}));
vi.mock("@/lib/services/insights", () => ({
  analyzeCompany: (...args: unknown[]) => mocks.analyzeCompany(...args),
}));
vi.mock("@/lib/services/notifications", () => ({
  notifyCompany: (...args: unknown[]) => mocks.notifyCompany(...args),
  upsertReminder: (...args: unknown[]) => mocks.upsertReminder(...args),
}));
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => mocks.audit(...args) }));

import { BI_HISTORY_MONTHS, createBiReport, getBiSnapshot } from "@/lib/bi/service";
import { runBiAutomations, type BiAutomationRuleRecord } from "@/lib/bi/automations";

const COMPANY_A = "company_a";
const COMPANY_B = "company_b";
const USER_A = "user_a";
const NOW = new Date("2026-12-17T12:00:00.000Z");

function reportFixture() {
  return {
    completedCount: 10,
    revenueCents: 500000,
    noShow: 1,
    noShowRate: 9.09,
    ticketCents: 50000,
    approvedQuotesCount: 2,
    approvedQuotesCents: 300000,
    newCustomers: 3,
    completedOrdersCount: 1,
    completedOrdersCents: 120000,
    byService: [],
    byEmployee: [],
    revenueByDay: [],
    finance: { receivedCents: 80000, receivedCount: 1, paidCents: 20000, paidCount: 1 },
    crm: { wonCount: 1, wonValueCents: 150000 },
  };
}

function analysisFixture() {
  return {
    generatedAt: NOW,
    insights: [],
    metrics: {
      appointmentsToday: 0,
      confirmedToday: 0,
      noShowLast30: 1,
      staleQuotes: 3,
      staleQuoteValueCents: 250000,
      lowStock: 4,
      openOrders: 5,
      overdueOrders: 2,
      inactiveCustomers: 6,
      pendingReminders: 1,
    },
    isEmpty: false,
  };
}

function ruleFixture(overrides: Partial<BiAutomationRuleRecord> = {}): BiAutomationRuleRecord {
  return {
    id: "rule_1",
    companyId: COMPANY_A,
    name: "Estoque crítico",
    metric: "ESTOQUE_BAIXO",
    operator: "MAIOR_QUE",
    threshold: 2,
    action: "ENVIAR_NOTIFICACAO",
    priority: "ALTA",
    message: "Repor produtos abaixo do mínimo.",
    cooldownHours: 24,
    createdById: USER_A,
    lastTriggeredAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.$queryRaw.mockResolvedValue([
    { period: "2026-12", total: BigInt(120000), count: BigInt(2) },
    { period: "2026-10", total: BigInt(80000), count: BigInt(1) },
  ]);
  mocks.db.financialEntry.aggregate.mockImplementation(({ where }: { where: { kind?: string } }) => {
    if (where.kind === "PAGAR") return Promise.resolve({ _sum: { amountCents: 300000 } });
    if (where.kind === "RECEBER") return Promise.resolve({ _sum: { amountCents: 100000 } });
    return Promise.resolve({ _sum: { amountCents: 50000 }, _count: { _all: 3 } });
  });
  mocks.db.financialEntry.count.mockResolvedValue(3);
  mocks.db.crmOpportunity.aggregate.mockResolvedValue({
    _sum: { valueCents: 400000 },
    _count: { _all: 2 },
  });
  mocks.db.biReport.create.mockResolvedValue({ id: "report_1", title: "Meu relatório", createdAt: NOW });
  mocks.db.biAutomationRule.findMany.mockResolvedValue([]);
  mocks.db.biAutomationRule.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.biAutomationRun.create.mockResolvedValue({ id: "run_1" });
  mocks.db.appointment.aggregate.mockResolvedValue({ _sum: { priceCents: 250000 } });
  mocks.db.quote.count.mockResolvedValue(2);
  mocks.db.product.count.mockResolvedValue(4);
  mocks.db.workOrder.count.mockResolvedValue(1);
  mocks.db.customer.count.mockResolvedValue(5);
  mocks.getOperationalReport.mockResolvedValue(reportFixture());
  mocks.analyzeCompany.mockResolvedValue(analysisFixture());
  mocks.notifyCompany.mockResolvedValue(undefined);
  mocks.upsertReminder.mockResolvedValue(true);
  mocks.audit.mockResolvedValue(undefined);
});

describe("Etapa 7 — getBiSnapshot e createBiReport", () => {
  it("monta o snapshot com dados reais da empresa e módulos liberados", async () => {
    const snapshot = await getBiSnapshot(COMPANY_A, "30", { includeFinance: true, includeCrm: true }, NOW);

    expect(mocks.getOperationalReport).toHaveBeenCalledWith(
      COMPANY_A,
      expect.objectContaining({ preset: "30" }),
      { includeFinance: true, includeCrm: true },
    );
    expect(mocks.analyzeCompany).toHaveBeenCalledWith(COMPANY_A);
    expect(mocks.db.$queryRaw).toHaveBeenCalledWith(
      expect.anything(),
      COMPANY_A,
      expect.any(Date),
      NOW,
    );
    expect(mocks.db.financialEntry.aggregate).toHaveBeenCalledTimes(3);
    for (const call of mocks.db.financialEntry.aggregate.mock.calls) {
      expect(call[0]?.where?.companyId).toBe(COMPANY_A);
    }
    expect(mocks.db.crmOpportunity.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_A }),
      }),
    );

    expect(snapshot.range.preset).toBe("30");
    expect(snapshot.metrics).toMatchObject({
      revenueCents: 500000,
      completedCount: 10,
      staleQuotes: 3,
      lowStock: 4,
      overdueOrders: 2,
      inactiveCustomers: 6,
      finance: {
        receivableOpenCents: 100000,
        payableOpenCents: 300000,
        overdueCount: 3,
        overdueCents: 50000,
        receivedCents: 80000,
        paidCents: 20000,
      },
      crm: { openCount: 2, openValueCents: 400000, wonCount: 1, wonValueCents: 150000 },
    });
    expect(snapshot.history).toHaveLength(BI_HISTORY_MONTHS);
    expect(snapshot.history.at(-1)?.period).toBe("2026-12");
    expect(snapshot.history.at(-1)?.revenueCents).toBe(120000);
    expect(snapshot.history.at(-3)?.revenueCents).toBe(80000);
    expect(snapshot.history.at(-2)?.revenueCents).toBe(0);
    expect(snapshot.forecast.points).toHaveLength(3);
    expect(snapshot.narrative.length).toBeGreaterThan(20);
    expect(snapshot.insights.length).toBeGreaterThan(0);
    expect(snapshot.copilot.length).toBeGreaterThan(0);
    expect(snapshot.generatedAt).toBe(NOW.toISOString());
  });

  it("não consulta Financeiro nem CRM quando os módulos não estão liberados", async () => {
    const snapshot = await getBiSnapshot(COMPANY_A, "invalido", {}, NOW);
    expect(mocks.getOperationalReport).toHaveBeenCalledWith(
      COMPANY_A,
      expect.objectContaining({ preset: "mes" }),
      { includeFinance: false, includeCrm: false },
    );
    expect(mocks.db.financialEntry.aggregate).not.toHaveBeenCalled();
    expect(mocks.db.crmOpportunity.aggregate).not.toHaveBeenCalled();
    expect(snapshot.metrics.finance).toBeNull();
    expect(snapshot.metrics.crm).toBeNull();
  });

  it("createBiReport grava o snapshot na empresa e com o autor da sessão", async () => {
    const created = await createBiReport({
      companyId: COMPANY_B,
      userId: USER_A,
      title: "Fechamento",
      preset: "mes",
      options: { includeFinance: false, includeCrm: false },
    });
    expect(created.id).toBe("report_1");
    const data = mocks.db.biReport.create.mock.calls[0]?.[0]?.data;
    expect(data).toMatchObject({
      companyId: COMPANY_B,
      createdById: USER_A,
      title: "Fechamento",
      preset: "mes",
    });
    expect(data.periodFrom).toBeInstanceOf(Date);
    expect(data.periodTo).toBeInstanceOf(Date);
    expect(typeof data.narrative).toBe("string");
    expect(Array.isArray(data.highlights)).toBe(true);
    expect(data.snapshot).toMatchObject({ range: { preset: "mes" } });
    expect(mocks.getOperationalReport).toHaveBeenCalledWith(
      COMPANY_B,
      expect.anything(),
      expect.anything(),
    );
  });
});

describe("Etapa 7 — runBiAutomations", () => {
  it("dispara notificação interna quando a condição é atendida e registra histórico/auditoria", async () => {
    mocks.db.biAutomationRule.findMany.mockResolvedValue([ruleFixture()]);

    const summary = await runBiAutomations(NOW);

    expect(summary).toEqual({ evaluated: 1, triggered: 1, skipped: 0 });
    expect(mocks.db.biAutomationRule.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { active: true }, take: 200 }),
    );
    expect(mocks.db.product.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_A, active: true }),
      }),
    );
    expect(mocks.db.biAutomationRule.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: "rule_1", companyId: COMPANY_A, active: true, lastTriggeredAt: null },
      data: {
        lastTriggeredAt: NOW,
        lastRunAt: NOW,
        lastValue: 4,
        lastResult: "Disparo em andamento",
      },
    });
    expect(mocks.notifyCompany).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      type: "SISTEMA",
      title: "Estoque crítico",
      message: "Repor produtos abaixo do mínimo.",
      priority: "ALTA",
      link: "/inteligencia",
      userId: null,
    });
    expect(mocks.db.biAutomationRun.create).toHaveBeenCalledWith({
      data: {
        companyId: COMPANY_A,
        ruleId: "rule_1",
        value: 4,
        action: "ENVIAR_NOTIFICACAO",
        result: "Notificação enviada",
      },
    });
    expect(mocks.db.biAutomationRule.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: "rule_1", companyId: COMPANY_A },
      data: { lastResult: "Notificação enviada" },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_A,
        actorUserId: null,
        action: "bi.automation_triggered",
        entity: "BiAutomationRule",
        entityId: "rule_1",
        metadata: expect.objectContaining({
          origin: "system",
          metric: "ESTOQUE_BAIXO",
          value: 4,
          action: "ENVIAR_NOTIFICACAO",
        }),
      }),
    );
    const auditCall = mocks.audit.mock.calls[0]?.[0];
    expect(JSON.stringify(auditCall)).not.toContain("Repor produtos abaixo do mínimo.");
  });

  it("cria lembrete idempotente quando a ação é CRIAR_LEMBRETE", async () => {
    mocks.db.biAutomationRule.findMany.mockResolvedValue([
      ruleFixture({
        id: "rule_2",
        metric: "ORDENS_ATRASADAS",
        operator: "MAIOR_OU_IGUAL",
        threshold: 1,
        action: "CRIAR_LEMBRETE",
        priority: "MEDIA",
      }),
    ]);

    const summary = await runBiAutomations(NOW);
    expect(summary.triggered).toBe(1);
    expect(mocks.db.workOrder.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_A, dueAt: { lt: NOW } }),
      }),
    );
    expect(mocks.upsertReminder).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      sourceKey: `bi-auto:rule_2:${NOW.getTime()}`,
      type: "TAREFA",
      title: "Estoque crítico",
      description: "Repor produtos abaixo do mínimo.",
      dueAt: NOW,
      priority: "MEDIA",
      relatedType: "BiAutomationRule",
      relatedId: "rule_2",
      createdById: USER_A,
    });
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ result: "Lembrete criado" }),
    });
  });

  it("respeita o cooldown sem avaliar o indicador nem executar ação", async () => {
    mocks.db.biAutomationRule.findMany.mockResolvedValue([
      ruleFixture({ lastTriggeredAt: new Date(NOW.getTime() - 3_600_000) }),
    ]);

    const summary = await runBiAutomations(NOW);
    expect(summary).toEqual({ evaluated: 1, triggered: 0, skipped: 1 });
    expect(mocks.db.product.count).not.toHaveBeenCalled();
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRule.updateMany).not.toHaveBeenCalled();

    // Após o cooldown a regra volta a ser avaliada.
    mocks.db.biAutomationRule.findMany.mockResolvedValue([
      ruleFixture({ lastTriggeredAt: new Date(NOW.getTime() - 25 * 3_600_000) }),
    ]);
    const afterCooldown = await runBiAutomations(NOW);
    expect(afterCooldown.triggered).toBe(1);
  });

  it("não dispara quando a condição não é atendida e apenas registra a avaliação", async () => {
    mocks.db.product.count.mockResolvedValue(0);
    mocks.db.biAutomationRule.findMany.mockResolvedValue([ruleFixture()]);

    const summary = await runBiAutomations(NOW);
    expect(summary).toEqual({ evaluated: 1, triggered: 0, skipped: 0 });
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRun.create).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRule.updateMany).toHaveBeenCalledWith({
      where: { id: "rule_1", companyId: COMPANY_A, active: true, lastTriggeredAt: null },
      data: { lastRunAt: NOW, lastValue: 0, lastResult: "Condição não atendida" },
    });
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("trava otimista impede disparo duplicado quando outra execução já registrou o disparo", async () => {
    mocks.db.biAutomationRule.findMany.mockResolvedValue([ruleFixture()]);
    mocks.db.biAutomationRule.updateMany.mockResolvedValueOnce({ count: 0 });

    const summary = await runBiAutomations(NOW);
    expect(summary).toEqual({ evaluated: 1, triggered: 0, skipped: 1 });
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(mocks.db.biAutomationRun.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("registra falha da ação sem derrubar o cron", async () => {
    mocks.db.biAutomationRule.findMany.mockResolvedValue([ruleFixture()]);
    mocks.notifyCompany.mockRejectedValueOnce(new Error("db indisponível"));

    const summary = await runBiAutomations(NOW);
    expect(summary).toEqual({ evaluated: 1, triggered: 1, skipped: 0 });
    expect(mocks.db.biAutomationRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ result: "Falha ao executar a ação" }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ result: "Falha ao executar a ação" }),
      }),
    );
  });

  it("avalia cada indicador com o companyId da própria regra e fórmula real", async () => {
    mocks.db.biAutomationRule.findMany.mockResolvedValue([
      ruleFixture({
        id: "r_receita",
        companyId: COMPANY_A,
        metric: "RECEITA_MES",
        operator: "MAIOR_OU_IGUAL",
        threshold: 200000,
      }),
      ruleFixture({
        id: "r_orc",
        companyId: COMPANY_B,
        metric: "ORCAMENTOS_PARADOS",
        operator: "MAIOR_OU_IGUAL",
        threshold: 2,
      }),
      ruleFixture({ id: "r_estoque", companyId: COMPANY_B, metric: "ESTOQUE_BAIXO" }),
      ruleFixture({ id: "r_ordens", companyId: COMPANY_A, metric: "ORDENS_ATRASADAS" }),
      ruleFixture({ id: "r_clientes", companyId: COMPANY_A, metric: "CLIENTES_INATIVOS" }),
      ruleFixture({ id: "r_contas", companyId: COMPANY_B, metric: "CONTAS_VENCIDAS" }),
    ]);

    await runBiAutomations(NOW);

    expect(mocks.db.appointment.aggregate).toHaveBeenCalledWith({
      where: {
        companyId: COMPANY_A,
        status: "CONCLUIDO",
        startsAt: { gte: new Date("2026-12-01T00:00:00-03:00"), lte: NOW },
      },
      _sum: { priceCents: true },
    });
    expect(mocks.db.quote.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_B, status: { in: ["ENVIADO", "AGUARDANDO"] } }),
      }),
    );
    expect(mocks.db.product.count).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: COMPANY_B }) }),
    );
    expect(mocks.db.workOrder.count).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: COMPANY_A }) }),
    );
    expect(mocks.db.customer.count).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: COMPANY_A }) }),
    );
    expect(mocks.db.financialEntry.count).toHaveBeenCalledWith({
      where: { companyId: COMPANY_B, status: "PENDENTE", dueDate: { lt: NOW } },
    });
  });
});
