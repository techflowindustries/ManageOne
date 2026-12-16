import "server-only";
import { db } from "@/lib/db";

export type Insight = {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  description: string;
  count: number;
  href: string;
  linkLabel: string;
  evidence: string;
};

export type CompanyAnalysis = {
  generatedAt: Date;
  insights: Insight[];
  metrics: {
    appointmentsToday: number;
    confirmedToday: number;
    noShowLast30: number;
    staleQuotes: number;
    staleQuoteValueCents: number;
    lowStock: number;
    openOrders: number;
    overdueOrders: number;
    inactiveCustomers: number;
    pendingReminders: number;
  };
  isEmpty: boolean;
};

const DAY = 86_400_000;

/**
 * Análise determinística baseada apenas em dados registrados.
 * Não usa modelo de linguagem: os números vêm do banco e são reproduzíveis.
 */
export async function analyzeCompany(companyId: string): Promise<CompanyAnalysis> {
  const now = new Date();
  const todayStart = new Date(now.getTime() - (now.getTime() % DAY));
  const last30 = new Date(now.getTime() - 30 * DAY);
  const staleLimit = new Date(now.getTime() - 5 * DAY);
  const inactiveLimit = new Date(now.getTime() - 30 * DAY);

  const [
    appointmentsToday,
    confirmedToday,
    noShowLast30,
    staleQuotesAgg,
    lowStock,
    lowStockList,
    openOrders,
    overdueOrders,
    inactiveCustomers,
    pendingReminders,
    totalCustomers,
  ] = await Promise.all([
    db.appointment.count({ where: { companyId, startsAt: { gte: todayStart } } }),
    db.appointment.count({ where: { companyId, startsAt: { gte: todayStart }, status: "CONFIRMADO" } }),
    db.appointment.count({ where: { companyId, status: "NAO_COMPARECEU", startsAt: { gte: last30 } } }),
    // Contagem e soma compartilham o mesmo filtro: um único aggregate devolve
    // os dois valores que antes exigiam duas consultas idênticas em escopo.
    db.quote.aggregate({
      where: { companyId, status: { in: ["ENVIADO", "AGUARDANDO"] }, createdAt: { lt: staleLimit } },
      _sum: { totalCents: true },
      _count: { _all: true },
    }),
    db.product.count({ where: { companyId, active: true, quantity: { lte: db.product.fields.minStock } } }),
    db.product.findMany({
      where: { companyId, active: true, quantity: { lte: db.product.fields.minStock } },
      orderBy: { quantity: "asc" },
      take: 3,
      select: { name: true, quantity: true, minStock: true },
    }),
    db.workOrder.count({ where: { companyId, status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] } } }),
    db.workOrder.count({
      where: { companyId, status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] }, dueAt: { lt: now } },
    }),
    db.customer.count({
      where: {
        companyId,
        appointments: { some: {} },
        OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: inactiveLimit } }],
      },
    }),
    db.reminder.count({ where: { companyId, status: "PENDENTE" } }),
    db.customer.count({ where: { companyId } }),
  ]);

  const staleQuotes = staleQuotesAgg._count._all;
  const insights: Insight[] = [];

  if (overdueOrders > 0) {
    insights.push({
      id: "overdue-orders",
      severity: "critical",
      title: `${overdueOrders} ordem${overdueOrders === 1 ? "" : "s"} de serviço atrasada${overdueOrders === 1 ? "" : "s"}`,
      description: "O prazo já passou e o serviço continua em aberto. Revise a prioridade e o responsável.",
      count: overdueOrders,
      href: "/ordens?status=atrasadas",
      linkLabel: "Ver ordens atrasadas",
      evidence: "Ordens com status Aberta, Em andamento ou Aguardando e prazo anterior a hoje.",
    });
  }

  if (staleQuotes > 0) {
    insights.push({
      id: "stale-quotes",
      severity: "warning",
      title: `${staleQuotes} orçamento${staleQuotes === 1 ? "" : "s"} sem atualização há mais de 5 dias`,
      description: "Propostas paradas representam receita indefinida. Vale um retorno ao cliente.",
      count: staleQuotes,
      href: "/orcamentos?status=AGUARDANDO",
      linkLabel: "Revisar propostas",
      evidence: `Soma de ${(staleQuotesAgg._sum.totalCents ?? 0) / 100} em valores pendentes.`,
    });
  }

  if (lowStock > 0) {
    const names = lowStockList.map((product) => `${product.name} (${product.quantity}/${product.minStock})`).join(", ");
    insights.push({
      id: "low-stock",
      severity: lowStock > 3 ? "critical" : "warning",
      title: `${lowStock} produto${lowStock === 1 ? "" : "s"} abaixo do estoque mínimo`,
      description: "Reponha antes de comprometer o atendimento.",
      count: lowStock,
      href: "/estoque?status=baixo",
      linkLabel: "Ver estoque",
      evidence: names ? `Itens: ${names}.` : "Itens com quantidade menor ou igual ao mínimo definido.",
    });
  }

  if (inactiveCustomers > 0) {
    insights.push({
      id: "inactive-customers",
      severity: "info",
      title: `${inactiveCustomers} cliente${inactiveCustomers === 1 ? "" : "s"} sem atendimento recente`,
      description: "Já foram atendidos, mas não retornaram nos últimos 30 dias.",
      count: inactiveCustomers,
      href: "/clientes?segmento=retorno",
      linkLabel: "Ver clientes",
      evidence: "Clientes com pelo menos um atendimento e última interação há mais de 30 dias.",
    });
  }

  if (noShowLast30 > 0) {
    insights.push({
      id: "no-show",
      severity: "warning",
      title: `${noShowLast30} falta${noShowLast30 === 1 ? "" : "s"} nos últimos 30 dias`,
      description: "Confirme os próximos horários com antecedência para reduzir o impacto na agenda.",
      count: noShowLast30,
      href: "/agenda?status=NAO_COMPARECEU",
      linkLabel: "Ver histórico",
      evidence: "Agendamentos marcados como Não compareceu no período.",
    });
  }

  if (pendingReminders > 0) {
    insights.push({
      id: "pending-reminders",
      severity: "info",
      title: `${pendingReminders} lembrete${pendingReminders === 1 ? "" : "s"} pendente${pendingReminders === 1 ? "" : "s"}`,
      description: "Há tarefas e alertas aguardando conclusão na central de lembretes.",
      count: pendingReminders,
      href: "/lembretes",
      linkLabel: "Abrir lembretes",
      evidence: "Lembretes com status Pendente.",
    });
  }

  const severityOrder = { critical: 0, warning: 1, info: 2 } as const;
  insights.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return {
    generatedAt: now,
    insights,
    metrics: {
      appointmentsToday,
      confirmedToday,
      noShowLast30,
      staleQuotes,
      staleQuoteValueCents: staleQuotesAgg._sum.totalCents ?? 0,
      lowStock,
      openOrders,
      overdueOrders,
      inactiveCustomers,
      pendingReminders,
    },
    isEmpty: totalCustomers === 0 && appointmentsToday === 0,
  };
}
