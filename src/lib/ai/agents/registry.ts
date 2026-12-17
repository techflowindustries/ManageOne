/**
 * Registro central de Agentes Especializados (Etapa 2).
 *
 * Permite registrar, ativar/desativar (globalmente ou por empresa),
 * consultar disponibilidade real frente aos módulos/permissões da sessão
 * e expandir com novos agentes sem alterar o orquestrador.
 */
import type { AiTenantContext } from "@/lib/ai/registry";
import { SPECIALIZED_AGENTS_LIST } from "@/lib/ai/agents/catalog";
import type {
  AgentAvailability,
  SpecializedAgentDefinition,
  SpecializedAgentId,
} from "@/lib/ai/agents/types";

export type CompanyAgentOverride = {
  agentId: string;
  enabled: boolean;
  maxTokens?: number | null;
  temperature?: number | null;
  contextLimit?: number | null;
};

function hasModuleAccess(ctx: AiTenantContext, moduleKey: string): boolean {
  const companyMod = ctx.enabledModules.find((m) => m.key === moduleKey);
  if (companyMod && !companyMod.enabled) return false;
  if (ctx.role === "PROPRIETARIO" || ctx.role === "ADMINISTRADOR") return true;
  return ctx.moduleAccess.includes(moduleKey);
}

export class SpecializedAgentRegistry {
  private readonly agents = new Map<SpecializedAgentId, SpecializedAgentDefinition>();

  constructor(initialAgents: readonly SpecializedAgentDefinition[] = SPECIALIZED_AGENTS_LIST) {
    for (const agent of initialAgents) {
      this.register(agent);
    }
  }

  register(agent: SpecializedAgentDefinition): void {
    this.agents.set(agent.id, { ...agent });
  }

  unregister(agentId: SpecializedAgentId): boolean {
    return this.agents.delete(agentId);
  }

  setActive(agentId: SpecializedAgentId, active: boolean): boolean {
    const existing = this.agents.get(agentId);
    if (!existing) return false;
    this.agents.set(agentId, { ...existing, active });
    return true;
  }

  get(agentId: SpecializedAgentId): SpecializedAgentDefinition | null {
    return this.agents.get(agentId) ?? null;
  }

  listAll(): SpecializedAgentDefinition[] {
    return Array.from(this.agents.values());
  }

  /**
   * Resolve a definição efetiva de um agente aplicando overrides da empresa
   * (`AiAgentConfig`) sem mutar o catálogo global.
   */
  resolveForCompany(
    agentId: SpecializedAgentId,
    overrides?: readonly CompanyAgentOverride[],
  ): SpecializedAgentDefinition | null {
    const base = this.agents.get(agentId);
    if (!base) return null;
    const override = overrides?.find((o) => o.agentId === agentId);
    if (!override) return base;

    return {
      ...base,
      active: base.active && override.enabled,
      executionConfig: {
        ...base.executionConfig,
        maxTokens: override.maxTokens ?? base.executionConfig.maxTokens,
        temperature: override.temperature ?? base.executionConfig.temperature,
        contextLimit: override.contextLimit ?? base.executionConfig.contextLimit,
      },
    };
  }

  /**
   * Avalia se o agente está disponível para o usuário e empresa da sessão,
   * checando estado ativo, perfil (`role`) e módulos habilitados/liberados.
   */
  evaluateAvailability(
    agent: SpecializedAgentDefinition,
    ctx: AiTenantContext,
  ): AgentAvailability {
    let available = true;
    let unavailableReason: string | null = null;

    if (!agent.active) {
      available = false;
      unavailableReason = "Agente desativado nas configurações da empresa.";
    } else if (!agent.requiredRoles.includes(ctx.role)) {
      available = false;
      unavailableReason = "Restrito a Proprietários e Administradores.";
    } else {
      const missingModules = agent.requiredModules.filter((mod) => !hasModuleAccess(ctx, mod));
      if (missingModules.length > 0) {
        available = false;
        unavailableReason = `Requer acesso ao(s) módulo(s): ${missingModules.join(", ")}.`;
      }
    }

    return {
      agentId: agent.id,
      name: agent.name,
      shortName: agent.shortName,
      specialty: agent.specialty,
      description: agent.description,
      version: agent.version,
      active: agent.active,
      available,
      unavailableReason,
      requiredModules: agent.requiredModules,
      requiredRoles: agent.requiredRoles,
      allowedToolIds: agent.allowedToolIds,
      dataLimitations: agent.dataLimitations,
    };
  }

  listForContext(
    ctx: AiTenantContext,
    overrides?: readonly CompanyAgentOverride[],
  ): AgentAvailability[] {
    return this.listAll().map((base) => {
      const resolved = this.resolveForCompany(base.id, overrides) ?? base;
      return this.evaluateAvailability(resolved, ctx);
    });
  }

  listAvailableAgents(
    ctx: AiTenantContext,
    overrides?: readonly CompanyAgentOverride[],
  ): SpecializedAgentDefinition[] {
    const result: SpecializedAgentDefinition[] = [];
    for (const base of this.listAll()) {
      const resolved = this.resolveForCompany(base.id, overrides) ?? base;
      if (this.evaluateAvailability(resolved, ctx).available) {
        result.push(resolved);
      }
    }
    return result;
  }
}

export const defaultSpecializedAgentRegistry = new SpecializedAgentRegistry();
