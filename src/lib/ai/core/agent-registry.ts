/**
 * Pontos de extensão e registro de agentes do Manage One Intelligence Core.
 *
 * ETAPA 1:
 * - Não implementa nem simula agentes especializados.
 * - Define apenas o catálogo de domínios planejados e a interface de registro
 *   que permitirá plugar agentes especializados nas próximas etapas sem
 *   reconstruir o orquestrador.
 */
import {
  PLANNED_AGENT_DOMAINS,
  type AgentDomain,
  type PlannedAgentDomain,
} from "@/lib/ai/core/types";

export type AgentStatus = "planned" | "registered";

export type AgentDescriptor = {
  id: string;
  domain: AgentDomain;
  name: string;
  description: string;
  status: AgentStatus;
  requiredModules: readonly string[];
  allowedToolIds: readonly string[];
};

const PLANNED_DOMAIN_CATALOG: Record<PlannedAgentDomain, Omit<AgentDescriptor, "status">> = {
  financeiro: {
    id: "agent:financeiro",
    domain: "financeiro",
    name: "Agente Financeiro",
    description: "Análise de receitas, despesas e indicadores financeiros (somente leitura na base).",
    requiredModules: ["RELATORIOS"],
    allowedToolIds: ["consultar_financeiro"],
  },
  comercial: {
    id: "agent:comercial",
    domain: "comercial",
    name: "Agente Comercial",
    description: "Acompanhamento de orçamentos, conversão e pipeline de clientes.",
    requiredModules: ["ORCAMENTOS", "CLIENTES"],
    allowedToolIds: ["consultar_orcamentos", "consultar_clientes"],
  },
  atendimento: {
    id: "agent:atendimento",
    domain: "atendimento",
    name: "Agente de Atendimento",
    description: "Apoio ao atendimento de clientes e histórico de interações.",
    requiredModules: ["CLIENTES", "AGENDA"],
    allowedToolIds: ["consultar_clientes", "consultar_agenda"],
  },
  marketing: {
    id: "agent:marketing",
    domain: "marketing",
    name: "Agente de Marketing",
    description: "Apoio a campanhas, retenção e segmentação autorizada.",
    requiredModules: ["CLIENTES"],
    allowedToolIds: ["consultar_clientes"],
  },
  estoque: {
    id: "agent:estoque",
    domain: "estoque",
    name: "Agente de Estoque",
    description: "Monitoramento de saldo mínimo, giro e reposição de produtos.",
    requiredModules: ["ESTOQUE"],
    allowedToolIds: ["consultar_estoque"],
  },
  rh: {
    id: "agent:rh",
    domain: "rh",
    name: "Agente de RH",
    description: "Apoio à gestão de equipe, escalas e produtividade interna.",
    requiredModules: [],
    allowedToolIds: ["consultar_resumo_operacional"],
  },
  administrativo: {
    id: "agent:administrativo",
    domain: "administrativo",
    name: "Agente Administrativo",
    description: "Visão geral operacional, rotinas administrativas e lembretes.",
    requiredModules: [],
    allowedToolIds: ["consultar_resumo_operacional"],
  },
  agendamentos: {
    id: "agent:agendamentos",
    domain: "agendamentos",
    name: "Agente de Agendamentos",
    description: "Análise de agenda, confirmações e capacidade de atendimento.",
    requiredModules: ["AGENDA"],
    allowedToolIds: ["consultar_agenda"],
  },
  auditoria: {
    id: "agent:auditoria",
    domain: "auditoria",
    name: "Agente de Auditoria",
    description: "Leitura de conformidade operacional e trilhas autorizadas.",
    requiredModules: ["RELATORIOS"],
    allowedToolIds: ["consultar_resumo_operacional"],
  },
  compras: {
    id: "agent:compras",
    domain: "compras",
    name: "Agente de Compras",
    description: "Apoio à reposição de estoque e planejamento de fornecedores.",
    requiredModules: ["ESTOQUE"],
    allowedToolIds: ["consultar_estoque"],
  },
  inteligencia_precos: {
    id: "agent:inteligencia_precos",
    domain: "inteligencia_precos",
    name: "Agente de Inteligência de Preços",
    description: "Análise consultiva de margens e serviços (sem alterar preços).",
    requiredModules: ["RELATORIOS", "ORCAMENTOS"],
    allowedToolIds: ["consultar_orcamentos", "consultar_financeiro"],
  },
  gestao_riscos: {
    id: "agent:gestao_riscos",
    domain: "gestao_riscos",
    name: "Agente de Gestão de Riscos",
    description: "Identificação consultiva de atrasos, rupturas e gargalos operacionais.",
    requiredModules: ["RELATORIOS"],
    allowedToolIds: ["consultar_resumo_operacional"],
  },
};

export class AgentRegistry {
  private readonly registered = new Map<AgentDomain, AgentDescriptor>();

  /** Registra um agente real quando implementado em etapas futuras. */
  register(descriptor: Omit<AgentDescriptor, "status">): void {
    this.registered.set(descriptor.domain, { ...descriptor, status: "registered" });
  }

  unregister(domain: AgentDomain): boolean {
    return this.registered.delete(domain);
  }

  getRegistered(domain: AgentDomain): AgentDescriptor | null {
    return this.registered.get(domain) ?? null;
  }

  listRegistered(): AgentDescriptor[] {
    return Array.from(this.registered.values());
  }

  listPlannedDomains(): AgentDescriptor[] {
    return PLANNED_AGENT_DOMAINS.map((domain) => {
      const existing = this.registered.get(domain);
      if (existing) return existing;
      return { ...PLANNED_DOMAIN_CATALOG[domain], status: "planned" };
    });
  }

  /**
   * Resolve o domínio efetivo para o orquestrador.
   * Na Etapa 1, se não houver agente registrado para o domínio pedido,
   * retorna sempre `"geral"` sem simular agentes inexistentes.
   */
  resolveExecutionDomain(requested?: AgentDomain): AgentDomain {
    if (!requested || requested === "geral") return "geral";
    return this.registered.has(requested) ? requested : "geral";
  }
}

export const defaultAgentRegistry = new AgentRegistry();
