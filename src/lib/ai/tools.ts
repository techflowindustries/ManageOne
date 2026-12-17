import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { analyzeCompany } from "@/lib/services/insights";
import { formatCurrency, monthKey, toDateKey, zonedDateTimeToUtc } from "@/lib/format";
import { CURRENT_PLAN } from "@/lib/plans";
import {
  describeToolCall,
  evaluateToolCall,
  type AiTenantContext,
  type ToolCallDecision,
  type ToolDenyReason,
  type ToolKind,
  type ToolPreview,
} from "@/lib/ai/registry";

export type ToolRunResult =
  | { ok: true; tool: string; kind: ToolKind; data: unknown }
  | { ok: false; reason: ToolDenyReason; rule: string; message: string };

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

/**
 * Handlers. Cada um recebe a empresa já resolvida da sessão (ctx.companyId).
 * Nenhum handler aceita companyId vindo da entrada do usuário.
 */
const handlers: Record<string, (ctx: AiTenantContext, input: Record<string, unknown>) => Promise<unknown>> = {
  async consultar_resumo_operacional(ctx) {
    const analysis = await analyzeCompany(ctx.companyId);
    const [, , topServices] = await Promise.all([
      Promise.resolve(null),
      Promise.resolve(null),
      db.appointment.groupBy({
        by: ["serviceId"],
        where: {
          companyId: ctx.companyId,
          status: "CONCLUIDO",
          startsAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
        },
        _count: { _all: true },
        orderBy: { _count: { serviceId: "desc" } },
        take: 5,
      }),
    ]);

    const serviceIds = topServices.map((row) => row.serviceId).filter((id): id is string => Boolean(id));
    const services = await db.service.findMany({
      where: { companyId: ctx.companyId, id: { in: serviceIds } },
      select: { id: true, name: true },
    });
    const serviceName = new Map(services.map((service) => [service.id, service.name]));

    return {
      metrics: analysis.metrics,
      insights: analysis.insights.map((insight) => ({
        severidade: insight.severity,
        titulo: insight.title,
        detalhe: insight.description,
        evidencia: insight.evidence,
      })),
      vazio: analysis.isEmpty,
      servicosMaisConcluidos30d: topServices.map((row) => ({
        servico: row.serviceId ? (serviceName.get(row.serviceId) ?? "Serviço removido") : "Sem serviço",
        atendimentos: row._count._all,
      })),
    };
  },

  async consultar_agenda(ctx, input) {
    const dias = typeof input.dias === "number" ? input.dias : 7;
    const rows = await db.appointment.findMany({
      where: {
        companyId: ctx.companyId,
        startsAt: { gte: new Date(), lt: new Date(Date.now() + dias * 86_400_000) },
        status: { in: ["AGENDADO", "CONFIRMADO"] },
      },
      select: { startsAt: true, status: true, title: true, customer: { select: { name: true } } },
      orderBy: { startsAt: "asc" },
      take: 10,
    });

    return rows.map((appointment) => ({
      quando: formatDate(appointment.startsAt),
      cliente: appointment.customer.name,
      servico: appointment.title,
      status: appointment.status,
    }));
  },

  async consultar_orcamentos(ctx) {
    const rows = await db.quote.findMany({
      where: { companyId: ctx.companyId, status: { in: ["ENVIADO", "AGUARDANDO"] } },
      select: { number: true, totalCents: true, validUntil: true, customer: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 8,
    });

    return rows.map((quote) => ({
      numero: quote.number,
      cliente: quote.customer.name,
      total: formatCurrency(quote.totalCents),
      validade: quote.validUntil ? formatDate(quote.validUntil) : null,
    }));
  },

  async consultar_estoque(ctx) {
    const rows = await db.product.findMany({
      where: { companyId: ctx.companyId, active: true, quantity: { lte: db.product.fields.minStock } },
      select: { name: true, quantity: true, minStock: true },
      orderBy: { quantity: "asc" },
      take: 5,
    });

    return rows.map((product) => ({
      produto: product.name,
      saldo: product.quantity,
      minimo: product.minStock,
    }));
  },

  async consultar_clientes(ctx, input) {
    const busca = typeof input.busca === "string" ? input.busca.trim() : "";
    const rows = await db.customer.findMany({
      where: {
        companyId: ctx.companyId,
        ...(busca ? { name: { contains: busca, mode: "insensitive" as const } } : {}),
      },
      select: { name: true, phone: true, email: true, createdAt: true },
      orderBy: { name: "asc" },
      take: 10,
    });

    return rows.map((customer) => ({
      nome: customer.name,
      telefone: customer.phone,
      email: customer.email,
      clienteDesde: toDateKey(customer.createdAt),
    }));
  },

  async consultar_financeiro(ctx, input) {
    const periodo = input.periodo === "mes_anterior" ? "mes_anterior" : "mes";
    const rows = await db.$queryRaw<{ current: bigint | null; previous: bigint | null }[]>`
      SELECT
        COALESCE(SUM(CASE WHEN "startsAt" >= date_trunc('month', now()) THEN "priceCents" ELSE 0 END), 0)::bigint AS current,
        COALESCE(SUM(CASE WHEN "startsAt" >= date_trunc('month', now()) - interval '1 month'
                           AND "startsAt" < date_trunc('month', now()) THEN "priceCents" ELSE 0 END), 0)::bigint AS previous
      FROM "Appointment"
      WHERE "companyId" = ${ctx.companyId} AND status = 'CONCLUIDO'
    `;

    return {
      periodo,
      receitaConcluidaMesCents: Number(rows[0]?.current ?? 0),
      receitaConcluidaMesAnteriorCents: Number(rows[0]?.previous ?? 0),
    };
  },

  async criar_lembrete(ctx, input) {
    const dueDate = typeof input.data === "string" ? input.data : "";
    const reminder = await db.reminder.create({
      data: {
        companyId: ctx.companyId,
        type: (input.tipo as "TAREFA" | "GERAL") ?? "TAREFA",
        title: String(input.titulo),
        description: typeof input.descricao === "string" && input.descricao ? input.descricao : null,
        dueAt: dueDate ? zonedDateTimeToUtc(dueDate, "09:00") : null,
        priority: (input.prioridade as "BAIXA" | "MEDIA" | "ALTA" | "URGENTE") ?? "MEDIA",
        createdById: ctx.userId,
        assignedToId: ctx.userId,
      },
      select: { id: true, title: true, dueAt: true },
    });

    return { id: reminder.id, titulo: reminder.title, venceEm: reminder.dueAt ? formatDate(reminder.dueAt) : null };
  },
};

/**
 * Executa uma ferramenta somente após a allowlist, o vínculo de empresa,
 * a permissão do usuário, a validação dos dados e a confirmação (quando exigida).
 */
export async function runAiTool(
  ctx: AiTenantContext,
  key: string,
  rawInput: unknown = {},
  options: { audit?: boolean } = {},
): Promise<ToolRunResult> {
  const decision = evaluateToolCall(ctx, key, rawInput);
  const shouldAudit = options.audit ?? false;

  if (!decision.ok) {
    if (shouldAudit) {
      await audit({
        companyId: ctx.companyId || null,
        actorUserId: ctx.userId || null,
        action: "ai.tool.denied",
        entity: "AiTool",
        entityId: key.slice(0, 60),
        metadata: { tool: key.slice(0, 60), reason: decision.reason, rule: decision.rule, kind: "denied" },
      });
    }
    return decision;
  }

  const handler = handlers[decision.tool.key];
  if (!handler) {
    // Allowlist sem handler é falha de configuração: falha fechada.
    return {
      ok: false,
      reason: "unknown_tool",
      rule: "handler_ausente",
      message: "Ferramenta indisponível no momento.",
    };
  }

  try {
    const data = await handler(ctx, decision.input);

    if (shouldAudit) {
      await audit({
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "ai.tool.executed",
        entity: "AiTool",
        entityId: decision.tool.key,
        metadata: {
          tool: decision.tool.key,
          kind: decision.tool.kind,
          confirmed: decision.tool.requiresConfirmation ? true : false,
          outcome: "ok",
        },
      });
    }

    return { ok: true, tool: decision.tool.key, kind: decision.tool.kind, data };
  } catch (error) {
    console.error("[ai] falha na ferramenta", decision.tool.key, error);
    if (shouldAudit) {
      await audit({
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "ai.tool.failed",
        entity: "AiTool",
        entityId: decision.tool.key,
        metadata: { tool: decision.tool.key, kind: decision.tool.kind, outcome: "error" },
      });
    }
    return {
      ok: false,
      reason: "invalid_input",
      rule: "execucao",
      message: "Não foi possível concluir a operação agora. Nenhuma alteração foi feita.",
    };
  }
}

/** Prévia de escrita para a interface de confirmação. */
export function previewToolCall(ctx: AiTenantContext, key: string, rawInput: unknown): ToolPreview | null {
  const decision: ToolCallDecision = evaluateToolCall(
    { ...ctx, confirmed: true },
    key,
    rawInput,
  );
  return describeToolCall(decision);
}

export type SnapshotIndicators = {
  appointmentsToday: number;
  confirmedToday: number;
  staleQuotes: number;
  staleQuoteValueCents: number;
  lowStock: number;
  openOrders: number;
  overdueOrders: number;
  receitaConcluidaMesCents: number;
  receitaConcluidaMesAnteriorCents: number;
};

export type AiSnapshot = {
  empresa: { nome: string; segmento: string; fuso: string };
  hoje: string;
  indicadores: SnapshotIndicators;
  orcamentosEmAberto: unknown;
  proximosAgendamentos: unknown;
  servicosMaisConcluidos30d: unknown;
  estoqueBaixo: unknown;
  usoIa: { limiteMensal: number; mensagensNoMes: number; periodo: string };
  insights: unknown;
  vazio: unknown;
};

/**
 * Monta o resumo enviado ao modelo exclusivamente por ferramentas da allowlist.
 * Nenhum SQL do modelo chega aqui: o modelo só vê o resultado deste resumo.
 */
export async function buildSnapshot(ctx: AiTenantContext): Promise<AiSnapshot> {
  const [company, settings, resumo, agenda, orcamentos, estoque, financeiro, usage] = await Promise.all([
    db.company.findUnique({ where: { id: ctx.companyId }, select: { name: true, businessType: true, timezone: true } }),
    db.companySettings.findUnique({ where: { companyId: ctx.companyId }, select: { aiMonthlyLimit: true } }),
    runAiTool(ctx, "consultar_resumo_operacional"),
    runAiTool(ctx, "consultar_agenda", { dias: 7 }),
    runAiTool(ctx, "consultar_orcamentos"),
    runAiTool(ctx, "consultar_estoque"),
    runAiTool(ctx, "consultar_financeiro", { periodo: "mes" }),
    db.aiUsage.findUnique({ where: { companyId_period: { companyId: ctx.companyId, period: monthKey() } } }),
  ]);

  const resumoData = resumo.ok
    ? (resumo.data as {
        metrics: Partial<SnapshotIndicators>;
        insights: unknown;
        vazio: unknown;
        servicosMaisConcluidos30d: unknown;
      })
    : { metrics: {} as Partial<SnapshotIndicators>, insights: [], vazio: true, servicosMaisConcluidos30d: [] };

  const financeiroData = financeiro.ok
    ? (financeiro.data as { receitaConcluidaMesCents: number; receitaConcluidaMesAnteriorCents: number })
    : { receitaConcluidaMesCents: 0, receitaConcluidaMesAnteriorCents: 0 };

  const metrics = resumoData.metrics;

  return {
    empresa: {
      nome: company?.name ?? "",
      segmento: company?.businessType ?? "",
      fuso: company?.timezone ?? "America/Sao_Paulo",
    },
    hoje: toDateKey(new Date()),
    indicadores: {
      appointmentsToday: metrics.appointmentsToday ?? 0,
      confirmedToday: metrics.confirmedToday ?? 0,
      staleQuotes: metrics.staleQuotes ?? 0,
      staleQuoteValueCents: metrics.staleQuoteValueCents ?? 0,
      lowStock: metrics.lowStock ?? 0,
      openOrders: metrics.openOrders ?? 0,
      overdueOrders: metrics.overdueOrders ?? 0,
      receitaConcluidaMesCents: financeiroData.receitaConcluidaMesCents,
      receitaConcluidaMesAnteriorCents: financeiroData.receitaConcluidaMesAnteriorCents,
    },
    orcamentosEmAberto: orcamentos.ok ? orcamentos.data : [],
    proximosAgendamentos: agenda.ok ? agenda.data : [],
    servicosMaisConcluidos30d: resumoData.servicosMaisConcluidos30d,
    estoqueBaixo: estoque.ok ? estoque.data : [],
    usoIa: {
      limiteMensal: settings?.aiMonthlyLimit ?? CURRENT_PLAN.aiMonthlyLimit,
      mensagensNoMes: usage?.messageCount ?? 0,
      periodo: monthKey(),
    },
    insights: resumoData.insights,
    vazio: resumoData.vazio,
  };
}

export { ALLOWED_TOOLS, BLOCKED_OPERATIONS } from "@/lib/ai/registry";
export type { AiTenantContext, ToolDenyReason, ToolKind, ToolPreview } from "@/lib/ai/registry";
