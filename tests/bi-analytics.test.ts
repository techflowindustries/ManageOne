import { describe, expect, it } from "vitest";
import {
  addMonthsToKey,
  buildBiCopilot,
  buildBiInsights,
  buildBiNarrative,
  compareMetric,
  fillMonthlyHistory,
  forecastRevenue,
  formatBrl,
  linearRegression,
  monthLabelFromKey,
  parseMonthKey,
  type BiForecast,
  type BiMetrics,
} from "@/lib/bi/analytics";
import {
  biAutomationRuleSchema,
  biReportSchema,
  parseBiThreshold,
} from "@/lib/validation/intelligence";

function baseMetrics(overrides: Partial<BiMetrics> = {}): BiMetrics {
  return {
    revenueCents: 500000,
    completedCount: 10,
    ticketCents: 50000,
    noShowCount: 0,
    noShowRate: 0,
    staleQuotes: 0,
    staleQuoteValueCents: 0,
    lowStock: 0,
    openOrders: 0,
    overdueOrders: 0,
    inactiveCustomers: 0,
    newCustomers: 0,
    approvedQuotesCount: 0,
    approvedQuotesCents: 0,
    finance: null,
    crm: null,
    ...overrides,
  };
}

function roundForecast(): BiForecast {
  return {
    method: "regressao_linear",
    horizon: 3,
    historyMonths: 0,
    trend: "indefinida",
    trendPercent: null,
    confidence: "baixa",
    r2: 0,
    points: [],
  };
}

describe("Etapa 7 — analytics puro", () => {
  it("valida e soma meses no formato YYYY-MM", () => {
    expect(parseMonthKey("2026-12")).toEqual({ year: 2026, month: 12 });
    expect(parseMonthKey("2026-13")).toBeNull();
    expect(parseMonthKey("dez/2026")).toBeNull();
    expect(addMonthsToKey("2026-01", -1)).toBe("2025-12");
    expect(addMonthsToKey("2026-12", 1)).toBe("2027-01");
    expect(addMonthsToKey("2026-03", -14)).toBe("2025-01");
    expect(() => addMonthsToKey("invalido", 1)).toThrow();
    expect(monthLabelFromKey("2026-12")).toMatch(/2026/);
  });

  it("preenche meses sem movimento com zero mantendo a ordem cronológica", () => {
    const history = fillMonthlyHistory("2026-12", 6, [
      { period: "2026-10", revenueCents: 1500, completedCount: 2 },
      { period: "2026-07", revenueCents: 900, completedCount: 1 },
    ]);
    expect(history.map((point) => point.period)).toEqual([
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(history.map((point) => point.revenueCents)).toEqual([900, 0, 0, 1500, 0, 0]);
    expect(history[0]?.completedCount).toBe(1);
    expect(history[1]?.completedCount).toBe(0);
  });

  it("calcula regressão linear e R²", () => {
    expect(linearRegression([])).toEqual({ slope: 0, intercept: 0, r2: 0 });
    expect(linearRegression([500])).toEqual({ slope: 0, intercept: 500, r2: 0 });

    const perfect = linearRegression([100, 200, 300, 400]);
    expect(perfect.slope).toBeCloseTo(100, 6);
    expect(perfect.intercept).toBeCloseTo(100, 6);
    expect(perfect.r2).toBeCloseTo(1, 6);

    const flat = linearRegression([200, 200, 200]);
    expect(flat.slope).toBeCloseTo(0, 6);
    expect(flat.r2).toBe(1);
  });

  it("projeta receita com regressão linear sem valores negativos e declara confiança", () => {
    const history = fillMonthlyHistory("2026-06", 6, [
      { period: "2026-01", revenueCents: 100000, completedCount: 1 },
      { period: "2026-02", revenueCents: 120000, completedCount: 1 },
      { period: "2026-03", revenueCents: 140000, completedCount: 1 },
      { period: "2026-04", revenueCents: 160000, completedCount: 1 },
      { period: "2026-05", revenueCents: 180000, completedCount: 1 },
      { period: "2026-06", revenueCents: 200000, completedCount: 1 },
    ]);

    const forecast = forecastRevenue(history, 3);
    expect(forecast.method).toBe("regressao_linear");
    expect(forecast.horizon).toBe(3);
    expect(forecast.historyMonths).toBe(6);
    expect(forecast.trend).toBe("alta");
    expect(forecast.confidence).toBe("alta");
    expect(forecast.r2).toBeCloseTo(1, 6);
    expect(forecast.points.map((point) => point.period)).toEqual(["2026-07", "2026-08", "2026-09"]);
    expect(forecast.points.map((point) => point.revenueCents)).toEqual([220000, 240000, 260000]);

    const declining = forecastRevenue([
      { period: "2026-05", label: "Mai", revenueCents: 300000, completedCount: 1 },
      { period: "2026-06", label: "Jun", revenueCents: 200000, completedCount: 1 },
      { period: "2026-07", label: "Jul", revenueCents: 100000, completedCount: 1 },
    ]);
    expect(declining.trend).toBe("queda");
    expect(declining.points.every((point) => point.revenueCents >= 0)).toBe(true);
    expect(declining.confidence).toBe("media");

    const empty = forecastRevenue([], 3);
    expect(empty.trend).toBe("indefinida");
    expect(empty.confidence).toBe("baixa");
    expect(empty.points).toEqual([]);

    const single = forecastRevenue([
      { period: "2026-12", label: "Dez", revenueCents: 1000, completedCount: 1 },
    ]);
    expect(single.trend).toBe("indefinida");
    expect(single.confidence).toBe("baixa");
    expect(single.points).toHaveLength(3);
    expect(single.points[0]?.revenueCents).toBe(1000);
  });

  it("compara indicadores com os quatro operadores", () => {
    expect(compareMetric(5, "MAIOR_QUE", 4)).toBe(true);
    expect(compareMetric(4, "MAIOR_QUE", 4)).toBe(false);
    expect(compareMetric(3, "MENOR_QUE", 4)).toBe(true);
    expect(compareMetric(4, "MENOR_QUE", 4)).toBe(false);
    expect(compareMetric(4, "MAIOR_OU_IGUAL", 4)).toBe(true);
    expect(compareMetric(3, "MAIOR_OU_IGUAL", 4)).toBe(false);
    expect(compareMetric(4, "MENOR_OU_IGUAL", 4)).toBe(true);
    expect(compareMetric(5, "MENOR_OU_IGUAL", 4)).toBe(false);
  });

  it("gera insights, copiloto e narrativa a partir dos dados reais", () => {
    const metrics = baseMetrics({
      overdueOrders: 2,
      staleQuotes: 3,
      staleQuoteValueCents: 250000,
      lowStock: 4,
      inactiveCustomers: 5,
      noShowCount: 1,
      noShowRate: 12.5,
      finance: {
        receivableOpenCents: 100000,
        payableOpenCents: 300000,
        overdueCount: 1,
        overdueCents: 50000,
        receivedCents: 80000,
        paidCents: 20000,
      },
      crm: { openCount: 2, openValueCents: 400000, wonCount: 1, wonValueCents: 150000 },
    });
    const forecast: BiForecast = {
      ...roundForecast(),
      historyMonths: 6,
      confidence: "alta",
      r2: 0.85,
      trend: "queda",
      trendPercent: -8.5,
      points: [
        { period: "2027-01", label: "Jan 2027", revenueCents: 400000 },
        { period: "2027-02", label: "Fev 2027", revenueCents: 350000 },
        { period: "2027-03", label: "Mar 2027", revenueCents: 300000 },
      ],
    };

    const insights = buildBiInsights(metrics, forecast);
    expect(insights[0]?.severity).toBe("critical");
    expect(insights.map((insight) => insight.id)).toEqual(
      expect.arrayContaining([
        "finance-overdue",
        "overdue-orders",
        "stale-quotes",
        "low-stock",
        "no-show-rate",
        "forecast-decline",
        "cash-pressure",
        "inactive-customers",
      ]),
    );
    for (const insight of insights) {
      expect(insight.evidence.length).toBeGreaterThan(0);
    }

    const copilot = buildBiCopilot(metrics, forecast);
    expect(copilot[0]?.priority).toBe("alta");
    expect(copilot.map((item) => item.id)).toEqual(
      expect.arrayContaining(["cobranca", "ordens", "propostas", "estoque", "clientes", "previsao"]),
    );

    const narrative = buildBiNarrative(metrics, forecast, insights);
    expect(narrative).toContain("10 atendimento(s)");
    expect(narrative).toContain(formatBrl(metrics.revenueCents));
    expect(narrative).toContain("regressão linear");
    expect(narrative).toContain("tendência de queda");

    const quiet = baseMetrics({ revenueCents: 0, completedCount: 0, ticketCents: 0 });
    const quietInsights = buildBiInsights(quiet, roundForecast());
    expect(quietInsights.map((insight) => insight.id)).toEqual(["all-clear"]);
    expect(buildBiNarrative(quiet, roundForecast(), quietInsights)).toContain("receita registrada é zero");
    const quietCopilot = buildBiCopilot(quiet, roundForecast());
    expect(quietCopilot.map((item) => item.id)).toEqual(["rotina"]);
  });

  it("valida schemas de relatório e automação e converte limite monetário/contagem", () => {
    expect(biReportSchema.safeParse({ title: "Fechamento", preset: "mes" }).success).toBe(true);
    expect(biReportSchema.safeParse({ title: "x", preset: "mes" }).success).toBe(false);
    expect(biReportSchema.safeParse({ title: "Fechamento", preset: "invalido" }).success).toBe(false);

    const valid = {
      name: "Orçamentos parados",
      metric: "ORCAMENTOS_PARADOS",
      operator: "MAIOR_QUE",
      threshold: "3",
      action: "ENVIAR_NOTIFICACAO",
      priority: "ALTA",
      message: "Revisar propostas paradas.",
      cooldownHours: "24",
    };
    const parsed = biAutomationRuleSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.cooldownHours).toBe(24);

    for (const cooldown of ["0", "169", "abc"]) {
      expect(biAutomationRuleSchema.safeParse({ ...valid, cooldownHours: cooldown }).success).toBe(false);
    }
    expect(biAutomationRuleSchema.safeParse({ ...valid, message: "ab" }).success).toBe(false);
    expect(biAutomationRuleSchema.safeParse({ ...valid, metric: "OUTRO" }).success).toBe(false);

    expect(parseBiThreshold("RECEITA_MES", "10000,00")).toBe(1000000);
    expect(parseBiThreshold("RECEITA_MES", "R$ 10.000,50")).toBe(1000050);
    expect(parseBiThreshold("RECEITA_MES", "abc")).toBeNull();
    expect(parseBiThreshold("RECEITA_MES", "-10")).toBeNull();
    expect(parseBiThreshold("ORCAMENTOS_PARADOS", "3")).toBe(3);
    expect(parseBiThreshold("ORCAMENTOS_PARADOS", "3,5")).toBeNull();
    expect(parseBiThreshold("ORCAMENTOS_PARADOS", "-1")).toBeNull();
    expect(parseBiThreshold("ESTOQUE_BAIXO", "")).toBeNull();
  });
});
