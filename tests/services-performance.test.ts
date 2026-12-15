import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regressão das otimizações de consulta (sem banco real):
 * - dashboard: aggregates de receita de orçamento/OS entram no mesmo Promise.all;
 * - relatórios: lookups de serviços e usuários rodam em paralelo;
 * - insights: contagem e soma de orçamentos parados saem de um único aggregate.
 * Os valores devolvidos precisam ser idênticos aos de antes da otimização.
 */

const mocks = vi.hoisted(() => ({
  db: {
    appointment: {
      findMany: vi.fn(),
      groupBy: vi.fn(),
      aggregate: vi.fn(),
      count: vi.fn(),
    },
    quote: {
      findMany: vi.fn(),
      aggregate: vi.fn(),
    },
    workOrder: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
    },
    product: {
      findMany: vi.fn(),
      count: vi.fn(),
      fields: { minStock: "minStock" },
    },
    reminder: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    customer: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    service: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    auditLog: {
      findMany: vi.fn(),
    },
    aiUsage: {
      findUnique: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ db: mocks.db }));

import { getDashboardData } from "@/lib/services/dashboard";
import { getOperationalReport } from "@/lib/services/reports";
import { analyzeCompany } from "@/lib/services/insights";

const COMPANY_A = "company_a";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("getDashboardData", () => {
  it("dispara os aggregates de receita de orçamento/OS no mesmo Promise.all e mantém a soma", async () => {
    mocks.db.appointment.findMany.mockResolvedValue([]);
    mocks.db.appointment.groupBy.mockResolvedValue([]);
    mocks.db.appointment.aggregate
      .mockResolvedValueOnce({ _sum: { priceCents: 10_000 } }) // mês atual
      .mockResolvedValueOnce({ _sum: { priceCents: 5_000 } }); // mês anterior

    mocks.db.quote.findMany.mockResolvedValue([]);
    mocks.db.quote.aggregate
      .mockResolvedValueOnce({ _sum: { totalCents: null }, _count: { _all: 0 } }) // pendentes
      .mockResolvedValueOnce({ _sum: { totalCents: 2_000 } }) // aprovados no mês atual
      .mockResolvedValueOnce({ _sum: { totalCents: 1_000 } }); // aprovados no mês anterior

    mocks.db.product.findMany.mockResolvedValue([]);
    mocks.db.workOrder.findMany.mockResolvedValue([]);
    mocks.db.workOrder.count.mockResolvedValue(1);
    mocks.db.workOrder.aggregate
      .mockResolvedValueOnce({ _sum: { valueCents: 3_000 } }) // concluídas no mês atual
      .mockResolvedValueOnce({ _sum: { valueCents: 500 } }); // concluídas no mês anterior

    mocks.db.reminder.findMany.mockResolvedValue([]);
    mocks.db.customer.findMany.mockResolvedValue([]);
    mocks.db.auditLog.findMany.mockResolvedValue([]);
    mocks.db.$queryRaw.mockResolvedValue([]);

    mocks.db.customer.count.mockResolvedValue(5);
    mocks.db.service.count.mockResolvedValue(2);
    mocks.db.product.count.mockResolvedValue(3);
    mocks.db.appointment.count.mockResolvedValue(7);
    mocks.db.$transaction.mockImplementation(async (arg: unknown) =>
      Array.isArray(arg) ? Promise.all(arg as Promise<unknown>[]) : undefined,
    );
    mocks.db.aiUsage.findUnique.mockResolvedValue({ messageCount: 7 });

    const pending = getDashboardData(COMPANY_A);

    // Ainda sem aguardar: as consultas de orçamento/OS já foram disparadas junto com o restante.
    expect(mocks.db.quote.aggregate).toHaveBeenCalledTimes(3);
    expect(mocks.db.workOrder.aggregate).toHaveBeenCalledTimes(2);

    const data = await pending;

    expect(data.revenue).toEqual({ current: 15_000, previous: 6_500 });
    expect(data.pendingQuoteTotal).toBe(0);
    expect(data.pendingQuoteCount).toBe(0);
    expect(data.overdueOrdersCount).toBe(1);
    expect(data.counts).toEqual({ customers: 5, services: 2, products: 3, appointments: 7, totalRecords: 17 });
    expect(data.aiUsage).toBe(7);

    const approvedCall = mocks.db.quote.aggregate.mock.calls[1]![0];
    const approvedPrevCall = mocks.db.quote.aggregate.mock.calls[2]![0];
    expect(approvedCall.where).toMatchObject({ companyId: COMPANY_A, status: "APROVADO" });
    expect(approvedPrevCall.where).toMatchObject({ companyId: COMPANY_A, status: "APROVADO" });
    expect(approvedCall.where.decidedAt.gte.getTime()).toBeGreaterThan(approvedPrevCall.where.decidedAt.gte.getTime());
    expect(approvedCall._sum).toEqual({ totalCents: true });

    expect(mocks.db.workOrder.aggregate.mock.calls[0]![0].where).toMatchObject({
      companyId: COMPANY_A,
      status: "CONCLUIDA",
    });
    expect(mocks.db.workOrder.aggregate.mock.calls[0]![0]._sum).toEqual({ valueCents: true });
  });
});

describe("getOperationalReport", () => {
  const RANGE = {
    from: new Date("2026-12-01T03:00:00.000Z"),
    to: new Date("2026-12-31T02:59:59.999Z"),
    label: "Mês atual",
    preset: "mes",
  };

  it("busca serviços e usuários em paralelo e resolve os nomes do relatório", async () => {
    mocks.db.appointment.aggregate.mockResolvedValue({
      _sum: { priceCents: 10_000 },
      _count: { _all: 2 },
    });
    mocks.db.appointment.count.mockResolvedValue(1); // no-show
    mocks.db.appointment.groupBy.mockImplementation(async (args: { by: string[] }) =>
      args.by.includes("serviceId")
        ? [
            { serviceId: "svc_1", _sum: { priceCents: 8_000 }, _count: { _all: 1 } },
            { serviceId: null, _sum: { priceCents: 2_000 }, _count: { _all: 1 } },
          ]
        : [
            { employeeId: "usr_1", _sum: { priceCents: 8_000 }, _count: { _all: 1 } },
            { employeeId: null, _sum: { priceCents: 2_000 }, _count: { _all: 1 } },
          ],
    );
    mocks.db.quote.aggregate.mockResolvedValue({
      _sum: { totalCents: 5_000 },
      _count: { _all: 1 },
    });
    mocks.db.customer.count.mockResolvedValue(3);
    mocks.db.workOrder.aggregate.mockResolvedValue({
      _sum: { valueCents: 2_000 },
      _count: { _all: 1 },
    });
    mocks.db.$queryRaw.mockResolvedValue([{ day: "2026-12-10", total: 8_000n }]);

    const servicesDeferred = Promise.withResolvers<unknown>();
    const employeesDeferred = Promise.withResolvers<unknown>();
    mocks.db.service.findMany.mockReturnValue(servicesDeferred.promise);
    mocks.db.user.findMany.mockReturnValue(employeesDeferred.promise);

    const pending = getOperationalReport(COMPANY_A, RANGE);

    // Se os lookups fossem sequenciais, o segundo nunca seria chamado enquanto o primeiro não resolvesse.
    await vi.waitFor(() => {
      expect(mocks.db.service.findMany).toHaveBeenCalledTimes(1);
      expect(mocks.db.user.findMany).toHaveBeenCalledTimes(1);
    });

    expect(mocks.db.service.findMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, id: { in: ["svc_1"] } },
      select: { id: true, name: true },
    });
    expect(mocks.db.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["usr_1"] } },
      select: { id: true, name: true },
    });

    servicesDeferred.resolve([{ id: "svc_1", name: "Corte" }]);
    employeesDeferred.resolve([{ id: "usr_1", name: "Ana" }]);

    const report = await pending;

    expect(report.completedCount).toBe(2);
    expect(report.revenueCents).toBe(10_000);
    expect(report.noShow).toBe(1);
    expect(report.noShowRate).toBeCloseTo((1 / 3) * 100);
    expect(report.ticketCents).toBe(5_000);
    expect(report.approvedQuotesCount).toBe(1);
    expect(report.approvedQuotesCents).toBe(5_000);
    expect(report.newCustomers).toBe(3);
    expect(report.completedOrdersCount).toBe(1);
    expect(report.completedOrdersCents).toBe(2_000);
    expect(report.byService).toEqual([
      { key: "svc_1", name: "Corte", count: 1, revenueCents: 8_000 },
      { key: "sem-servico", name: "Sem serviço vinculado", count: 1, revenueCents: 2_000 },
    ]);
    expect(report.byEmployee).toEqual([
      { key: "usr_1", name: "Ana", count: 1, revenueCents: 8_000 },
      { key: "sem-funcionario", name: "Sem responsável", count: 1, revenueCents: 2_000 },
    ]);
    expect(report.revenueByDay).toEqual([{ day: "2026-12-10", totalCents: 8_000 }]);
  });
});

describe("analyzeCompany", () => {
  it("obtém contagem e soma dos orçamentos parados em um único aggregate", async () => {
    mocks.db.appointment.count
      .mockResolvedValueOnce(4) // hoje
      .mockResolvedValueOnce(2) // confirmados hoje
      .mockResolvedValueOnce(1); // no-show em 30 dias
    mocks.db.quote.aggregate.mockResolvedValue({
      _sum: { totalCents: 15_000 },
      _count: { _all: 2 },
    });
    mocks.db.product.count.mockResolvedValue(4);
    mocks.db.product.findMany.mockResolvedValue([
      { name: "Cabo", quantity: 0, minStock: 2 },
      { name: "Fita", quantity: 1, minStock: 3 },
      { name: "Cola", quantity: 1, minStock: 5 },
    ]);
    mocks.db.workOrder.count
      .mockResolvedValueOnce(6) // abertas
      .mockResolvedValueOnce(2); // atrasadas
    mocks.db.customer.count
      .mockResolvedValueOnce(3) // inativos
      .mockResolvedValueOnce(10); // total
    mocks.db.reminder.count.mockResolvedValue(1);

    const analysis = await analyzeCompany(COMPANY_A);

    expect(mocks.db.quote.aggregate).toHaveBeenCalledTimes(1);
    expect(mocks.db.quote.aggregate).toHaveBeenCalledWith({
      where: {
        companyId: COMPANY_A,
        status: { in: ["ENVIADO", "AGUARDANDO"] },
        createdAt: { lt: expect.any(Date) },
      },
      _sum: { totalCents: true },
      _count: { _all: true },
    });

    expect(analysis.metrics).toEqual({
      appointmentsToday: 4,
      confirmedToday: 2,
      noShowLast30: 1,
      staleQuotes: 2,
      staleQuoteValueCents: 15_000,
      lowStock: 4,
      openOrders: 6,
      overdueOrders: 2,
      inactiveCustomers: 3,
      pendingReminders: 1,
    });
    expect(analysis.isEmpty).toBe(false);
    expect(analysis.insights.map((insight) => insight.id)).toEqual([
      "overdue-orders",
      "low-stock",
      "stale-quotes",
      "no-show",
      "inactive-customers",
      "pending-reminders",
    ]);

    const stale = analysis.insights.find((insight) => insight.id === "stale-quotes");
    expect(stale).toMatchObject({ count: 2, severity: "warning", evidence: "Soma de 150 em valores pendentes." });

    const low = analysis.insights.find((insight) => insight.id === "low-stock");
    expect(low).toMatchObject({ count: 4, severity: "critical" });
    expect(low?.evidence).toContain("Cabo (0/2)");
  });
});
