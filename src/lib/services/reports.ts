import "server-only";
import { db } from "@/lib/db";
import type { AppointmentStatus, QuoteStatus, WorkOrderStatus } from "@prisma/client";
import { csvCell as cell, csvDateTime as dateTime, csvMoney as money, STATUS_LABEL } from "@/lib/csv";
import { resolveRange, type ReportRange } from "@/lib/report-range";

export { resolveRange, type ReportRange };

export async function getOperationalReport(
  companyId: string,
  range: ReportRange,
  options: { includeFinance?: boolean; includeCrm?: boolean } = {},
) {
  const completedWhere = {
    companyId,
    status: "CONCLUIDO" as AppointmentStatus,
    startsAt: { gte: range.from, lte: range.to },
  };

  const [
    appointmentTotals,
    noShow,
    completedByService,
    completedByEmployee,
    quoteTotals,
    newCustomers,
    orderTotals,
    revenueByDay,
    financeReceived,
    financePaid,
    crmWon,
  ] = await Promise.all([
      db.appointment.aggregate({ where: completedWhere, _sum: { priceCents: true }, _count: { _all: true } }),
      db.appointment.count({ where: { companyId, status: "NAO_COMPARECEU", startsAt: { gte: range.from, lte: range.to } } }),
      db.appointment.groupBy({
        by: ["serviceId"],
        where: completedWhere,
        _sum: { priceCents: true },
        _count: { _all: true },
        orderBy: { _sum: { priceCents: "desc" } },
        take: 8,
      }),
      db.appointment.groupBy({
        by: ["employeeId"],
        where: { ...completedWhere, employeeId: { not: null } },
        _sum: { priceCents: true },
        _count: { _all: true },
        orderBy: { _sum: { priceCents: "desc" } },
        take: 8,
      }),
      db.quote.aggregate({
        where: { companyId, status: "APROVADO" as QuoteStatus, decidedAt: { gte: range.from, lte: range.to } },
        _sum: { totalCents: true },
        _count: { _all: true },
      }),
      db.customer.count({ where: { companyId, createdAt: { gte: range.from, lte: range.to } } }),
      db.workOrder.aggregate({
        where: { companyId, status: "CONCLUIDA" as WorkOrderStatus, completedAt: { gte: range.from, lte: range.to } },
        _sum: { valueCents: true },
        _count: { _all: true },
      }),
      db.$queryRaw<{ day: string; total: bigint }[]>`
        SELECT to_char("startsAt" AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
               COALESCE(SUM("priceCents"), 0)::bigint AS total
        FROM "Appointment"
        WHERE "companyId" = ${companyId}
          AND status = 'CONCLUIDO'
          AND "startsAt" >= ${range.from}
          AND "startsAt" <= ${range.to}
        GROUP BY day
        ORDER BY day ASC
      `,
      options.includeFinance
        ? db.financialEntry.aggregate({
            where: { companyId, kind: "RECEBER", status: "PAGO", paidAt: { gte: range.from, lte: range.to } },
            _sum: { amountCents: true },
            _count: { _all: true },
          })
        : Promise.resolve(null),
      options.includeFinance
        ? db.financialEntry.aggregate({
            where: { companyId, kind: "PAGAR", status: "PAGO", paidAt: { gte: range.from, lte: range.to } },
            _sum: { amountCents: true },
            _count: { _all: true },
          })
        : Promise.resolve(null),
      options.includeCrm
        ? db.crmOpportunity.aggregate({
            where: { companyId, stage: "GANHO", closedAt: { gte: range.from, lte: range.to } },
            _sum: { valueCents: true },
            _count: { _all: true },
          })
        : Promise.resolve(null),
    ]);

  const serviceIds = completedByService.map((row) => row.serviceId).filter((id): id is string => Boolean(id));
  const employeeIds = completedByEmployee.map((row) => row.employeeId).filter((id): id is string => Boolean(id));

  // Os dois lookups só dependem dos agrupamentos acima; buscá-los em paralelo
  // evita uma ida extra ao banco sem alterar os nomes resolvidos.
  const [services, employees] = await Promise.all([
    db.service.findMany({ where: { companyId, id: { in: serviceIds } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } }),
  ]);
  const serviceName = new Map(services.map((service) => [service.id, service.name]));
  const employeeName = new Map(employees.map((employee) => [employee.id, employee.name]));

  const completedCount = appointmentTotals._count._all;
  const revenueCents = appointmentTotals._sum.priceCents ?? 0;
  const attendanceBase = completedCount + noShow;

  return {
    completedCount,
    revenueCents,
    noShow,
    noShowRate: attendanceBase > 0 ? (noShow / attendanceBase) * 100 : 0,
    ticketCents: completedCount > 0 ? Math.round(revenueCents / completedCount) : 0,
    approvedQuotesCount: quoteTotals._count._all,
    approvedQuotesCents: quoteTotals._sum.totalCents ?? 0,
    newCustomers,
    completedOrdersCount: orderTotals._count._all,
    completedOrdersCents: orderTotals._sum.valueCents ?? 0,
    byService: completedByService.map((row) => ({
      key: row.serviceId ?? "sem-servico",
      name: row.serviceId ? (serviceName.get(row.serviceId) ?? "Serviço removido") : "Sem serviço vinculado",
      count: row._count._all,
      revenueCents: row._sum.priceCents ?? 0,
    })),
    byEmployee: completedByEmployee.map((row) => ({
      key: row.employeeId ?? "sem-funcionario",
      name: row.employeeId ? (employeeName.get(row.employeeId) ?? "Usuário removido") : "Sem responsável",
      count: row._count._all,
      revenueCents: row._sum.priceCents ?? 0,
    })),
    revenueByDay: revenueByDay.map((row) => ({ day: row.day, totalCents: Number(row.total) })),
    finance:
      financeReceived && financePaid
        ? {
            receivedCents: financeReceived._sum.amountCents ?? 0,
            receivedCount: financeReceived._count._all,
            paidCents: financePaid._sum.amountCents ?? 0,
            paidCount: financePaid._count._all,
          }
        : null,
    crm: crmWon
      ? {
          wonCount: crmWon._count._all,
          wonValueCents: crmWon._sum.valueCents ?? 0,
        }
      : null,
  };
}

export type ExportType = "agendamentos" | "clientes" | "orcamentos" | "ordens" | "estoque";

/** Teto de linhas por exportação CSV (evita pico de memória/timeout no servidor). */
export const MAX_EXPORT_ROWS = 20_000;

function capExportRows<T>(rows: T[]): { rows: T[]; truncated: boolean } {
  if (rows.length > MAX_EXPORT_ROWS) {
    return { rows: rows.slice(0, MAX_EXPORT_ROWS), truncated: true };
  }
  return { rows, truncated: false };
}

export async function buildCsv(companyId: string, type: ExportType, range: ReportRange): Promise<string> {
  const lines: string[] = [];
  let truncatedAny = false;

  if (type === "agendamentos") {
    const fetched = await db.appointment.findMany({
      where: { companyId, startsAt: { gte: range.from, lte: range.to } },
      include: { customer: { select: { name: true } }, service: { select: { name: true } }, employee: { select: { name: true } } },
      orderBy: { startsAt: "asc" },
      take: MAX_EXPORT_ROWS + 1,
    });
    const { rows, truncated } = capExportRows(fetched);
    truncatedAny = truncatedAny || truncated;
    lines.push(["Data", "Cliente", "Serviço", "Funcionário", "Status", "Valor (R$)"].map(cell).join(";"));
    for (const row of rows) {
      lines.push(
        [
          cell(dateTime(row.startsAt)),
          cell(row.customer.name),
          cell(row.service?.name ?? row.title),
          cell(row.employee?.name ?? ""),
          cell(STATUS_LABEL[row.status] ?? row.status),
          cell(money(row.priceCents)),
        ].join(";"),
      );
    }
  }

  if (type === "clientes") {
    const fetched = await db.customer.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      include: { _count: { select: { appointments: true, quotes: true, workOrders: true } } },
      take: MAX_EXPORT_ROWS + 1,
    });
    const { rows, truncated } = capExportRows(fetched);
    truncatedAny = truncatedAny || truncated;
    lines.push(
      ["Nome", "Telefone", "E-mail", "Opt-in", "Último contato", "Agendamentos", "Orçamentos", "Ordens", "Cadastrado em"].map(cell).join(";"),
    );
    for (const row of rows) {
      lines.push(
        [
          cell(row.name),
          cell(row.phone ?? ""),
          cell(row.email ?? ""),
          cell(row.marketingOptIn ? "Sim" : "Não"),
          cell(dateTime(row.lastInteractionAt)),
          cell(row._count.appointments),
          cell(row._count.quotes),
          cell(row._count.workOrders),
          cell(dateTime(row.createdAt)),
        ].join(";"),
      );
    }
  }

  if (type === "orcamentos") {
    const fetched = await db.quote.findMany({
      where: { companyId, createdAt: { gte: range.from, lte: range.to } },
      include: { customer: { select: { name: true } }, _count: { select: { items: true } } },
      orderBy: { number: "desc" },
      take: MAX_EXPORT_ROWS + 1,
    });
    const { rows, truncated } = capExportRows(fetched);
    truncatedAny = truncatedAny || truncated;
    lines.push(["Número", "Cliente", "Itens", "Status", "Subtotal (R$)", "Desconto (R$)", "Total (R$)", "Criado em", "Validade"].map(cell).join(";"));
    for (const row of rows) {
      lines.push(
        [
          cell(String(row.number).padStart(4, "0")),
          cell(row.customer.name),
          cell(row._count.items),
          cell(STATUS_LABEL[row.status] ?? row.status),
          cell(money(row.subtotalCents)),
          cell(money(row.discountCents)),
          cell(money(row.totalCents)),
          cell(dateTime(row.createdAt)),
          cell(dateTime(row.validUntil)),
        ].join(";"),
      );
    }
  }

  if (type === "ordens") {
    const fetched = await db.workOrder.findMany({
      where: { companyId, openedAt: { gte: range.from, lte: range.to } },
      include: { customer: { select: { name: true } }, assignee: { select: { name: true } } },
      orderBy: { number: "desc" },
      take: MAX_EXPORT_ROWS + 1,
    });
    const { rows, truncated } = capExportRows(fetched);
    truncatedAny = truncatedAny || truncated;
    lines.push(["Número", "Cliente", "Responsável", "Prioridade", "Status", "Valor (R$)", "Aberta em", "Prazo", "Concluída em"].map(cell).join(";"));
    for (const row of rows) {
      lines.push(
        [
          cell(String(row.number).padStart(4, "0")),
          cell(row.customer.name),
          cell(row.assignee?.name ?? ""),
          cell(row.priority),
          cell(STATUS_LABEL[row.status] ?? row.status),
          cell(money(row.valueCents)),
          cell(dateTime(row.openedAt)),
          cell(dateTime(row.dueAt)),
          cell(dateTime(row.completedAt)),
        ].join(";"),
      );
    }
  }

  if (type === "estoque") {
    const fetched = await db.stockMovement.findMany({
      where: { companyId, createdAt: { gte: range.from, lte: range.to } },
      include: { product: { select: { name: true, code: true } }, user: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: MAX_EXPORT_ROWS + 1,
    });
    const { rows, truncated } = capExportRows(fetched);
    truncatedAny = truncatedAny || truncated;
    lines.push(["Data", "Produto", "Código", "Tipo", "Quantidade", "Saldo anterior", "Novo saldo", "Motivo", "Usuário"].map(cell).join(";"));
    for (const row of rows) {
      lines.push(
        [
          cell(dateTime(row.createdAt)),
          cell(row.product.name),
          cell(row.product.code ?? ""),
          cell(STATUS_LABEL[row.type] ?? row.type),
          cell(row.quantity),
          cell(row.previousQuantity),
          cell(row.newQuantity),
          cell(row.reason),
          cell(row.user.name),
        ].join(";"),
      );
    }
  }

  if (truncatedAny) {
    lines.push(`"Exportação limitada às primeiras ${MAX_EXPORT_ROWS.toLocaleString("pt-BR")} linhas. Reduza o período para exportar o restante."`);
  }

  return `\uFEFF${lines.join("\r\n")}`;
}

export const EXPORT_TITLE: Record<ExportType, string> = {
  agendamentos: "agendamentos",
  clientes: "clientes",
  orcamentos: "orcamentos",
  ordens: "ordens",
  estoque: "movimentacoes-estoque",
};
