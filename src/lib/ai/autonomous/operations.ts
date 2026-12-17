import "server-only";
import { z } from "zod";
import type { Priority, QuoteStatus, ReminderType, WorkOrderStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { formatCurrency, toDateKey } from "@/lib/format";
import { analyzeCompany } from "@/lib/services/insights";
import { notifyCompany, upsertReminder } from "@/lib/services/notifications";
import { specializedToolRegistry } from "@/lib/ai/agents/tools";
import type { AiRole } from "@/lib/ai/registry";
import type { SpecializedAgentId } from "@/lib/ai/agents/types";
import { isForbiddenAutonomousOperation } from "@/lib/ai/autonomous/policy";
import type {
  AutonomousOperationPublicMeta,
  AutonomousRiskLevel,
  OperationCategory,
  OperationExecutionContext,
  OperationExecutionOutcome,
  OperationImpactPreview,
} from "@/lib/ai/autonomous/types";

/**
 * OperationRegistry — Registro central de operações reais do Manage One (Etapa 3).
 *
 * Regras estruturais:
 * - Toda operação é validada por schema Zod estrito (`z.strictObject`), sem aceitar `companyId`.
 * - Nenhuma operação fictícia é apresentada como disponível.
 * - Integrações externas não configuradas (ex.: WhatsApp) são explicitamente marcadas `available: false`.
 * - Operações proibidas (Categoria D) nunca podem ser registradas.
 */

export type AutonomousOperationDefinition<TInput extends Record<string, unknown> = Record<string, unknown>> = {
  id: string;
  name: string;
  description: string;
  moduleKey: string | null;
  category: OperationCategory;
  authorizedAgents: readonly SpecializedAgentId[];
  requiredRoles: readonly AiRole[];
  riskLevel: AutonomousRiskLevel;
  defaultRequiresApproval: boolean;
  supportsAutoExecution: boolean;
  reversible: boolean;
  idempotent: boolean;
  available: boolean;
  unavailableReason?: string;
  parametersSchema: z.ZodType<TInput>;
  previewImpact: (input: TInput) => OperationImpactPreview;
  execute: (
    ctx: OperationExecutionContext,
    input: TInput,
  ) => Promise<OperationExecutionOutcome>;
};

const ALL_ROLES: readonly AiRole[] = ["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"];
const MANAGER_ROLES: readonly AiRole[] = ["PROPRIETARIO", "ADMINISTRADOR"];

const READ_TOOL_BINDINGS: Array<{
  operationId: string;
  toolId: string;
  name: string;
  description: string;
  moduleKey: string | null;
  agents: readonly SpecializedAgentId[];
  roles?: readonly AiRole[];
}> = [
  {
    operationId: "analyze_company_overview",
    toolId: "get_company_overview",
    name: "Consultar Visão Geral da Empresa",
    description: "Coleta KPIs reais e alertas críticos atuais da empresa.",
    moduleKey: null,
    agents: ["gestao", "suporte", "fiscal"],
  },
  {
    operationId: "query_financial_summary",
    toolId: "get_financial_summary",
    name: "Consultar Resumo Financeiro",
    description: "Consulta receitas operacionais registradas e avaliação de estoque.",
    moduleKey: "RELATORIOS",
    agents: ["financeiro", "gestao", "fiscal"],
  },
  {
    operationId: "query_sales_summary",
    toolId: "get_sales_summary",
    name: "Consultar Desempenho Comercial",
    description: "Consulta funil de orçamentos, conversão, descontos e ticket médio.",
    moduleKey: "ORCAMENTOS",
    agents: ["vendas", "gestao"],
  },
  {
    operationId: "query_low_stock",
    toolId: "get_low_stock_products",
    name: "Verificar Produtos com Estoque Baixo",
    description: "Identifica produtos ativos com quantidade igual ou abaixo do mínimo.",
    moduleKey: "ESTOQUE",
    agents: ["estoque", "compras", "gestao"],
  },
  {
    operationId: "query_inactive_customers",
    toolId: "get_inactive_customers",
    name: "Identificar Clientes Inativos",
    description: "Lista clientes com histórico que estão sem interação há mais de 30 dias.",
    moduleKey: "CLIENTES",
    agents: ["clientes", "marketing", "gestao"],
  },
  {
    operationId: "query_operational_summary",
    toolId: "get_operational_summary",
    name: "Consultar Ordens de Serviço e Atrasos",
    description: "Verifica ordens abertas, atrasadas e gargalos operacionais.",
    moduleKey: "ORDENS",
    agents: ["operacoes", "gestao"],
  },
  {
    operationId: "query_service_desk",
    toolId: "get_service_desk_summary",
    name: "Consultar Agenda e Pendências de Atendimento",
    description: "Analisa agendamentos do dia, faltas recentes e lembretes pendentes.",
    moduleKey: "AGENDA",
    agents: ["atendimento", "operacoes", "gestao"],
  },
  {
    operationId: "query_supplier_summary",
    toolId: "get_supplier_summary",
    name: "Consultar Fornecedores Cadastrados",
    description: "Agrupa produtos por fornecedor e destaca necessidade de reposição.",
    moduleKey: "ESTOQUE",
    agents: ["compras", "estoque", "gestao"],
  },
  {
    operationId: "query_team_workload",
    toolId: "get_team_workload_summary",
    name: "Consultar Carga Operacional da Equipe",
    description: "Consulta distribuição de agendamentos e ordens por membro ativo.",
    moduleKey: null,
    agents: ["rh", "gestao"],
    roles: MANAGER_ROLES,
  },
];

export class OperationRegistry {
  private readonly operations = new Map<string, AutonomousOperationDefinition>();

  register<TInput extends Record<string, unknown>>(
    def: AutonomousOperationDefinition<TInput>,
  ): void {
    if (isForbiddenAutonomousOperation(def.id)) {
      throw new Error(`Operação proibida não pode ser registrada: ${def.id}`);
    }
    this.operations.set(def.id, def as unknown as AutonomousOperationDefinition);
  }

  get(operationId: string): AutonomousOperationDefinition | null {
    return this.operations.get(operationId) ?? null;
  }

  listPublicMeta(): AutonomousOperationPublicMeta[] {
    return Array.from(this.operations.values()).map((op) => ({
      id: op.id,
      name: op.name,
      description: op.description,
      moduleKey: op.moduleKey,
      category: op.category,
      authorizedAgents: op.authorizedAgents,
      requiredRoles: op.requiredRoles,
      riskLevel: op.riskLevel,
      defaultRequiresApproval: op.defaultRequiresApproval,
      supportsAutoExecution: op.supportsAutoExecution,
      reversible: op.reversible,
      idempotent: op.idempotent,
      available: op.available,
      unavailableReason: op.unavailableReason,
    }));
  }
}

export function createDefaultOperationRegistry(): OperationRegistry {
  const registry = new OperationRegistry();

  // =========================================================================
  // CATEGORIA A — Operações reais de consulta (reutilizando Etapa 2)
  // =========================================================================
  for (const binding of READ_TOOL_BINDINGS) {
    registry.register({
      id: binding.operationId,
      name: binding.name,
      description: binding.description,
      moduleKey: binding.moduleKey,
      category: "READ",
      authorizedAgents: binding.agents,
      requiredRoles: binding.roles ?? ALL_ROLES,
      riskLevel: "LOW",
      defaultRequiresApproval: false,
      supportsAutoExecution: true,
      reversible: true,
      idempotent: true,
      available: true,
      parametersSchema: z.strictObject({
        days: z.number().int().min(1).max(90).optional(),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      previewImpact: () => ({
        changesSummary: ["Somente consulta: nenhum dado será alterado."],
        estimatedImpact: "Leitura instantânea dos indicadores reais da empresa.",
        risks: [],
      }),
      execute: async (ctx, input) => {
        const result = await specializedToolRegistry.execute(ctx.tenant, binding.toolId, input);
        if (!result.ok) {
          return {
            ok: false,
            summary: `Não foi possível consultar ${binding.name}.`,
            errorMessage: result.message,
          };
        }
        return {
          ok: true,
          summary: `${binding.name} concluída com dados reais.`,
          data: result.data as Record<string, unknown>,
          reversible: true,
        };
      },
    });
  }

  // =========================================================================
  // CATEGORIA B — Operações internas de baixo risco
  // =========================================================================
  registry.register({
    id: "create_internal_reminder",
    name: "Criar Lembrete / Tarefa Interna",
    description:
      "Cria um lembrete idempotente na rotina da empresa (`Reminder`) para acompanhamento pela equipe.",
    moduleKey: null,
    category: "INTERNAL_LOW_RISK",
    authorizedAgents: ["gestao", "vendas", "estoque", "clientes", "atendimento", "operacoes", "compras", "rh", "marketing", "fiscal", "suporte"],
    requiredRoles: ALL_ROLES,
    riskLevel: "LOW",
    defaultRequiresApproval: false,
    supportsAutoExecution: true,
    reversible: true,
    idempotent: true,
    available: true,
    parametersSchema: z.strictObject({
      title: z.string().trim().min(3).max(120),
      description: z.string().trim().max(400).optional(),
      priority: z.enum(["BAIXA", "MEDIA", "ALTA", "URGENTE"]).optional(),
      type: z.enum(["TAREFA", "GERAL", "ESTOQUE", "ORCAMENTO", "RETORNO_CLIENTE", "ORDEM_ATRASADA"]).optional(),
      dueInDays: z.number().int().min(0).max(60).optional(),
    }),
    previewImpact: (input) => ({
      changesSummary: [`Criar lembrete interno: "${input.title}" (prioridade ${input.priority ?? "MEDIA"}).`],
      estimatedImpact: "Adiciona 1 item à aba Lembretes da empresa.",
      risks: ["Baixo risco: lembrete interno pode ser concluído ou cancelado manualmente."],
      quantity: 1,
    }),
    execute: async (ctx, input) => {
      const dueAt =
        input.dueInDays !== undefined
          ? new Date(Date.now() + input.dueInDays * 86_400_000)
          : new Date(Date.now() + 86_400_000);
      const sourceKey = `autonomous:${ctx.idempotencyKey}`;
      const created = await upsertReminder({
        companyId: ctx.tenant.companyId,
        sourceKey,
        type: (input.type ?? "TAREFA") as ReminderType,
        title: input.title,
        description: input.description ?? `Criado via Operações Autônomas (ref ${ctx.correlationId.slice(0, 8)}).`,
        dueAt,
        priority: (input.priority ?? "MEDIA") as Priority,
        relatedType: "AutonomousTask",
        relatedId: ctx.taskId,
        createdById: ctx.tenant.userId,
      });

      return {
        ok: true,
        summary: created
          ? `Lembrete interno "${input.title}" criado com sucesso.`
          : `Lembrete interno "${input.title}" já existia (idempotência preservada).`,
        data: { created, sourceKey, dueAt: dueAt.toISOString() },
        nextState: { reminderTitle: input.title, sourceKey, priority: input.priority ?? "MEDIA" },
        reversible: true,
      };
    },
  });

  registry.register({
    id: "add_customer_internal_note",
    name: "Adicionar Anotação Interna em Cliente",
    description:
      "Acrescenta uma anotação datada ao campo interno de observações de um cliente da empresa sem apagar notas anteriores.",
    moduleKey: "CLIENTES",
    category: "INTERNAL_LOW_RISK",
    authorizedAgents: ["clientes", "atendimento", "vendas", "marketing", "gestao"],
    requiredRoles: ALL_ROLES,
    riskLevel: "LOW",
    defaultRequiresApproval: false,
    supportsAutoExecution: true,
    reversible: true,
    idempotent: true,
    available: true,
    parametersSchema: z.strictObject({
      customerId: z.string().trim().min(3).max(80),
      note: z.string().trim().min(3).max(400),
    }),
    previewImpact: (input) => ({
      changesSummary: [`Acrescentar nota interna no cliente ${input.customerId}: "${input.note.slice(0, 80)}"`],
      estimatedImpact: "Atualiza apenas o campo interno de observações do cliente.",
      risks: ["Baixo risco: notas anteriores são preservadas integralmente."],
      quantity: 1,
    }),
    execute: async (ctx, input) => {
      const customer = await db.customer.findFirst({
        where: { id: input.customerId, companyId: ctx.tenant.companyId },
        select: { id: true, name: true, notes: true },
      });
      if (!customer) {
        return {
          ok: false,
          summary: "Cliente não encontrado na empresa atual.",
          errorMessage: "Registro de cliente inexistente ou pertencente a outra empresa.",
        };
      }

      const stampedLine = `[IA ${toDateKey(new Date())}] ${input.note}`;
      if (customer.notes?.includes(stampedLine)) {
        return {
          ok: true,
          summary: `Anotação já registrada anteriormente no cliente ${customer.name}.`,
          data: { customerId: customer.id, customerName: customer.name, deduplicated: true },
          reversible: true,
        };
      }

      const updatedNotes = customer.notes ? `${customer.notes}\n${stampedLine}` : stampedLine;
      await db.customer.updateMany({
        where: { id: customer.id, companyId: ctx.tenant.companyId },
        data: { notes: updatedNotes },
      });

      return {
        ok: true,
        summary: `Anotação interna adicionada ao cliente ${customer.name}.`,
        data: { customerId: customer.id, customerName: customer.name },
        previousState: { notesLength: customer.notes?.length ?? 0 },
        nextState: { notesLength: updatedNotes.length, appended: stampedLine },
        reversible: true,
      };
    },
  });

  registry.register({
    id: "generate_operational_digest",
    name: "Gerar Resumo Operacional e Notificação",
    description:
      "Executa análise determinística real da empresa (`analyzeCompany`) e publica um resumo interno na central de notificações.",
    moduleKey: null,
    category: "INTERNAL_LOW_RISK",
    authorizedAgents: ["gestao", "financeiro", "vendas", "estoque", "operacoes"],
    requiredRoles: ALL_ROLES,
    riskLevel: "LOW",
    defaultRequiresApproval: false,
    supportsAutoExecution: true,
    reversible: true,
    idempotent: true,
    available: true,
    parametersSchema: z.strictObject({
      focus: z.string().trim().max(120).optional(),
    }),
    previewImpact: (input) => ({
      changesSummary: [`Gerar resumo operacional${input.focus ? ` (${input.focus})` : ""} e registrar notificação interna.`],
      estimatedImpact: "Consolida indicadores reais do dia e envia 1 notificação interna.",
      risks: ["Baixo risco: apenas leitura de indicadores e notificação interna."],
      quantity: 1,
    }),
    execute: async (ctx, input) => {
      const analysis = await analyzeCompany(ctx.tenant.companyId);
      const topAlerts = analysis.insights.slice(0, 3).map((i) => i.title);
      const digestText =
        topAlerts.length > 0
          ? `Principais pontos de atenção: ${topAlerts.join(" | ")}.`
          : "Nenhum ponto crítico identificado com os dados atuais.";

      await notifyCompany({
        companyId: ctx.tenant.companyId,
        userId: ctx.tenant.userId,
        type: "SISTEMA",
        title: input.focus ? `Resumo operacional: ${input.focus}` : "Resumo operacional gerado pela IA",
        message: digestText,
        priority: analysis.insights.some((i) => i.severity === "critical") ? "ALTA" : "MEDIA",
        link: "/operacoes-autonomas",
      });

      return {
        ok: true,
        summary: `Resumo operacional gerado (${analysis.insights.length} alerta(s) encontrado(s)).`,
        data: {
          generatedAt: analysis.generatedAt.toISOString(),
          metrics: analysis.metrics,
          topAlerts,
        },
        reversible: true,
      };
    },
  });

  registry.register({
    id: "prepare_reactivation_draft",
    name: "Preparar Lista e Rascunho de Reativação de Clientes",
    description:
      "Identifica clientes inativos com opt-in de marketing e prepara lista segura + mensagem sugerida para envio manual autorizado.",
    moduleKey: "CLIENTES",
    category: "INTERNAL_LOW_RISK",
    authorizedAgents: ["marketing", "clientes", "atendimento", "gestao"],
    requiredRoles: ALL_ROLES,
    riskLevel: "LOW",
    defaultRequiresApproval: false,
    supportsAutoExecution: true,
    reversible: true,
    idempotent: true,
    available: true,
    parametersSchema: z.strictObject({
      inactiveDays: z.number().int().min(15).max(180).optional(),
      offerDescription: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(30).optional(),
    }),
    previewImpact: (input) => ({
      changesSummary: [
        `Consultar clientes inativos há ${input.inactiveDays ?? 30}+ dias com opt-in de marketing e gerar rascunho de mensagem.`,
      ],
      estimatedImpact: "Prepara rascunho interno; não envia mensagens externas automaticamente.",
      risks: ["Nenhum envio externo é disparado nesta operação."],
      quantity: input.limit ?? 15,
    }),
    execute: async (ctx, input) => {
      const days = input.inactiveDays ?? 30;
      const limit = input.limit ?? 15;
      const threshold = new Date(Date.now() - days * 86_400_000);

      const eligible = await db.customer.findMany({
        where: {
          companyId: ctx.tenant.companyId,
          marketingOptIn: true,
          appointments: { some: {} },
          OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: threshold } }],
        },
        orderBy: [{ lastInteractionAt: "asc" }],
        take: limit,
        select: { id: true, name: true, lastInteractionAt: true },
      });

      const offer = input.offerDescription || "uma condição especial de retorno";
      const suggestedMessage = `Olá [Nome]! Sentimos sua falta por aqui. Preparamos ${offer} para o seu próximo atendimento. Caso queira agendar ou tirar dúvidas, é só responder esta mensagem.`;

      return {
        ok: true,
        summary: `Rascunho de reativação preparado para ${eligible.length} cliente(s) elegível(is) com opt-in.`,
        data: {
          eligibleCount: eligible.length,
          recipients: eligible.map((c) => ({
            id: c.id,
            name: c.name,
            lastInteraction: c.lastInteractionAt ? toDateKey(c.lastInteractionAt) : null,
          })),
          suggestedMessage,
          externalDeliveryStatus:
            "Envio automático via WhatsApp/e-mail externo não está configurado; revise e envie manualmente pelo módulo Clientes.",
        },
        reversible: true,
      };
    },
  });

  // =========================================================================
  // CATEGORIA C — Operações reais de negócio (exigem aprovação humana)
  // =========================================================================
  registry.register({
    id: "update_work_order_status",
    name: "Atualizar Status de Ordem de Serviço",
    description:
      "Altera o status operacional de uma Ordem de Serviço existente na empresa (`WorkOrder`).",
    moduleKey: "ORDENS",
    category: "BUSINESS_REQUIRES_APPROVAL",
    authorizedAgents: ["operacoes", "atendimento", "gestao"],
    requiredRoles: ALL_ROLES,
    riskLevel: "MEDIUM",
    defaultRequiresApproval: true,
    supportsAutoExecution: true,
    reversible: true,
    idempotent: true,
    available: true,
    parametersSchema: z.strictObject({
      workOrderId: z.string().trim().min(3).max(80),
      newStatus: z.enum(["ABERTA", "EM_ANDAMENTO", "AGUARDANDO", "CONCLUIDA"]),
      note: z.string().trim().max(300).optional(),
    }),
    previewImpact: (input) => ({
      changesSummary: [`Alterar Ordem de Serviço ${input.workOrderId} para status ${input.newStatus}.`],
      estimatedImpact: "Atualiza o andamento oficial da OS no módulo Ordens de Serviço.",
      risks: ["Pode impactar relatórios operacionais e prazos exibidos à equipe."],
      quantity: 1,
    }),
    execute: async (ctx, input) => {
      const existing = await db.workOrder.findFirst({
        where: { id: input.workOrderId, companyId: ctx.tenant.companyId },
        select: { id: true, number: true, status: true, notes: true },
      });
      if (!existing) {
        return {
          ok: false,
          summary: "Ordem de serviço não encontrada na empresa atual.",
          errorMessage: "Ordem de serviço inexistente ou pertencente a outra empresa.",
        };
      }

      const updatedNotes = input.note
        ? `${existing.notes ? `${existing.notes}\n` : ""}[IA ${toDateKey(new Date())}] ${input.note}`
        : existing.notes;

      await db.workOrder.updateMany({
        where: { id: existing.id, companyId: ctx.tenant.companyId },
        data: {
          status: input.newStatus as WorkOrderStatus,
          completedAt: input.newStatus === "CONCLUIDA" ? new Date() : null,
          notes: updatedNotes,
        },
      });

      return {
        ok: true,
        summary: `Ordem de Serviço #${existing.number} atualizada de ${existing.status} para ${input.newStatus}.`,
        data: { workOrderId: existing.id, number: existing.number, status: input.newStatus },
        previousState: { status: existing.status },
        nextState: { status: input.newStatus },
        reversible: true,
      };
    },
  });

  registry.register({
    id: "update_quote_status",
    name: "Atualizar Status de Orçamento",
    description: "Atualiza o status comercial de um orçamento real da empresa (`Quote`).",
    moduleKey: "ORCAMENTOS",
    category: "BUSINESS_REQUIRES_APPROVAL",
    authorizedAgents: ["vendas", "gestao"],
    requiredRoles: ALL_ROLES,
    riskLevel: "MEDIUM",
    defaultRequiresApproval: true,
    supportsAutoExecution: false,
    reversible: true,
    idempotent: true,
    available: true,
    parametersSchema: z.strictObject({
      quoteId: z.string().trim().min(3).max(80),
      newStatus: z.enum(["RASCUNHO", "ENVIADO", "AGUARDANDO"]),
    }),
    previewImpact: (input) => ({
      changesSummary: [`Alterar status do orçamento ${input.quoteId} para ${input.newStatus}.`],
      estimatedImpact: "Atualiza o funil comercial no módulo Orçamentos.",
      risks: ["Não aprova nem recusa propostas em nome do cliente."],
      quantity: 1,
    }),
    execute: async (ctx, input) => {
      const existing = await db.quote.findFirst({
        where: { id: input.quoteId, companyId: ctx.tenant.companyId },
        select: { id: true, number: true, status: true, totalCents: true },
      });
      if (!existing) {
        return {
          ok: false,
          summary: "Orçamento não encontrado na empresa atual.",
          errorMessage: "Orçamento inexistente ou pertencente a outra empresa.",
        };
      }

      await db.quote.updateMany({
        where: { id: existing.id, companyId: ctx.tenant.companyId },
        data: { status: input.newStatus as QuoteStatus },
      });

      return {
        ok: true,
        summary: `Orçamento #${existing.number} (${formatCurrency(existing.totalCents)}) atualizado para ${input.newStatus}.`,
        data: { quoteId: existing.id, number: existing.number, status: input.newStatus },
        previousState: { status: existing.status },
        nextState: { status: input.newStatus },
        reversible: true,
      };
    },
  });

  registry.register({
    id: "register_stock_adjustment",
    name: "Registrar Movimentação de Estoque",
    description:
      "Registra entrada ou ajuste real de estoque (`StockMovement`) e atualiza o saldo do produto em transação atômica.",
    moduleKey: "ESTOQUE",
    category: "BUSINESS_REQUIRES_APPROVAL",
    authorizedAgents: ["estoque", "compras", "gestao"],
    requiredRoles: MANAGER_ROLES,
    riskLevel: "HIGH",
    defaultRequiresApproval: true,
    supportsAutoExecution: false,
    reversible: false,
    idempotent: false,
    available: true,
    parametersSchema: z.strictObject({
      productId: z.string().trim().min(3).max(80),
      type: z.enum(["ENTRADA", "AJUSTE"]),
      quantity: z.number().int().min(1).max(500),
      reason: z.string().trim().min(3).max(200),
    }),
    previewImpact: (input) => ({
      changesSummary: [
        `Registrar ${input.type} de ${input.quantity} unidade(s) no produto ${input.productId} (motivo: ${input.reason}).`,
      ],
      estimatedImpact: "Altera o saldo físico registrado no módulo Estoque.",
      risks: ["Alto risco: impacta avaliação de inventário e saldo disponível; requer conferência humana."],
      quantity: input.quantity,
    }),
    execute: async (ctx, input) => {
      const product = await db.product.findFirst({
        where: { id: input.productId, companyId: ctx.tenant.companyId, active: true },
        select: { id: true, name: true, quantity: true },
      });
      if (!product) {
        return {
          ok: false,
          summary: "Produto ativo não encontrado na empresa atual.",
          errorMessage: "Produto inexistente ou pertencente a outra empresa.",
        };
      }

      const nextQuantity =
        input.type === "ENTRADA" ? product.quantity + input.quantity : input.quantity;
      if (nextQuantity < 0) {
        return {
          ok: false,
          summary: "Ajuste inválido: saldo de estoque não pode ficar negativo.",
          errorMessage: "Quantidade resultante negativa.",
        };
      }

      await db.$transaction(async (tx) => {
        await tx.stockMovement.create({
          data: {
            companyId: ctx.tenant.companyId,
            productId: product.id,
            userId: ctx.tenant.userId,
            type: input.type,
            quantity: input.quantity,
            previousQuantity: product.quantity,
            newQuantity: nextQuantity,
            reason: `[IA] ${input.reason}`,
          },
        });
        await tx.product.updateMany({
          where: { id: product.id, companyId: ctx.tenant.companyId },
          data: { quantity: nextQuantity },
        });
      });

      return {
        ok: true,
        summary: `Movimentação ${input.type} registrada no produto "${product.name}" (${product.quantity} → ${nextQuantity}).`,
        data: { productId: product.id, productName: product.name, previousQuantity: product.quantity, nextQuantity },
        previousState: { quantity: product.quantity },
        nextState: { quantity: nextQuantity },
        reversible: false,
      };
    },
  });

  registry.register({
    id: "create_draft_quote",
    name: "Criar Orçamento em Rascunho",
    description:
      "Cria um novo orçamento com status RASCUNHO (`Quote`) vinculado a um cliente real da empresa.",
    moduleKey: "ORCAMENTOS",
    category: "BUSINESS_REQUIRES_APPROVAL",
    authorizedAgents: ["vendas", "gestao"],
    requiredRoles: ALL_ROLES,
    riskLevel: "MEDIUM",
    defaultRequiresApproval: true,
    supportsAutoExecution: false,
    reversible: true,
    idempotent: false,
    available: true,
    parametersSchema: z.strictObject({
      customerId: z.string().trim().min(3).max(80),
      description: z.string().trim().min(3).max(160),
      quantity: z.number().int().min(1).max(100),
      unitPriceCents: z.number().int().min(100).max(50_000_000),
      notes: z.string().trim().max(300).optional(),
    }),
    previewImpact: (input) => {
      const totalCents = input.quantity * input.unitPriceCents;
      return {
        changesSummary: [
          `Criar orçamento em RASCUNHO para cliente ${input.customerId}: ${input.quantity}x "${input.description}" (${formatCurrency(totalCents)}).`,
        ],
        estimatedImpact: `Valor total do rascunho: ${formatCurrency(totalCents)}. Não é enviado automaticamente ao cliente.`,
        risks: ["Verifique valores e itens antes de enviar a proposta ao cliente."],
        financialCents: totalCents,
        quantity: input.quantity,
      };
    },
    execute: async (ctx, input) => {
      const customer = await db.customer.findFirst({
        where: { id: input.customerId, companyId: ctx.tenant.companyId },
        select: { id: true, name: true },
      });
      if (!customer) {
        return {
          ok: false,
          summary: "Cliente não encontrado na empresa atual.",
          errorMessage: "Cliente inexistente ou pertencente a outra empresa.",
        };
      }

      const lastQuote = await db.quote.findFirst({
        where: { companyId: ctx.tenant.companyId },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      const nextNumber = (lastQuote?.number ?? 0) + 1;
      const subtotalCents = input.quantity * input.unitPriceCents;

      const created = await db.quote.create({
        data: {
          companyId: ctx.tenant.companyId,
          number: nextNumber,
          customerId: customer.id,
          createdById: ctx.tenant.userId,
          status: "RASCUNHO",
          subtotalCents,
          discountCents: 0,
          totalCents: subtotalCents,
          notes: input.notes ?? "Rascunho preparado via Operações Autônomas.",
          items: {
            create: [
              {
                description: input.description,
                quantity: input.quantity,
                unitPriceCents: input.unitPriceCents,
                totalCents: subtotalCents,
              },
            ],
          },
        },
        select: { id: true, number: true, totalCents: true },
      });

      return {
        ok: true,
        summary: `Orçamento #${created.number} criado em RASCUNHO para ${customer.name} (${formatCurrency(created.totalCents)}).`,
        data: { quoteId: created.id, number: created.number, customerName: customer.name, totalCents: created.totalCents },
        nextState: { quoteId: created.id, status: "RASCUNHO", totalCents: created.totalCents },
        reversible: true,
      };
    },
  });

  // =========================================================================
  // INTEGRAÇÕES EXTERNAS NÃO CONFIGURADAS (expostas com transparência, sem simulação)
  // =========================================================================
  registry.register({
    id: "send_whatsapp_campaign",
    name: "Enviar Mensagem Externa via WhatsApp",
    description:
      "Disparo externo via provedor oficial de WhatsApp Business (indisponível até configuração de integração externa).",
    moduleKey: "CLIENTES",
    category: "BUSINESS_REQUIRES_APPROVAL",
    authorizedAgents: ["marketing", "atendimento", "clientes"],
    requiredRoles: MANAGER_ROLES,
    riskLevel: "HIGH",
    defaultRequiresApproval: true,
    supportsAutoExecution: false,
    reversible: false,
    idempotent: false,
    available: false,
    unavailableReason:
      "Provedor externo de WhatsApp não está configurado neste ambiente. Utilize `prepare_reactivation_draft` para gerar lista e mensagem sugerida.",
    parametersSchema: z.strictObject({
      message: z.string().min(3).max(500),
    }),
    previewImpact: () => ({
      changesSummary: ["Integração externa não configurada."],
      estimatedImpact: "Indisponível até configuração do provedor de mensageria.",
      risks: ["Integração não configurada."],
    }),
    execute: async () => ({
      ok: false,
      summary: "Integração de WhatsApp não configurada neste ambiente.",
      errorMessage: "Provedor externo de WhatsApp indisponível.",
    }),
  });

  return registry;
}

export const defaultOperationRegistry = createDefaultOperationRegistry();
