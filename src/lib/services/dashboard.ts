import "server-only";
import { db } from "@/lib/db";
import { monthKey, toDateKey, zonedDateTimeToUtc } from "@/lib/format";

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;

const OPEN_ORDER = ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] as const;

function monthRange(offset = 0) {
  const now = new Date();
  const key = monthKey(now);
  const [year, month] = key.split("-").map(Number);
  const start = new Date(Date.UTC(year!, (month ?? 1) - 1 + offset, 1));
  const end = new Date(Date.UTC(year!, (month ?? 1) + offset, 1));
  return { start: new Date(start.getTime() - 3 * 3_600_000), end };
}

export async function getDashboardData(
  companyId: string,
  options: { includeFinance?: boolean; includeCrm?: boolean } = {},
) {
  const todayKey = toDateKey(new Date());
  const dayStart = zonedDateTimeToUtc(todayKey, "00:00");
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const month = monthRange(0);
  const previous = monthRange(-1);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000);
  const returnThreshold = new Date(Date.now() - 30 * 86_400_000);

  const [
    todayAppointments,
    todayStats,
    pendingQuotes,
    pendingQuoteAggregate,
    lowStockProducts,
    openOrders,
    overdueOrdersCount,
    reminders,
    customersToReturn,
    monthRevenue,
    previousRevenue,
    quoteRevenue,
    orderRevenue,
    quoteRevenuePrev,
    orderRevenuePrev,
    statusGroups,
    recentActivity,
    revenueSeries,
    counts,
    aiUsage,
    financeReceivable,
    financePayable,
    financeOverdue,
    crmOpen,
  ] = await Promise.all([
    db.appointment.findMany({
      where: { companyId, startsAt: { gte: dayStart, lt: dayEnd } },
      include: { customer: { select: { id: true, name: true, phone: true } }, service: { select: { name: true } }, employee: { select: { name: true } } },
      orderBy: { startsAt: "asc" },
      take: 8,
    }),
    db.appointment.groupBy({
      by: ["status"],
      where: { companyId, startsAt: { gte: dayStart, lt: dayEnd } },
      _count: { _all: true },
    }),
    db.quote.findMany({
      where: { companyId, status: { in: ["ENVIADO", "AGUARDANDO"] } },
      include: { customer: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 5,
    }),
    db.quote.aggregate({
      where: { companyId, status: { in: ["ENVIADO", "AGUARDANDO"] } },
      _sum: { totalCents: true },
      _count: { _all: true },
    }),
    db.product.findMany({
      where: { companyId, active: true, quantity: { lte: db.product.fields.minStock } },
      orderBy: { quantity: "asc" },
      take: 5,
    }),
    db.workOrder.findMany({
      where: { companyId, status: { in: [...OPEN_ORDER] } },
      include: { customer: { select: { name: true } }, assignee: { select: { name: true } } },
      orderBy: [{ priority: "desc" }, { dueAt: "asc" }],
      take: 5,
    }),
    db.workOrder.count({
      where: { companyId, status: { in: [...OPEN_ORDER] }, dueAt: { lt: new Date() } },
    }),
    db.reminder.findMany({
      where: { companyId, status: "PENDENTE" },
      orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
      take: 5,
    }),
    db.customer.findMany({
      where: {
        companyId,
        appointments: { some: {} },
        OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: returnThreshold } }],
      },
      include: { _count: { select: { appointments: true } } },
      orderBy: [{ lastInteractionAt: "asc" }],
      take: 5,
    }),
    db.appointment.aggregate({
      where: { companyId, status: "CONCLUIDO", startsAt: { gte: month.start, lt: month.end } },
      _sum: { priceCents: true },
    }),
    db.appointment.aggregate({
      where: { companyId, status: "CONCLUIDO", startsAt: { gte: previous.start, lt: previous.end } },
      _sum: { priceCents: true },
    }),
    db.quote.aggregate({
      where: { companyId, status: "APROVADO", decidedAt: { gte: month.start, lt: month.end } },
      _sum: { totalCents: true },
    }),
    db.workOrder.aggregate({
      where: { companyId, status: "CONCLUIDA", completedAt: { gte: month.start, lt: month.end } },
      _sum: { valueCents: true },
    }),
    db.quote.aggregate({
      where: { companyId, status: "APROVADO", decidedAt: { gte: previous.start, lt: previous.end } },
      _sum: { totalCents: true },
    }),
    db.workOrder.aggregate({
      where: { companyId, status: "CONCLUIDA", completedAt: { gte: previous.start, lt: previous.end } },
      _sum: { valueCents: true },
    }),
    db.appointment.groupBy({
      by: ["status"],
      where: { companyId, startsAt: { gte: thirtyDaysAgo } },
      _count: { _all: true },
    }),
    db.auditLog.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { actor: { select: { name: true } } },
    }),
    monthlyRevenueSeries(companyId),
    db.$transaction([
      db.customer.count({ where: { companyId } }),
      db.service.count({ where: { companyId, active: true } }),
      db.product.count({ where: { companyId, active: true } }),
      db.appointment.count({ where: { companyId } }),
    ]),
    db.aiUsage.findUnique({ where: { companyId_period: { companyId, period: monthKey() } } }),
    options.includeFinance
      ? db.financialEntry.aggregate({
          where: { companyId, kind: "RECEBER", status: "PENDENTE" },
          _sum: { amountCents: true },
        })
      : Promise.resolve(null),
    options.includeFinance
      ? db.financialEntry.aggregate({
          where: { companyId, kind: "PAGAR", status: "PENDENTE" },
          _sum: { amountCents: true },
        })
      : Promise.resolve(null),
    options.includeFinance
      ? db.financialEntry.aggregate({
          where: { companyId, status: "PENDENTE", dueDate: { lt: dayStart } },
          _sum: { amountCents: true },
          _count: { _all: true },
        })
      : Promise.resolve(null),
    options.includeCrm
      ? db.crmOpportunity.aggregate({
          where: { companyId, stage: { notIn: ["GANHO", "PERDIDO"] } },
          _sum: { valueCents: true },
          _count: { _all: true },
        })
      : Promise.resolve(null),
  ]);

  const todayByStatus = Object.fromEntries(todayStats.map((row) => [row.status, row._count._all])) as Record<string, number>;
  const last30 = Object.fromEntries(statusGroups.map((row) => [row.status, row._count._all])) as Record<string, number>;

  const totalRecords = counts[0]! + counts[1]! + counts[2]! + counts[3]!;

  return {
    todayKey,
    todayAppointments,
    todayByStatus,
    pendingQuotes,
    pendingQuoteTotal: pendingQuoteAggregate._sum.totalCents ?? 0,
    pendingQuoteCount: pendingQuoteAggregate._count._all,
    lowStockProducts,
    lowStockCount: lowStockProducts.length,
    openOrders,
    overdueOrdersCount,
    reminders,
    customersToReturn,
    revenue: {
      current: (monthRevenue._sum.priceCents ?? 0) + (quoteRevenue._sum.totalCents ?? 0) + (orderRevenue._sum.valueCents ?? 0),
      previous:
        (previousRevenue._sum.priceCents ?? 0) +
        (quoteRevenuePrev._sum.totalCents ?? 0) +
        (orderRevenuePrev._sum.valueCents ?? 0),
    },
    monthlyRevenue: revenueSeries,
    appointmentsLast30: {
      total: Object.values(last30).reduce((sum, value) => sum + value, 0),
      byStatus: last30,
    },
    recentActivity,
    counts: {
      customers: counts[0]!,
      services: counts[1]!,
      products: counts[2]!,
      appointments: counts[3]!,
      totalRecords,
    },
    aiUsage: aiUsage?.messageCount ?? 0,
    finance: financeReceivable && financePayable && financeOverdue
      ? {
          receivableCents: financeReceivable._sum.amountCents ?? 0,
          payableCents: financePayable._sum.amountCents ?? 0,
          overdueCents: financeOverdue._sum.amountCents ?? 0,
          overdueCount: financeOverdue._count._all,
        }
      : null,
    crm: crmOpen
      ? {
          openCount: crmOpen._count._all,
          openValueCents: crmOpen._sum.valueCents ?? 0,
        }
      : null,
  };
}

async function monthlyRevenueSeries(companyId: string) {
  const start = monthRange(-5).start;

  const rows = await db.$queryRaw<{ month: string; total: bigint | number }[]>`
    SELECT to_char((ts AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') AS month, SUM(amount) AS total
    FROM (
      SELECT "startsAt" AS ts, "priceCents" AS amount
      FROM "Appointment" WHERE "companyId" = ${companyId} AND status = 'CONCLUIDO' AND "startsAt" >= ${start}
      UNION ALL
      SELECT COALESCE("decidedAt", "updatedAt") AS ts, "totalCents" AS amount
      FROM "Quote" WHERE "companyId" = ${companyId} AND status = 'APROVADO' AND COALESCE("decidedAt", "updatedAt") >= ${start}
      UNION ALL
      SELECT COALESCE("completedAt", "updatedAt") AS ts, "valueCents" AS amount
      FROM "WorkOrder" WHERE "companyId" = ${companyId} AND status = 'CONCLUIDA' AND COALESCE("completedAt", "updatedAt") >= ${start}
    ) AS movimentos
    GROUP BY 1
    ORDER BY 1
  `;

  const map = new Map(rows.map((row) => [row.month, Number(row.total)]));
  const series: { key: string; label: string; cents: number }[] = [];

  for (let offset = -5; offset <= 0; offset += 1) {
    const { start: monthStart } = monthRange(offset);
    const key = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
    }).format(monthStart);
    const label = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", month: "short" })
      .format(monthStart)
      .replace(".", "");
    series.push({ key, label, cents: map.get(key) ?? 0 });
  }

  return series;
}
