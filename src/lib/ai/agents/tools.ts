import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { formatCurrency, monthKey, toDateKey, zonedDateTimeToUtc } from "@/lib/format";
import { analyzeCompany } from "@/lib/services/insights";
import { getOperationalReport } from "@/lib/services/reports";
import type { AiTenantContext } from "@/lib/ai/registry";
import { IntelligenceToolRegistry } from "@/lib/ai/core/tool-registry";

/**
 * Ferramentas reais somente leitura dos Agentes Especializados (Etapa 2).
 *
 * Regras estruturais:
 * - 100% somente leitura (`allowDataMutations: false`, `mutatesData: false`).
 * - Toda consulta usa exclusivamente `ctx.companyId` vindo da sessão autenticada.
 * - Nenhuma ferramenta aceita `companyId` nos parâmetros (`z.strictObject`).
 * - Todas as consultas possuem limites explícitos (`take`) e retornam período,
 *   origem dos dados, timestamp e limitações reais do módulo.
 */

export type StructuredToolPayload<TData = Record<string, unknown>> = {
  source: string;
  period: string;
  queriedAt: string;
  data: TData;
  limitations: string[];
};

const periodDaysSchema = z.strictObject({
  days: z.number().int().min(1).max(90).optional(),
});

const listLimitSchema = z.strictObject({
  limit: z.number().int().min(1).max(20).optional(),
  days: z.number().int().min(1).max(90).optional(),
});

const emptySchema = z.strictObject({});

const ALL_ROLES = ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"] as const;
const MANAGER_ROLES = ["PROPRIETARIO", "ADMINISTRADOR"] as const;

function resolvePeriodRange(daysInput?: number) {
  const days = daysInput ?? 30;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const label = `Últimos ${days} dias (${toDateKey(from)} a ${toDateKey(to)})`;
  return { days, from, to, label };
}

function monthRangeUtc(offset = 0) {
  const now = new Date();
  const key = monthKey(now);
  const [year, month] = key.split("-").map(Number);
  const start = new Date(Date.UTC(year!, (month ?? 1) - 1 + offset, 1));
  const end = new Date(Date.UTC(year!, (month ?? 1) + offset, 1));
  return {
    start: new Date(start.getTime() - 3 * 3_600_000),
    end,
    label: `${year}-${String(((month ?? 1) - 1 + offset + 12) % 12 + 1).padStart(2, "0")}`,
  };
}

function pctChange(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function createSpecializedToolRegistry(): IntelligenceToolRegistry {
  // Etapa 2: mutação de dados bloqueada estruturalmente.
  const registry = new IntelligenceToolRegistry({ allowDataMutations: false });

  // 1. Resumo financeiro (receitas registradas + avaliação de estoque)
  registry.register({
    id: "get_financial_summary",
    name: "Resumo Financeiro Operacional",
    description:
      "Consulta receitas registradas de agendamentos concluídos, orçamentos aprovados e ordens de serviço concluídas no período, além da avaliação de custo/venda do estoque.",
    parametersSchema: periodDaysSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "RELATORIOS" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { days, from, to, label } = resolvePeriodRange(input.days);
      const report = await getOperationalReport(ctx.companyId, { from, to, label, preset: String(days) });

      const [pendingQuotesAgg, products] = await Promise.all([
        db.quote.aggregate({
          where: { companyId: ctx.companyId, status: { in: ["ENVIADO", "AGUARDANDO"] } },
          _sum: { totalCents: true, discountCents: true },
          _count: { _all: true },
        }),
        db.product.findMany({
          where: { companyId: ctx.companyId, active: true },
          select: { quantity: true, costCents: true, priceCents: true },
          take: 500,
        }),
      ]);

      const inventoryCostCents = products.reduce(
        (acc, p) => acc + Math.max(0, p.quantity) * p.costCents,
        0,
      );
      const inventoryRetailCents = products.reduce(
        (acc, p) => acc + Math.max(0, p.quantity) * p.priceCents,
        0,
      );
      const totalRecordedRevenueCents =
        report.revenueCents + report.approvedQuotesCents + report.completedOrdersCents;

      return {
        source: "ManageOne (Relatórios Operacionais, Agendamentos, Orçamentos, Ordens e Estoque)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          receitaAgendamentosConcluidos: formatCurrency(report.revenueCents),
          receitaAgendamentosCents: report.revenueCents,
          agendamentosConcluidos: report.completedCount,
          ticketMedioAgendamentos: formatCurrency(report.ticketCents),
          orcamentosAprovadosQtd: report.approvedQuotesCount,
          orcamentosAprovadosValor: formatCurrency(report.approvedQuotesCents),
          orcamentosPendentesQtd: pendingQuotesAgg._count._all,
          orcamentosPendentesValor: formatCurrency(pendingQuotesAgg._sum.totalCents ?? 0),
          ordensConcluidasQtd: report.completedOrdersCount,
          ordensConcluidasValor: formatCurrency(report.completedOrdersCents),
          somaReceitasRegistradas: formatCurrency(totalRecordedRevenueCents),
          valorEstoqueCusto: formatCurrency(inventoryCostCents),
          valorEstoqueVenda: formatCurrency(inventoryRetailCents),
          margemBrutaEstimadaEstoquePct:
            inventoryRetailCents > 0
              ? Number(
                  (((inventoryRetailCents - inventoryCostCents) / inventoryRetailCents) * 100).toFixed(1),
                )
              : null,
        },
        limitations: [
          "O ManageOne registra receitas operacionais (agendamentos concluídos, orçamentos aprovados e ordens concluídas) e custo unitário de produtos, mas não possui módulos separados de contas a pagar, contas a receber, despesas fixas ou saldo bancário.",
          "Não somar orçamentos aprovados com agendamentos/ordens como se fossem necessariamente recebimentos bancários distintos sem confirmar se houve sobreposição operacional.",
        ],
      };
    },
  });

  // 2. Comparação entre período atual e anterior (mês atual vs mês anterior)
  registry.register({
    id: "get_period_comparison",
    name: "Comparação entre Períodos",
    description:
      "Compara receitas de agendamentos concluídos, orçamentos aprovados, ordens concluídas e novos clientes entre o mês atual e o mês anterior.",
    parametersSchema: emptySchema,
    requiredPermissions: { roles: ALL_ROLES, module: "RELATORIOS" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext): Promise<StructuredToolPayload> => {
      const current = monthRangeUtc(0);
      const previous = monthRangeUtc(-1);

      const [currAppt, prevAppt, currQuote, prevQuote, currOrder, prevOrder, currCust, prevCust] =
        await Promise.all([
          db.appointment.aggregate({
            where: { companyId: ctx.companyId, status: "CONCLUIDO", startsAt: { gte: current.start, lt: current.end } },
            _sum: { priceCents: true },
            _count: { _all: true },
          }),
          db.appointment.aggregate({
            where: { companyId: ctx.companyId, status: "CONCLUIDO", startsAt: { gte: previous.start, lt: previous.end } },
            _sum: { priceCents: true },
            _count: { _all: true },
          }),
          db.quote.aggregate({
            where: { companyId: ctx.companyId, status: "APROVADO", decidedAt: { gte: current.start, lt: current.end } },
            _sum: { totalCents: true, discountCents: true },
            _count: { _all: true },
          }),
          db.quote.aggregate({
            where: { companyId: ctx.companyId, status: "APROVADO", decidedAt: { gte: previous.start, lt: previous.end } },
            _sum: { totalCents: true, discountCents: true },
            _count: { _all: true },
          }),
          db.workOrder.aggregate({
            where: { companyId: ctx.companyId, status: "CONCLUIDA", completedAt: { gte: current.start, lt: current.end } },
            _sum: { valueCents: true },
            _count: { _all: true },
          }),
          db.workOrder.aggregate({
            where: { companyId: ctx.companyId, status: "CONCLUIDA", completedAt: { gte: previous.start, lt: previous.end } },
            _sum: { valueCents: true },
            _count: { _all: true },
          }),
          db.customer.count({
            where: { companyId: ctx.companyId, createdAt: { gte: current.start, lt: current.end } },
          }),
          db.customer.count({
            where: { companyId: ctx.companyId, createdAt: { gte: previous.start, lt: previous.end } },
          }),
        ]);

      const currApptCents = currAppt._sum.priceCents ?? 0;
      const prevApptCents = prevAppt._sum.priceCents ?? 0;
      const currQuoteCents = currQuote._sum.totalCents ?? 0;
      const prevQuoteCents = prevQuote._sum.totalCents ?? 0;
      const currOrderCents = currOrder._sum.valueCents ?? 0;
      const prevOrderCents = prevOrder._sum.valueCents ?? 0;

      return {
        source: "ManageOne (Agendamentos, Orçamentos, Ordens de Serviço e Clientes)",
        period: `${current.label} (mês atual em andamento) vs ${previous.label} (mês anterior completo)`,
        queriedAt: new Date().toISOString(),
        data: {
          mesAtual: {
            periodo: current.label,
            agendamentosConcluidos: currAppt._count._all,
            receitaAgendamentos: formatCurrency(currApptCents),
            orcamentosAprovados: currQuote._count._all,
            valorOrcamentosAprovados: formatCurrency(currQuoteCents),
            descontosConcedidosOrcamentos: formatCurrency(currQuote._sum.discountCents ?? 0),
            ordensConcluidas: currOrder._count._all,
            valorOrdensConcluidas: formatCurrency(currOrderCents),
            novosClientes: currCust,
          },
          mesAnterior: {
            periodo: previous.label,
            agendamentosConcluidos: prevAppt._count._all,
            receitaAgendamentos: formatCurrency(prevApptCents),
            orcamentosAprovados: prevQuote._count._all,
            valorOrcamentosAprovados: formatCurrency(prevQuoteCents),
            descontosConcedidosOrcamentos: formatCurrency(prevQuote._sum.discountCents ?? 0),
            ordensConcluidas: prevOrder._count._all,
            valorOrdensConcluidas: formatCurrency(prevOrderCents),
            novosClientes: prevCust,
          },
          variacoesPct: {
            receitaAgendamentosPct: pctChange(currApptCents, prevApptCents),
            orcamentosAprovadosPct: pctChange(currQuoteCents, prevQuoteCents),
            ordensConcluidasPct: pctChange(currOrderCents, prevOrderCents),
            novosClientesPct: pctChange(currCust, prevCust),
          },
        },
        limitations: [
          "O mês atual ainda pode estar em andamento; considere a proporcionalidade de dias decorridos ao comparar com o mês anterior fechado.",
        ],
      };
    },
  });

  // 3. Resumo comercial e funil de orçamentos (Vendas)
  registry.register({
    id: "get_sales_summary",
    name: "Resumo Comercial e Funil de Orçamentos",
    description:
      "Analisa volume de orçamentos por status, taxa de conversão, descontos aplicados, ticket médio e receita por atendente/serviço.",
    parametersSchema: periodDaysSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "ORCAMENTOS" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { days, from, to, label } = resolvePeriodRange(input.days);
      const [byStatus, discountAgg, report] = await Promise.all([
        db.quote.groupBy({
          by: ["status"],
          where: { companyId: ctx.companyId, createdAt: { gte: from, lte: to } },
          _count: { _all: true },
          _sum: { totalCents: true },
        }),
        db.quote.aggregate({
          where: { companyId: ctx.companyId, status: "APROVADO", decidedAt: { gte: from, lte: to } },
          _sum: { subtotalCents: true, discountCents: true, totalCents: true },
          _count: { _all: true },
        }),
        getOperationalReport(ctx.companyId, { from, to, label, preset: String(days) }),
      ]);

      const statusMap = new Map(byStatus.map((row) => [row.status, row]));
      const approvedCount = statusMap.get("APROVADO")?._count._all ?? 0;
      const refusedCount = statusMap.get("RECUSADO")?._count._all ?? 0;
      const expiredCount = statusMap.get("EXPIRADO")?._count._all ?? 0;
      const decidedTotal = approvedCount + refusedCount + expiredCount;
      const conversionRatePct =
        decidedTotal > 0 ? Number(((approvedCount / decidedTotal) * 100).toFixed(1)) : null;

      const approvedSubtotal = discountAgg._sum.subtotalCents ?? 0;
      const approvedDiscounts = discountAgg._sum.discountCents ?? 0;
      const approvedTotal = discountAgg._sum.totalCents ?? 0;
      const avgQuoteTicketCents =
        discountAgg._count._all > 0 ? Math.round(approvedTotal / discountAgg._count._all) : 0;

      return {
        source: "ManageOne (Orçamentos e Relatório Operacional)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          funilOrcamentos: byStatus.map((row) => ({
            status: row.status,
            quantidade: row._count._all,
            valor: formatCurrency(row._sum.totalCents ?? 0),
          })),
          taxaConversaoOrcamentosPct: conversionRatePct,
          ticketMedioOrcamentoAprovado: formatCurrency(avgQuoteTicketCents),
          descontosAprovados: formatCurrency(approvedDiscounts),
          taxaMediaDescontoPct:
            approvedSubtotal > 0 ? Number(((approvedDiscounts / approvedSubtotal) * 100).toFixed(1)) : 0,
          ticketMedioAgendamento: formatCurrency(report.ticketCents),
          desempenhoPorResponsavel: report.byEmployee.slice(0, 6).map((e) => ({
            nome: e.name,
            atendimentosConcluidos: e.count,
            receita: formatCurrency(e.revenueCents),
          })),
        },
        limitations: [
          "Não há tabela separada de metas comerciais cadastradas no sistema; a análise usa orçamentos, descontos e atendimentos concluídos.",
        ],
      };
    },
  });

  // 4. Serviços mais vendidos e itens de orçamento em destaque
  registry.register({
    id: "get_top_services_and_quotes",
    name: "Serviços e Propostas de Maior Desempenho",
    description:
      "Lista os serviços mais concluídos no período e os orçamentos em aberto de maior valor.",
    parametersSchema: listLimitSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "AGENDA" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { days, from, to, label } = resolvePeriodRange(input.days);
      const limit = Math.min(15, input.limit ?? 8);
      const [report, openQuotes] = await Promise.all([
        getOperationalReport(ctx.companyId, { from, to, label, preset: String(days) }),
        db.quote.findMany({
          where: { companyId: ctx.companyId, status: { in: ["ENVIADO", "AGUARDANDO"] } },
          orderBy: { totalCents: "desc" },
          take: limit,
          select: {
            number: true,
            status: true,
            totalCents: true,
            discountCents: true,
            createdAt: true,
            customer: { select: { name: true } },
          },
        }),
      ]);

      return {
        source: "ManageOne (Serviços, Agendamentos e Orçamentos)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          servicosMaisConcluidos: report.byService.slice(0, limit).map((s) => ({
            servico: s.name,
            quantidade: s.count,
            receita: formatCurrency(s.revenueCents),
          })),
          orcamentosEmAbertoMaiorValor: openQuotes.map((q) => ({
            numero: q.number,
            cliente: q.customer.name,
            status: q.status,
            valor: formatCurrency(q.totalCents),
            desconto: formatCurrency(q.discountCents),
            criadoEm: toDateKey(q.createdAt),
          })),
        },
        limitations: [
          "O ranking de serviços considera agendamentos com status CONCLUIDO no período.",
        ],
      };
    },
  });

  // 5. Resumo geral de estoque
  registry.register({
    id: "get_inventory_summary",
    name: "Resumo Geral de Estoque",
    description:
      "Retorna totais de produtos ativos, itens em estoque baixo/zerado, valor imobilizado (custo e venda) e produtos sem movimentação recente.",
    parametersSchema: periodDaysSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "ESTOQUE" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { from, label } = resolvePeriodRange(input.days);
      const [products, recentMovedIds] = await Promise.all([
        db.product.findMany({
          where: { companyId: ctx.companyId, active: true },
          select: {
            id: true,
            name: true,
            quantity: true,
            minStock: true,
            costCents: true,
            priceCents: true,
            supplier: true,
          },
          take: 500,
        }),
        db.stockMovement.groupBy({
          by: ["productId"],
          where: { companyId: ctx.companyId, createdAt: { gte: from } },
          _count: { _all: true },
        }),
      ]);

      const movedSet = new Set(recentMovedIds.map((r) => r.productId));
      const lowStock = products.filter((p) => p.quantity <= p.minStock);
      const outOfStock = products.filter((p) => p.quantity <= 0);
      const stagnant = products
        .filter((p) => p.quantity > 0 && !movedSet.has(p.id))
        .slice(0, 10)
        .map((p) => ({
          nome: p.name,
          quantidade: p.quantity,
          valorCusto: formatCurrency(p.quantity * p.costCents),
        }));

      const totalUnits = products.reduce((acc, p) => acc + Math.max(0, p.quantity), 0);
      const totalCostCents = products.reduce((acc, p) => acc + Math.max(0, p.quantity) * p.costCents, 0);
      const totalRetailCents = products.reduce((acc, p) => acc + Math.max(0, p.quantity) * p.priceCents, 0);

      return {
        source: "ManageOne (Módulo de Estoque e Movimentações)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          produtosAtivos: products.length,
          unidadesTotais: totalUnits,
          produtosEstoqueBaixo: lowStock.length,
          produtosZerados: outOfStock.length,
          valorTotalCusto: formatCurrency(totalCostCents),
          valorTotalVenda: formatCurrency(totalRetailCents),
          produtosSemMovimentacaoNoPeriodo: stagnant.length,
          amostraProdutosParados: stagnant,
        },
        limitations: [
          "Considere até 500 produtos ativos na agregação. Não gera pedidos de compra automaticamente nesta etapa.",
        ],
      };
    },
  });

  // 6. Produtos com estoque baixo / risco de ruptura
  registry.register({
    id: "get_low_stock_products",
    name: "Produtos com Estoque Baixo ou Zerado",
    description:
      "Lista produtos ativos cuja quantidade atual é menor ou igual ao estoque mínimo definido, ordenados por criticidade.",
    parametersSchema: listLimitSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "ESTOQUE" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const limit = Math.min(20, input.limit ?? 15);
      const items = await db.product.findMany({
        where: { companyId: ctx.companyId, active: true, quantity: { lte: db.product.fields.minStock } },
        orderBy: [{ quantity: "asc" }, { name: "asc" }],
        take: limit,
        select: {
          name: true,
          code: true,
          quantity: true,
          minStock: true,
          costCents: true,
          priceCents: true,
          supplier: true,
        },
      });

      return {
        source: "ManageOne (Produtos em Estoque)",
        period: `Posição atual em ${toDateKey(new Date())}`,
        queriedAt: new Date().toISOString(),
        data: {
          totalListados: items.length,
          produtos: items.map((p) => ({
            nome: p.name,
            codigo: p.code ?? null,
            quantidadeAtual: p.quantity,
            estoqueMinimo: p.minStock,
            deficitReposicaoSugerido: Math.max(0, p.minStock - p.quantity),
            custoUnitario: formatCurrency(p.costCents),
            fornecedor: p.supplier ?? "Não informado",
          })),
        },
        limitations: [
          "Reposição sugerida baseia-se apenas no estoque mínimo cadastrado; não cria pedido de compra.",
        ],
      };
    },
  });

  // 7. Movimentações recentes de estoque (entradas, saídas, ajustes)
  registry.register({
    id: "get_stock_movements",
    name: "Movimentações de Estoque",
    description:
      "Resumo agregado de entradas, saídas e ajustes de estoque no período, além dos produtos com maior volume de saída.",
    parametersSchema: listLimitSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "ESTOQUE" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { from, to, label } = resolvePeriodRange(input.days);
      const limit = Math.min(15, input.limit ?? 10);

      const [byType, topOut] = await Promise.all([
        db.stockMovement.groupBy({
          by: ["type"],
          where: { companyId: ctx.companyId, createdAt: { gte: from, lte: to } },
          _count: { _all: true },
          _sum: { quantity: true },
        }),
        db.stockMovement.groupBy({
          by: ["productId"],
          where: { companyId: ctx.companyId, type: "SAIDA", createdAt: { gte: from, lte: to } },
          _sum: { quantity: true },
          _count: { _all: true },
          orderBy: { _sum: { quantity: "desc" } },
          take: limit,
        }),
      ]);

      const productIds = topOut.map((row) => row.productId);
      const products = productIds.length
        ? await db.product.findMany({
            where: { companyId: ctx.companyId, id: { in: productIds } },
            select: { id: true, name: true, quantity: true, minStock: true },
          })
        : [];
      const productMap = new Map(products.map((p) => [p.id, p]));

      return {
        source: "ManageOne (Movimentações de Estoque)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          resumoPorTipo: byType.map((row) => ({
            tipo: row.type,
            movimentacoes: row._count._all,
            unidades: row._sum.quantity ?? 0,
          })),
          maiorGiroSaida: topOut.map((row) => {
            const p = productMap.get(row.productId);
            return {
              produto: p?.name ?? "Produto removido",
              unidadesSaida: row._sum.quantity ?? 0,
              ocorrencias: row._count._all,
              saldoAtual: p?.quantity ?? null,
              estoqueMinimo: p?.minStock ?? null,
            };
          }),
        },
        limitations: [
          "Giro calculado a partir de movimentações registradas do tipo SAIDA no período selecionado.",
        ],
      };
    },
  });

  // 8. Resumo de clientes e relacionamento (CRM)
  registry.register({
    id: "get_customer_summary",
    name: "Resumo da Base de Clientes",
    description:
      "Total de clientes cadastrados, novos clientes no período, clientes com opt-in de marketing e base de clientes ativos vs inativos.",
    parametersSchema: periodDaysSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "CLIENTES" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { from, to, label } = resolvePeriodRange(input.days);
      const inactiveThreshold = new Date(Date.now() - 30 * 86_400_000);

      const [total, newInPeriod, marketingOptIn, withAppointments, inactiveCount] = await Promise.all([
        db.customer.count({ where: { companyId: ctx.companyId } }),
        db.customer.count({ where: { companyId: ctx.companyId, createdAt: { gte: from, lte: to } } }),
        db.customer.count({ where: { companyId: ctx.companyId, marketingOptIn: true } }),
        db.customer.count({ where: { companyId: ctx.companyId, appointments: { some: {} } } }),
        db.customer.count({
          where: {
            companyId: ctx.companyId,
            appointments: { some: {} },
            OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: inactiveThreshold } }],
          },
        }),
      ]);

      return {
        source: "ManageOne (Módulo de Clientes)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          totalClientes: total,
          novosClientesNoPeriodo: newInPeriod,
          clientesComAgendamento: withAppointments,
          clientesInativosHaMaisDe30Dias: inactiveCount,
          clientesComOptInMarketing: marketingOptIn,
        },
        limitations: [
          "Por privacidade, dados pessoais completos (e-mail/telefone) não são expostos em massa nas respostas da IA.",
        ],
      };
    },
  });

  // 9. Clientes inativos para retenção
  registry.register({
    id: "get_inactive_customers",
    name: "Clientes Inativos para Retenção",
    description:
      "Lista clientes com histórico anterior que estão sem interação há mais de 30 dias (sem expor dados pessoais sensíveis).",
    parametersSchema: listLimitSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "CLIENTES" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const days = input.days ?? 30;
      const limit = Math.min(15, input.limit ?? 10);
      const threshold = new Date(Date.now() - days * 86_400_000);

      const customers = await db.customer.findMany({
        where: {
          companyId: ctx.companyId,
          appointments: { some: {} },
          OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: threshold } }],
        },
        orderBy: [{ lastInteractionAt: "asc" }],
        take: limit,
        select: {
          name: true,
          lastInteractionAt: true,
          marketingOptIn: true,
          _count: { select: { appointments: true, quotes: true, workOrders: true } },
        },
      });

      return {
        source: "ManageOne (Clientes e Histórico de Interações)",
        period: `Sem interação há mais de ${days} dias`,
        queriedAt: new Date().toISOString(),
        data: {
          totalListados: customers.length,
          clientes: customers.map((c) => ({
            nome: c.name,
            ultimaInteracao: c.lastInteractionAt ? toDateKey(c.lastInteractionAt) : "Sem data registrada",
            optInMarketing: c.marketingOptIn,
            agendamentos: c._count.appointments,
            orcamentos: c._count.quotes,
            ordensServico: c._count.workOrders,
          })),
        },
        limitations: [
          "Contatos individuais (telefone/e-mail) são omitidos por proteção de dados pessoais; acesse o módulo Clientes para contato autorizado.",
        ],
      };
    },
  });

  // 10. Melhores clientes por histórico de agendamentos/orçamentos/ordens
  registry.register({
    id: "get_top_customers",
    name: "Clientes Mais Recorrentes",
    description:
      "Identifica clientes com maior volume de agendamentos concluídos e receita acumulada no período.",
    parametersSchema: listLimitSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "CLIENTES" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { from, to, label } = resolvePeriodRange(input.days ?? 90);
      const limit = Math.min(10, input.limit ?? 8);

      const grouped = await db.appointment.groupBy({
        by: ["customerId"],
        where: { companyId: ctx.companyId, status: "CONCLUIDO", startsAt: { gte: from, lte: to } },
        _count: { _all: true },
        _sum: { priceCents: true },
        orderBy: { _sum: { priceCents: "desc" } },
        take: limit,
      });

      const ids = grouped.map((g) => g.customerId);
      const names = ids.length
        ? await db.customer.findMany({
            where: { companyId: ctx.companyId, id: { in: ids } },
            select: { id: true, name: true },
          })
        : [];
      const nameMap = new Map(names.map((c) => [c.id, c.name]));

      return {
        source: "ManageOne (Clientes e Agendamentos Concluídos)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          clientesDestaque: grouped.map((row) => ({
            nome: nameMap.get(row.customerId) ?? "Cliente",
            atendimentosConcluidos: row._count._all,
            receitaRegistrada: formatCurrency(row._sum.priceCents ?? 0),
          })),
        },
        limitations: [
          "Ranking baseado em agendamentos com status CONCLUIDO no período.",
        ],
      };
    },
  });

  // 11. Resumo de atendimento e agenda operacional
  registry.register({
    id: "get_service_desk_summary",
    name: "Resumo de Atendimento e Agenda",
    description:
      "Consulta agendamentos do dia, taxa de confirmação, faltas (no-show) recentes e lembretes de atendimento pendentes.",
    parametersSchema: periodDaysSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "AGENDA" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { from, to, label } = resolvePeriodRange(input.days);
      const todayKey = toDateKey(new Date());
      const dayStart = zonedDateTimeToUtc(todayKey, "00:00");
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);

      const [todayGroups, periodGroups, pendingReminders] = await Promise.all([
        db.appointment.groupBy({
          by: ["status"],
          where: { companyId: ctx.companyId, startsAt: { gte: dayStart, lt: dayEnd } },
          _count: { _all: true },
        }),
        db.appointment.groupBy({
          by: ["status"],
          where: { companyId: ctx.companyId, startsAt: { gte: from, lte: to } },
          _count: { _all: true },
        }),
        db.reminder.findMany({
          where: { companyId: ctx.companyId, status: "PENDENTE" },
          orderBy: [{ priority: "desc" }, { dueAt: "asc" }],
          take: 8,
          select: { title: true, type: true, priority: true, dueAt: true },
        }),
      ]);

      return {
        source: "ManageOne (Agenda e Lembretes)",
        period: `Hoje (${todayKey}) e ${label}`,
        queriedAt: new Date().toISOString(),
        data: {
          agendaHojePorStatus: todayGroups.map((g) => ({ status: g.status, quantidade: g._count._all })),
          agendaPeriodoPorStatus: periodGroups.map((g) => ({ status: g.status, quantidade: g._count._all })),
          lembretesPendentes: pendingReminders.map((r) => ({
            titulo: r.title,
            tipo: r.type,
            prioridade: r.priority,
            vencimento: r.dueAt ? toDateKey(r.dueAt) : null,
          })),
        },
        limitations: [
          "Não há integração automática de envio via WhatsApp nesta etapa; o agente pode apenas analisar atendimentos e sugerir respostas para envio manual.",
        ],
      };
    },
  });

  // 12. Ordens de serviço pendentes, atrasadas e gargalos operacionais
  registry.register({
    id: "get_operational_summary",
    name: "Resumo Operacional e Ordens de Serviço",
    description:
      "Analisa ordens de serviço abertas, em andamento, aguardando e atrasadas, além de distribuição por prioridade e tarefas pendentes.",
    parametersSchema: listLimitSchema,
    requiredPermissions: { roles: ALL_ROLES, module: "ORDENS" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const now = new Date();
      const limit = Math.min(15, input.limit ?? 10);

      const [byStatus, overdueOrders, pendingReminders] = await Promise.all([
        db.workOrder.groupBy({
          by: ["status"],
          where: { companyId: ctx.companyId },
          _count: { _all: true },
          _sum: { valueCents: true },
        }),
        db.workOrder.findMany({
          where: {
            companyId: ctx.companyId,
            status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] },
            dueAt: { lt: now },
          },
          orderBy: [{ priority: "desc" }, { dueAt: "asc" }],
          take: limit,
          select: {
            number: true,
            description: true,
            status: true,
            priority: true,
            dueAt: true,
            valueCents: true,
            customer: { select: { name: true } },
            assignee: { select: { name: true } },
          },
        }),
        db.reminder.count({
          where: { companyId: ctx.companyId, status: "PENDENTE", dueAt: { lt: now } },
        }),
      ]);

      return {
        source: "ManageOne (Ordens de Serviço e Lembretes)",
        period: `Posição operacional em ${toDateKey(now)}`,
        queriedAt: now.toISOString(),
        data: {
          ordensPorStatus: byStatus.map((row) => ({
            status: row.status,
            quantidade: row._count._all,
            valor: formatCurrency(row._sum.valueCents ?? 0),
          })),
          ordensAtrasadasQtd: overdueOrders.length,
          ordensAtrasadas: overdueOrders.map((o) => ({
            numero: o.number,
            cliente: o.customer.name,
            responsavel: o.assignee?.name ?? "Não atribuído",
            status: o.status,
            prioridade: o.priority,
            prazo: o.dueAt ? toDateKey(o.dueAt) : null,
            valor: formatCurrency(o.valueCents),
          })),
          lembretesAtrasados: pendingReminders,
        },
        limitations: [
          "Lista limitada às 15 ordens atrasadas mais prioritárias.",
        ],
      };
    },
  });

  // 13. Fornecedores e oportunidades de reposição (Compras)
  registry.register({
    id: "get_supplier_summary",
    name: "Resumo de Fornecedores Cadastrados nos Produtos",
    description:
      "Agrupa produtos ativos por fornecedor informado, destacando concentração, custo médio e itens abaixo do estoque mínimo.",
    parametersSchema: emptySchema,
    requiredPermissions: { roles: ALL_ROLES, module: "ESTOQUE" },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext): Promise<StructuredToolPayload> => {
      const products = await db.product.findMany({
        where: { companyId: ctx.companyId, active: true },
        select: { name: true, supplier: true, quantity: true, minStock: true, costCents: true },
        take: 500,
      });

      const bySupplier = new Map<
        string,
        { produtos: number; estoqueBaixo: number; valorCustoCents: number }
      >();

      for (const p of products) {
        const key = p.supplier?.trim() || "Sem fornecedor informado";
        const entry = bySupplier.get(key) ?? { produtos: 0, estoqueBaixo: 0, valorCustoCents: 0 };
        entry.produtos += 1;
        if (p.quantity <= p.minStock) entry.estoqueBaixo += 1;
        entry.valorCustoCents += Math.max(0, p.quantity) * p.costCents;
        bySupplier.set(key, entry);
      }

      const ranked = Array.from(bySupplier.entries())
        .map(([fornecedor, stats]) => ({
          fornecedor,
          produtos: stats.produtos,
          itensEstoqueBaixo: stats.estoqueBaixo,
          valorEmEstoqueCusto: formatCurrency(stats.valorCustoCents),
        }))
        .sort((a, b) => b.produtos - a.produtos)
        .slice(0, 15);

      return {
        source: "ManageOne (Cadastro de Produtos — campo Fornecedor)",
        period: `Posição atual em ${toDateKey(new Date())}`,
        queriedAt: new Date().toISOString(),
        data: {
          totalProdutosAnalisados: products.length,
          fornecedoresDistintos: bySupplier.size,
          resumoPorFornecedor: ranked,
        },
        limitations: [
          "O ManageOne ainda não possui tabela separada de pedidos de compra ou cadastro detalhado de fornecedores; os dados vêm do campo `supplier` e custo unitário dos produtos.",
          "Nenhum pedido de compra é criado automaticamente nesta etapa.",
        ],
      };
    },
  });

  // 14. Equipe e distribuição operacional de trabalho (RH — restrito a gestores)
  registry.register({
    id: "get_team_workload_summary",
    name: "Distribuição Operacional da Equipe",
    description:
      "Consulta quantidade de membros ativos por perfil e distribuição operacional de agendamentos e ordens de serviço em aberto.",
    parametersSchema: periodDaysSchema,
    requiredPermissions: { roles: MANAGER_ROLES, module: null },
    riskLevel: "medium",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext, input): Promise<StructuredToolPayload> => {
      const { from, to, label } = resolvePeriodRange(input.days);
      const [memberships, apptsByEmployee, ordersByAssignee] = await Promise.all([
        db.membership.findMany({
          where: { companyId: ctx.companyId, active: true },
          select: {
            userId: true,
            role: true,
            jobTitle: true,
            user: { select: { name: true } },
          },
          take: 50,
        }),
        db.appointment.groupBy({
          by: ["employeeId"],
          where: { companyId: ctx.companyId, startsAt: { gte: from, lte: to }, employeeId: { not: null } },
          _count: { _all: true },
        }),
        db.workOrder.groupBy({
          by: ["assigneeId"],
          where: {
            companyId: ctx.companyId,
            status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] },
            assigneeId: { not: null },
          },
          _count: { _all: true },
        }),
      ]);

      const apptMap = new Map(apptsByEmployee.map((r) => [r.employeeId, r._count._all]));
      const orderMap = new Map(ordersByAssignee.map((r) => [r.assigneeId, r._count._all]));

      return {
        source: "ManageOne (Equipe/Memberships, Agenda e Ordens de Serviço)",
        period: label,
        queriedAt: new Date().toISOString(),
        data: {
          membrosAtivos: memberships.length,
          distribuicao: memberships.map((m) => ({
            nome: m.user.name,
            perfil: m.role,
            cargo: m.jobTitle ?? null,
            agendamentosNoPeriodo: apptMap.get(m.userId) ?? 0,
            ordensEmAberto: orderMap.get(m.userId) ?? 0,
          })),
        },
        limitations: [
          "Não existem dados de folha salarial, ponto eletrônico ou avaliações disciplinares no ManageOne. Nenhuma decisão de RH é tomada automaticamente.",
        ],
      };
    },
  });

  // 15. Visão geral executiva e KPIs da empresa + diagnóstico de módulos (Gestão & Suporte)
  registry.register({
    id: "get_company_overview",
    name: "Visão Executiva e KPIs da Empresa",
    description:
      "Consolida indicadores determinísticos da empresa, insights críticos/alertas e módulos ativos.",
    parametersSchema: emptySchema,
    requiredPermissions: { roles: ALL_ROLES, module: null },
    riskLevel: "low",
    requiresApproval: false,
    mutatesData: false,
    enabled: true,
    execute: async (ctx: AiTenantContext): Promise<StructuredToolPayload> => {
      const [company, analysis] = await Promise.all([
        db.company.findUnique({
          where: { id: ctx.companyId },
          select: {
            name: true,
            businessType: true,
            timezone: true,
            modules: { select: { key: true, enabled: true } },
          },
        }),
        analyzeCompany(ctx.companyId),
      ]);

      return {
        source: "ManageOne (Motor de Análise Determinística e Configurações da Empresa)",
        period: `Posição atual em ${toDateKey(analysis.generatedAt)}`,
        queriedAt: analysis.generatedAt.toISOString(),
        data: {
          empresa: company?.name ?? "Empresa",
          segmento: company?.businessType ?? null,
          modulosAtivos: (company?.modules ?? []).filter((m) => m.enabled).map((m) => m.key),
          modulosDesativados: (company?.modules ?? []).filter((m) => !m.enabled).map((m) => m.key),
          indicadores: {
            agendamentosHoje: analysis.metrics.appointmentsToday,
            confirmadosHoje: analysis.metrics.confirmedToday,
            faltasUltimos30Dias: analysis.metrics.noShowLast30,
            orcamentosParadosMaisDe5Dias: analysis.metrics.staleQuotes,
            valorOrcamentosParados: formatCurrency(analysis.metrics.staleQuoteValueCents),
            produtosEstoqueBaixo: analysis.metrics.lowStock,
            ordensEmAberto: analysis.metrics.openOrders,
            ordensAtrasadas: analysis.metrics.overdueOrders,
            clientesInativos30d: analysis.metrics.inactiveCustomers,
            lembretesPendentes: analysis.metrics.pendingReminders,
          },
          alertasPrioritarios: analysis.insights.slice(0, 6).map((i) => ({
            severidade: i.severity,
            titulo: i.title,
            evidencia: i.evidence,
          })),
          baseVazia: analysis.isEmpty,
        },
        limitations: [
          "Indicadores calculados exclusivamente sobre registros da empresa ativa no ManageOne.",
        ],
      };
    },
  });

  return registry;
}

export const specializedToolRegistry = createSpecializedToolRegistry();
