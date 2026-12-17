import "server-only";
import { db } from "@/lib/db";
import { monthKey } from "@/lib/format";
import { resolveRange } from "@/lib/report-range";
import { getOperationalReport } from "@/lib/services/reports";
import { analyzeCompany } from "@/lib/services/insights";
import {
  addMonthsToKey,
  buildBiCopilot,
  buildBiInsights,
  buildBiNarrative,
  fillMonthlyHistory,
  forecastRevenue,
  type BiFinanceMetrics,
  type BiForecast,
  type BiMetrics,
  type BiSnapshot,
} from "./analytics";

export const BI_HISTORY_MONTHS = 6;

export type BiSnapshotOptions = {
  includeFinance?: boolean;
  includeCrm?: boolean;
};

type HistoryRow = { period: string; total: bigint | number; count: bigint | number };

/**
 * Monta o snapshot de BI a partir de dados reais da empresa.
 * Todas as consultas usam o `companyId` recebido (nunca do navegador).
 * Módulos opcionais só são consultados quando liberados para a empresa.
 */
export async function getBiSnapshot(
  companyId: string,
  presetRaw: string | undefined,
  options: BiSnapshotOptions = {},
  now: Date = new Date(),
): Promise<BiSnapshot> {
  const range = resolveRange(presetRaw, now);
  const includeFinance = Boolean(options.includeFinance);
  const includeCrm = Boolean(options.includeCrm);
  const endPeriod = monthKey(now);
  const historyStartKey = addMonthsToKey(endPeriod, -(BI_HISTORY_MONTHS - 1));
  const historyStart = new Date(`${historyStartKey}-01T00:00:00-03:00`);

  const [
    report,
    analysis,
    historyRows,
    receivableOpen,
    payableOpen,
    overdueAgg,
    crmOpen,
  ] = await Promise.all([
    getOperationalReport(companyId, range, { includeFinance, includeCrm }),
    analyzeCompany(companyId),
    db.$queryRaw<HistoryRow[]>`
      SELECT to_char("startsAt" AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS period,
             COALESCE(SUM("priceCents"), 0)::bigint AS total,
             COUNT(*)::bigint AS count
      FROM "Appointment"
      WHERE "companyId" = ${companyId}
        AND status = 'CONCLUIDO'
        AND "startsAt" >= ${historyStart}
        AND "startsAt" <= ${now}
      GROUP BY period
      ORDER BY period ASC
    `,
    includeFinance
      ? db.financialEntry.aggregate({
          where: { companyId, kind: "RECEBER", status: "PENDENTE" },
          _sum: { amountCents: true },
        })
      : Promise.resolve(null),
    includeFinance
      ? db.financialEntry.aggregate({
          where: { companyId, kind: "PAGAR", status: "PENDENTE" },
          _sum: { amountCents: true },
        })
      : Promise.resolve(null),
    includeFinance
      ? db.financialEntry.aggregate({
          where: { companyId, status: "PENDENTE", dueDate: { lt: now } },
          _sum: { amountCents: true },
          _count: { _all: true },
        })
      : Promise.resolve(null),
    includeCrm
      ? db.crmOpportunity.aggregate({
          where: { companyId, stage: { notIn: ["GANHO", "PERDIDO"] } },
          _sum: { valueCents: true },
          _count: { _all: true },
        })
      : Promise.resolve(null),
  ]);

  const historyRowsMapped = historyRows.map((row) => ({
    period: row.period,
    revenueCents: Number(row.total ?? 0),
    completedCount: Number(row.count ?? 0),
  }));
  const history = fillMonthlyHistory(endPeriod, BI_HISTORY_MONTHS, historyRowsMapped);
  const forecast: BiForecast = forecastRevenue(history, 3);

  const finance: BiFinanceMetrics | null =
    includeFinance && receivableOpen && payableOpen && overdueAgg
      ? {
          receivableOpenCents: receivableOpen._sum.amountCents ?? 0,
          payableOpenCents: payableOpen._sum.amountCents ?? 0,
          overdueCount: overdueAgg._count._all,
          overdueCents: overdueAgg._sum.amountCents ?? 0,
          receivedCents: report.finance?.receivedCents ?? 0,
          paidCents: report.finance?.paidCents ?? 0,
        }
      : null;

  const crm = includeCrm && crmOpen
    ? {
        openCount: crmOpen._count._all,
        openValueCents: crmOpen._sum.valueCents ?? 0,
        wonCount: report.crm?.wonCount ?? 0,
        wonValueCents: report.crm?.wonValueCents ?? 0,
      }
    : null;

  const metrics: BiMetrics = {
    revenueCents: report.revenueCents,
    completedCount: report.completedCount,
    ticketCents: report.ticketCents,
    noShowCount: report.noShow,
    noShowRate: report.noShowRate,
    staleQuotes: analysis.metrics.staleQuotes,
    staleQuoteValueCents: analysis.metrics.staleQuoteValueCents,
    lowStock: analysis.metrics.lowStock,
    openOrders: analysis.metrics.openOrders,
    overdueOrders: analysis.metrics.overdueOrders,
    inactiveCustomers: analysis.metrics.inactiveCustomers,
    newCustomers: report.newCustomers,
    approvedQuotesCount: report.approvedQuotesCount,
    approvedQuotesCents: report.approvedQuotesCents,
    finance,
    crm,
  };

  const insights = buildBiInsights(metrics, forecast);
  const copilot = buildBiCopilot(metrics, forecast);
  const narrative = buildBiNarrative(metrics, forecast, insights);

  return {
    generatedAt: now.toISOString(),
    range: {
      preset: range.preset,
      label: range.label,
      from: range.from.toISOString(),
      to: range.to.toISOString(),
    },
    metrics,
    history,
    forecast,
    insights,
    copilot,
    narrative,
  };
}

export async function createBiReport(params: {
  companyId: string;
  userId: string;
  title: string;
  preset: string;
  options: BiSnapshotOptions;
}) {
  const snapshot = await getBiSnapshot(params.companyId, params.preset, params.options);
  const from = new Date(snapshot.range.from);
  const to = new Date(snapshot.range.to);

  return db.biReport.create({
    data: {
      companyId: params.companyId,
      title: params.title,
      preset: snapshot.range.preset,
      periodFrom: from,
      periodTo: to,
      narrative: snapshot.narrative,
      highlights: snapshot.insights as unknown as object,
      snapshot: snapshot as unknown as object,
      createdById: params.userId,
    },
    select: { id: true, title: true, createdAt: true },
  });
}
