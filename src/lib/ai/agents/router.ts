/**
 * Sistema de Roteamento Inteligente Multiagente (Etapa 2).
 *
 * Combina:
 * 1. Seleção explícita (quando o usuário escolhe um agente específico).
 * 2. Análise de intenção multi-domínio e detecção de colaboração (ex.:
 *    "vendendo mais mas lucrando menos", "análise completa da empresa").
 * 3. Classificação assistida por LLM (saída JSON estruturada e validada via Zod)
 *    quando a confiança heurística é baixa e há provedor disponível.
 * 4. Pedido de esclarecimento quando a pergunta é excessivamente vaga.
 */
import { z } from "zod";
import { normalize } from "@/lib/ai/policy";
import type { AiProviderAdapter } from "@/lib/ai/core/provider";
import type {
  RoutingDecision,
  SpecializedAgentDefinition,
  SpecializedAgentId,
} from "@/lib/ai/agents/types";
import { SPECIALIZED_AGENT_IDS } from "@/lib/ai/agents/types";

type IntentSignal = {
  agentId: SpecializedAgentId;
  strong: RegExp[];
  medium: RegExp[];
};

const INTENT_SIGNALS: IntentSignal[] = [
  {
    agentId: "financeiro",
    strong: [
      /\b(faturamento|faturou|receita|lucro|lucrando|margem|despesa|despesas|gasto|gastos|gastei|fluxo de caixa|saldo|inadimpl|contas a pagar|contas a receber|financeiro)\b/,
    ],
    medium: [/\b(dinheiro|valor|custo|custos|rentabilidade|liquidez|mes anterior)\b/],
  },
  {
    agentId: "vendas",
    strong: [
      /\b(venda|vendas|vendi|vendendo|ticket medio|orcamento|orcamentos|proposta|propostas|conversao|desconto|descontos|comercial|vendedor|vendedores|servicos mais vendidos|produto vende mais)\b/,
    ],
    medium: [/\b(faturar mais|meta|metas|funil|fechamento)\b/],
  },
  {
    agentId: "estoque",
    strong: [
      /\b(estoque|repor|reposicao|acabando|ruptura|giro de estoque|inventario|produtos parados|sem movimentacao|falta de mercadoria|saldo minimo|movimentac(?:ao|oes) de estoque)\b/,
    ],
    medium: [/\b(produto|produtos|mercadoria|itens parados|excesso)\b/],
  },
  {
    agentId: "clientes",
    strong: [
      /\b(melhores clientes|clientes inativos|nao compram|frequencia de compra|retencao|crm|clientes recorrentes|base de clientes|fideliz)\b/,
    ],
    medium: [/\b(cliente|clientes|relacionamento|retorno de clientes)\b/],
  },
  {
    agentId: "atendimento",
    strong: [
      /\b(atendimento|atendimentos|agenda|agendamento|agendamentos|confirmacao|confirmacoes|no-show|faltas|whatsapp|resposta sugerida|responder cliente)\b/,
    ],
    medium: [/\b(horario|horarios|hoje na agenda|lembrete|lembretes)\b/],
  },
  {
    agentId: "operacoes",
    strong: [
      /\b(ordem de servico|ordens de servico|ordens atrasadas|servicos pendentes|gargalo|gargalos|atraso|atrasos|prazo|prazos|operacional|tarefas atrasadas)\b/,
    ],
    medium: [/\b(eficiencia|execucao|pendente|pendentes|os aberta|os atrasada)\b/],
  },
  {
    agentId: "compras",
    strong: [
      /\b(fornecedor|fornecedores|compra|compras|suprimentos|negociacao com fornecedor|dependencia de fornecedor|custo de reposicao)\b/,
    ],
    medium: [/\b(cotar|abastecimento|pedido de compra)\b/],
  },
  {
    agentId: "rh",
    strong: [
      /\b(rh|recursos humanos|equipe|funcionario|funcionarios|colaborador|colaboradores|escala|escalas|carga de trabalho|distribuicao de trabalho)\b/,
    ],
    medium: [/\b(time|membros|produtividade da equipe)\b/],
  },
  {
    agentId: "marketing",
    strong: [
      /\b(marketing|campanha|campanhas|opt-in|divulgacao|conteudo|post|promocao|promocoes|reativar clientes)\b/,
    ],
    medium: [/\b(publico|anuncio|atrair clientes|engajamento)\b/],
  },
  {
    agentId: "fiscal",
    strong: [
      /\b(fiscal|tribut|imposto|impostos|nota fiscal|nf-e|nfe|documento|documentos|contabil|contador|vencimento fiscal)\b/,
    ],
    medium: [/\b(obrigacao|declaracao|comprovante)\b/],
  },
  {
    agentId: "suporte",
    strong: [
      /\b(como usar|como funciona|manage one|manageone|onde encontro|onde fica|configuracao do sistema|modulo|modulos do sistema|erro no sistema|ajuda com o sistema)\b/,
    ],
    medium: [/\b(tutorial|passo a passo|tela|menu|permissao)\b/],
  },
  {
    agentId: "gestao",
    strong: [
      /\b(analise completa|visao geral|situacao geral|resumo geral|priorizar hoje|o que devo priorizar|diagnostico|saude da empresa|indicadores gerais|relatorio executivo|estrategi)\b/,
    ],
    medium: [/\b(empresa|negocio|gestao|melhorar|riscos|oportunidades)\b/],
  },
];

const COLLABORATION_TRIGGERS: Array<{
  pattern: RegExp;
  primary: SpecializedAgentId;
  collaborators: SpecializedAgentId[];
  reason: string;
}> = [
  {
    pattern: /\b(vendendo mais.*lucr\w*|faturamento aument\w*.*lucr\w*|vendo mais.*lucr\w*|margem caiu|lucro caiu)\b/,
    primary: "gestao",
    collaborators: ["financeiro", "vendas", "estoque"],
    reason: "Análise multidisciplinar de vendas, receitas/margens e custos de estoque.",
  },
  {
    pattern: /\b(analise completa|diagnostico completo|visao 360|situacao geral da minha empresa|como esta minha empresa)\b/,
    primary: "gestao",
    collaborators: ["financeiro", "vendas", "estoque", "operacoes"],
    reason: "Diagnóstico executivo consolidando finanças, comercial, estoque e operações.",
  },
  {
    pattern: /\b(repor.*fornecedor|compra.*estoque|fornecedor.*estoque)\b/,
    primary: "compras",
    collaborators: ["estoque"],
    reason: "Cruzamento entre fornecedores/custos e posição atual de estoque.",
  },
  {
    pattern: /\b(reativar.*clientes|campanha.*clientes|marketing.*clientes)\b/,
    primary: "marketing",
    collaborators: ["clientes"],
    reason: "Alinhamento entre oportunidades de campanha e base real de clientes inativos/opt-in.",
  },
];

const VAGUE_PATTERNS = [
  /^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|e ai|help|ajuda|teste|testando|ok|hm+)\W*$/,
];

const llmRouterSchema = z.strictObject({
  primaryAgentId: z.enum(SPECIALIZED_AGENT_IDS),
  collaboratorAgentIds: z.array(z.enum(SPECIALIZED_AGENT_IDS)).max(3),
  needsClarification: z.boolean(),
  reason: z.string().min(3).max(200),
});

function pickAvailable(
  candidateIds: SpecializedAgentId[],
  availableMap: Map<SpecializedAgentId, SpecializedAgentDefinition>,
  maxCount: number,
  exclude?: SpecializedAgentId,
): SpecializedAgentId[] {
  const picked: SpecializedAgentId[] = [];
  for (const id of candidateIds) {
    if (id === exclude) continue;
    if (!availableMap.has(id)) continue;
    if (picked.includes(id)) continue;
    picked.push(id);
    if (picked.length >= maxCount) break;
  }
  return picked;
}

export async function routeRequestToAgents(options: {
  message: string;
  availableAgents: SpecializedAgentDefinition[];
  explicitAgentId?: SpecializedAgentId | null;
  maxAgents?: number;
  provider?: AiProviderAdapter;
  enableLlmFallback?: boolean;
}): Promise<RoutingDecision> {
  const maxAgents = Math.max(1, Math.min(4, options.maxAgents ?? 4));
  const availableMap = new Map(options.availableAgents.map((a) => [a.id, a]));
  const fallbackPrimary: SpecializedAgentId =
    availableMap.has("gestao")
      ? "gestao"
      : (options.availableAgents[0]?.id ?? "gestao");

  // 1) Seleção explícita (se o agente escolhido estiver disponível para a sessão).
  if (options.explicitAgentId && availableMap.has(options.explicitAgentId)) {
    return {
      primaryAgentId: options.explicitAgentId,
      collaboratorAgentIds: [],
      isMultiAgent: false,
      method: "explicit",
      confidence: 1,
      reason: `Agente selecionado explicitamente pelo usuário (${availableMap.get(options.explicitAgentId)!.name}).`,
      needsClarification: false,
    };
  }

  const normalized = normalize(options.message);

  // 2) Mensagem vaga demais -> pedir esclarecimento sem desperdiçar chamadas ao LLM.
  if (VAGUE_PATTERNS.some((re) => re.test(normalized)) || normalized.length < 4) {
    return {
      primaryAgentId: fallbackPrimary,
      collaboratorAgentIds: [],
      isMultiAgent: false,
      method: "clarification",
      confidence: 0.2,
      reason: "Solicitação genérica sem domínio empresarial especificado.",
      needsClarification: true,
      clarificationPrompt:
        "Olá! Posso acionar nossa equipe de especialistas do Manage One (Gestão Executiva, Financeiro, Vendas, Estoque, Clientes, Atendimento, Operações, Compras, RH, Marketing, Fiscal ou Suporte). Sobre qual área da sua empresa você gostaria de analisar agora?",
    };
  }

  // 3) Gatilhos explícitos de colaboração multiagente.
  for (const trigger of COLLABORATION_TRIGGERS) {
    if (trigger.pattern.test(normalized)) {
      const primary = availableMap.has(trigger.primary) ? trigger.primary : fallbackPrimary;
      const collaborators = pickAvailable(
        trigger.collaborators,
        availableMap,
        maxAgents - 1,
        primary,
      );
      return {
        primaryAgentId: primary,
        collaboratorAgentIds: collaborators,
        isMultiAgent: collaborators.length > 0,
        method: "heuristic",
        confidence: 0.92,
        reason: trigger.reason,
        needsClarification: false,
      };
    }
  }

  // 4) Pontuação semântica multi-domínio.
  const scores: Array<{ agentId: SpecializedAgentId; score: number }> = [];
  for (const signal of INTENT_SIGNALS) {
    if (!availableMap.has(signal.agentId)) continue;
    let score = 0;
    for (const re of signal.strong) {
      if (re.test(normalized)) score += 3;
    }
    for (const re of signal.medium) {
      if (re.test(normalized)) score += 1;
    }
    if (score > 0) {
      scores.push({ agentId: signal.agentId, score });
    }
  }

  scores.sort((a, b) => b.score - a.score);

  if (scores.length > 0) {
    const top = scores[0]!;
    // Se 2+ especialidades têm forte pontuação (>=3), promove Gestão Executiva como coordenadora
    // quando disponível e aciona os especialistas em colaboração controlada.
    const strongSpecialists = scores.filter((s) => s.score >= 3 && s.agentId !== "gestao");
    if (strongSpecialists.length >= 2 && availableMap.has("gestao")) {
      const collaborators = pickAvailable(
        strongSpecialists.map((s) => s.agentId),
        availableMap,
        maxAgents - 1,
        "gestao",
      );
      return {
        primaryAgentId: "gestao",
        collaboratorAgentIds: collaborators,
        isMultiAgent: collaborators.length > 0,
        method: "heuristic",
        confidence: 0.85,
        reason: `Pergunta abrange múltiplas áreas (${collaborators.join(", ")}); consolidada pela Gestão Executiva.`,
        needsClarification: false,
      };
    }

    if (top.score >= 3) {
      const secondary = scores
        .slice(1)
        .filter((s) => s.score >= 2 && s.agentId !== "gestao")
        .map((s) => s.agentId);
      const collaborators = pickAvailable(secondary, availableMap, Math.min(2, maxAgents - 1), top.agentId);
      return {
        primaryAgentId: top.agentId,
        collaboratorAgentIds: collaborators,
        isMultiAgent: collaborators.length > 0,
        method: "heuristic",
        confidence: 0.82,
        reason: `Intenção identificada para ${availableMap.get(top.agentId)!.name}.`,
        needsClarification: false,
      };
    }
  }

  // 5) Classificação assistida por LLM quando a confiança heurística é baixa.
  if (options.enableLlmFallback && options.provider?.isConfigured()) {
    try {
      const catalogBrief = options.availableAgents
        .map((a) => `- ${a.id}: ${a.specialty}`)
        .join("\n");

      const classification = await options.provider.complete({
        messages: [
          {
            role: "system",
            content:
              "Classifique a pergunta empresarial abaixo escolhendo o agente principal e até 2 colaboradores (se realmente necessário). Responda APENAS um JSON válido no formato {\"primaryAgentId\":\"...\",\"collaboratorAgentIds\":[],\"needsClarification\":false,\"reason\":\"...\"}.\nAgentes disponíveis:\n" +
              catalogBrief,
          },
          { role: "user", content: options.message.slice(0, 600) },
        ],
        temperature: 0,
        maxTokens: 160,
        timeoutMs: 8_000,
      });

      if (classification.ok) {
        const jsonMatch = /\{[\s\S]*\}/.exec(classification.content);
        if (jsonMatch) {
          const parsed = llmRouterSchema.safeParse(JSON.parse(jsonMatch[0]));
          if (parsed.success && availableMap.has(parsed.data.primaryAgentId)) {
            const collaborators = pickAvailable(
              parsed.data.collaboratorAgentIds,
              availableMap,
              maxAgents - 1,
              parsed.data.primaryAgentId,
            );
            return {
              primaryAgentId: parsed.data.primaryAgentId,
              collaboratorAgentIds: collaborators,
              isMultiAgent: collaborators.length > 0,
              method: "llm-assisted",
              confidence: 0.78,
              reason: parsed.data.reason,
              needsClarification: parsed.data.needsClarification,
              clarificationPrompt: parsed.data.needsClarification
                ? "Pode detalhar um pouco mais qual área ou período da sua empresa você quer analisar?"
                : undefined,
            };
          }
        }
      }
    } catch {
      // Falha no classificador auxiliar cai de forma segura para Gestão Executiva.
    }
  }

  // 6) Fallback seguro para Gestão Executiva (ou primeiro agente disponível).
  const fallbackSecondary = scores[0] && scores[0].agentId !== fallbackPrimary ? [scores[0].agentId] : [];
  const collaborators = pickAvailable(fallbackSecondary, availableMap, maxAgents - 1, fallbackPrimary);

  return {
    primaryAgentId: fallbackPrimary,
    collaboratorAgentIds: collaborators,
    isMultiAgent: collaborators.length > 0,
    method: "heuristic",
    confidence: 0.55,
    reason: `Encaminhado ao ${availableMap.get(fallbackPrimary)?.name ?? "Agente de Gestão Executiva"} como coordenador geral.`,
    needsClarification: false,
  };
}
