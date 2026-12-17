import "server-only";
import { normalize } from "@/lib/ai/policy";
import { routeRequestToAgents } from "@/lib/ai/agents/router";
import type { SpecializedAgentDefinition, SpecializedAgentId } from "@/lib/ai/agents/types";
import type { PlannedStepDraft, TaskPlanDraft } from "@/lib/ai/autonomous/types";

/**
 * TaskPlanner — Planejador Inteligente de Operações Autônomas (Etapa 3).
 *
 * Transforma uma solicitação empresarial em um plano estruturado com:
 * - Agente principal e agentes colaboradores (reutilizando o roteador da Etapa 2).
 * - Etapas reais mapeadas para o `OperationRegistry`, com dependências explícitas.
 * - Lista transparente de ações impossíveis/indisponíveis (zero simulação).
 */

export async function buildAutonomousTaskPlan(input: {
  request: string;
  availableAgents: SpecializedAgentDefinition[];
  explicitAgentId?: SpecializedAgentId | null;
  maxSteps?: number;
}): Promise<TaskPlanDraft> {
  const maxSteps = Math.max(1, Math.min(6, input.maxSteps ?? 6));
  const normalized = normalize(input.request);

  const routing = await routeRequestToAgents({
    message: input.request,
    availableAgents: input.availableAgents,
    explicitAgentId: input.explicitAgentId ?? null,
    maxAgents: 4,
    enableLlmFallback: false,
  });

  const primaryAgentId = routing.primaryAgentId;
  const participatingAgentIds: SpecializedAgentId[] = [
    primaryAgentId,
    ...routing.collaboratorAgentIds,
  ];

  const steps: PlannedStepDraft[] = [];
  const unsupportedActions: string[] = [];

  const pushStep = (step: Omit<PlannedStepDraft, "stepOrder">) => {
    if (steps.length >= maxSteps) return;
    steps.push({ ...step, stepOrder: steps.length + 1 });
  };

  // Detecta intenções externas não configuradas para declarar transparência (sem simular).
  if (/\b(whatsapp|enviar mensagem|disparar mensagem|sms|email em massa|e-mail em massa)\b/.test(normalized)) {
    unsupportedActions.push(
      "Envio automático externo (WhatsApp/SMS/e-mail em massa) não está configurado neste ambiente; será preparado um rascunho seguro com clientes opt-in para envio manual.",
    );
  }
  if (/\b(emitir nota|nota fiscal|nf-e|nfe|sefaz|pagar boleto|transferir|pix automatico|estorno)\b/.test(normalized)) {
    unsupportedActions.push(
      "Emissão fiscal automática (NF-e/SEFAZ) e movimentações bancárias/pagamentos externos são proibidos ou não configurados para execução autônoma.",
    );
  }

  // 1) Cenário composto: clientes inativos / reativação / desconto / campanha
  if (
    /\b(clientes inativos|sem comprar|reativar|reativacao|campanha|desconto.*cliente|mensagem.*cliente)\b/.test(
      normalized,
    )
  ) {
    pushStep({
      operationId: "query_inactive_customers",
      agentId: "clientes",
      description: "Consultar clientes inativos há mais de 30 dias no módulo Clientes.",
      parameters: { days: 30, limit: 15 },
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "prepare_reactivation_draft",
      agentId: "marketing",
      description: "Preparar lista de clientes com opt-in de marketing e rascunho de mensagem de reativação.",
      parameters: { inactiveDays: 30, limit: 15 },
      dependsOnOrders: [1],
    });
    pushStep({
      operationId: "create_internal_reminder",
      agentId: "atendimento",
      description: "Criar lembrete interno para a equipe revisar e enviar a campanha de reativação.",
      parameters: {
        title: "Revisar rascunho de reativação de clientes inativos",
        type: "RETORNO_CLIENTE",
        priority: "MEDIA",
        dueInDays: 1,
      },
      dependsOnOrders: [2],
    });

    return {
      title: "Plano de reativação de clientes inativos",
      planSummary:
        "Consulta clientes inativos, prepara lista opt-in com mensagem sugerida e cria lembrete de acompanhamento.",
      primaryAgentId: "clientes",
      participatingAgentIds: ["clientes", "marketing", "atendimento"],
      moduleKey: "CLIENTES",
      priority: "MEDIA",
      steps,
      unsupportedActions,
    };
  }

  // 2) Cenário composto: análise completa da empresa / problemas / providências
  if (
    /\b(analise completa|analise minha empresa|diagnostico completo|principais problemas|providencias|visao 360|resumo geral)\b/.test(
      normalized,
    )
  ) {
    pushStep({
      operationId: "analyze_company_overview",
      agentId: "gestao",
      description: "Consolidar KPIs gerais e alertas críticos da empresa.",
      parameters: {},
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "query_financial_summary",
      agentId: "financeiro",
      description: "Consultar receitas operacionais registradas e avaliação de estoque.",
      parameters: { days: 30 },
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "query_sales_summary",
      agentId: "vendas",
      description: "Consultar funil de orçamentos, descontos e taxa de conversão.",
      parameters: { days: 30 },
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "query_low_stock",
      agentId: "estoque",
      description: "Identificar produtos abaixo do estoque mínimo.",
      parameters: { limit: 15 },
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "query_operational_summary",
      agentId: "operacoes",
      description: "Verificar ordens de serviço atrasadas e gargalos.",
      parameters: { limit: 10 },
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "generate_operational_digest",
      agentId: "gestao",
      description: "Publicar resumo executivo consolidado nas notificações internas.",
      parameters: { focus: "Diagnóstico completo da empresa" },
      dependsOnOrders: [1, 2, 3, 4, 5],
    });

    return {
      title: "Diagnóstico multidisciplinar e plano de ação da empresa",
      planSummary:
        "Coordenação entre Gestão Executiva, Financeiro, Vendas, Estoque e Operações com geração de resumo operacional.",
      primaryAgentId: "gestao",
      participatingAgentIds: ["gestao", "financeiro", "vendas", "estoque", "operacoes"],
      moduleKey: null,
      priority: "ALTA",
      steps,
      unsupportedActions,
    };
  }

  // 3) Cenário: estoque baixo + reposição / fornecedores / lembrete
  if (/\b(estoque baixo|produtos acabando|repor|reposicao|ruptura|verificar.*estoque)\b/.test(normalized)) {
    pushStep({
      operationId: "query_low_stock",
      agentId: "estoque",
      description: "Consultar produtos ativos abaixo do estoque mínimo.",
      parameters: { limit: 15 },
      dependsOnOrders: [],
    });
    pushStep({
      operationId: "query_supplier_summary",
      agentId: "compras",
      description: "Cruzar itens críticos com fornecedores cadastrados nos produtos.",
      parameters: {},
      dependsOnOrders: [1],
    });
    pushStep({
      operationId: "create_internal_reminder",
      agentId: "compras",
      description: "Criar lembrete interno de reposição de estoque.",
      parameters: {
        title: "Revisar reposição de produtos com estoque baixo",
        type: "ESTOQUE",
        priority: "ALTA",
        dueInDays: 1,
      },
      dependsOnOrders: [2],
    });

    return {
      title: "Verificação de estoque baixo e planejamento de reposição",
      planSummary:
        "Identifica itens em ruptura, mapeia fornecedores cadastrados e cria lembrete de reposição.",
      primaryAgentId: "estoque",
      participatingAgentIds: ["estoque", "compras"],
      moduleKey: "ESTOQUE",
      priority: "ALTA",
      steps,
      unsupportedActions,
    };
  }

  // 4) Cenário: criar lembrete / tarefa interna explícita
  if (/\b(criar lembrete|crie um lembrete|criar tarefa|crie uma tarefa|lembre-me|agendar acompanhamento)\b/.test(normalized)) {
    const cleanTitle = input.request.trim().slice(0, 100);
    pushStep({
      operationId: "create_internal_reminder",
      agentId: primaryAgentId,
      description: `Criar lembrete interno solicitado: "${cleanTitle}".`,
      parameters: {
        title: cleanTitle,
        type: "TAREFA",
        priority: "MEDIA",
        dueInDays: 1,
      },
      dependsOnOrders: [],
    });

    return {
      title: `Tarefa interna: ${cleanTitle.slice(0, 60)}`,
      planSummary: "Criação direta de lembrete/tarefa interna na rotina da empresa.",
      primaryAgentId,
      participatingAgentIds: [primaryAgentId],
      moduleKey: null,
      priority: "MEDIA",
      steps,
      unsupportedActions,
    };
  }

  // 5) Plano padrão baseado no domínio roteado pela Etapa 2 + resumo interno
  const domainOperationMap: Record<SpecializedAgentId, { op: string; mod: string | null; desc: string }> = {
    gestao: { op: "analyze_company_overview", mod: null, desc: "Consultar visão executiva e indicadores gerais." },
    financeiro: { op: "query_financial_summary", mod: "RELATORIOS", desc: "Consultar resumo financeiro operacional." },
    vendas: { op: "query_sales_summary", mod: "ORCAMENTOS", desc: "Consultar desempenho comercial e funil de orçamentos." },
    estoque: { op: "query_low_stock", mod: "ESTOQUE", desc: "Verificar situação de produtos com estoque baixo." },
    clientes: { op: "query_inactive_customers", mod: "CLIENTES", desc: "Consultar clientes inativos e base de relacionamento." },
    atendimento: { op: "query_service_desk", mod: "AGENDA", desc: "Consultar agenda do dia e pendências de atendimento." },
    operacoes: { op: "query_operational_summary", mod: "ORDENS", desc: "Consultar ordens de serviço em aberto e atrasadas." },
    compras: { op: "query_supplier_summary", mod: "ESTOQUE", desc: "Consultar fornecedores cadastrados e itens em alerta." },
    rh: { op: "query_team_workload", mod: null, desc: "Consultar distribuição operacional da equipe." },
    marketing: { op: "prepare_reactivation_draft", mod: "CLIENTES", desc: "Preparar oportunidades de reativação com base opt-in." },
    fiscal: { op: "query_financial_summary", mod: "RELATORIOS", desc: "Consolidar resumo operacional de receitas para apoio contábil." },
    suporte: { op: "analyze_company_overview", mod: null, desc: "Diagnosticar módulos ativos e estado operacional da empresa." },
  };

  const mainBinding = domainOperationMap[primaryAgentId];
  pushStep({
    operationId: mainBinding.op,
    agentId: primaryAgentId,
    description: mainBinding.desc,
    parameters: {},
    dependsOnOrders: [],
  });

  for (const collabId of routing.collaboratorAgentIds) {
    const collabBinding = domainOperationMap[collabId];
    if (collabBinding && !steps.some((s) => s.operationId === collabBinding.op)) {
      pushStep({
        operationId: collabBinding.op,
        agentId: collabId,
        description: collabBinding.desc,
        parameters: {},
        dependsOnOrders: [],
      });
    }
  }

  pushStep({
    operationId: "generate_operational_digest",
    agentId: primaryAgentId,
    description: "Consolidar resultado e registrar notificação interna do resumo.",
    parameters: { focus: input.request.trim().slice(0, 80) },
    dependsOnOrders: steps.map((s) => s.stepOrder),
  });

  return {
    title: input.request.trim().slice(0, 80),
    planSummary: `Plano elaborado para ${primaryAgentId} com ${steps.length} etapa(s) real(is).`,
    primaryAgentId,
    participatingAgentIds,
    moduleKey: mainBinding.mod,
    priority: "MEDIA",
    steps,
    unsupportedActions,
  };
}
