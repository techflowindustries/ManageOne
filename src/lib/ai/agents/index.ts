/**
 * Barrel público da Etapa 2 — Manage One Specialized AI Agents.
 */
export * from "@/lib/ai/agents/types";
export {
  SPECIALIZED_AGENTS_CATALOG,
  SPECIALIZED_AGENTS_LIST,
} from "@/lib/ai/agents/catalog";
export {
  SpecializedAgentRegistry,
  defaultSpecializedAgentRegistry,
  type CompanyAgentOverride,
} from "@/lib/ai/agents/registry";
export {
  createSpecializedToolRegistry,
  specializedToolRegistry,
  type StructuredToolPayload,
} from "@/lib/ai/agents/tools";
export { routeRequestToAgents } from "@/lib/ai/agents/router";
export {
  SpecializedAgentEngine,
  defaultSpecializedAgentEngine,
  loadCompanyAgentOverrides,
  recordAgentExecution,
  getCompanyAgentMetrics,
  type AgentEngineDependencies,
  type AgentEngineExecuteParams,
  type AgentEngineResult,
  type AgentEngineSuccess,
  type AgentEngineFailure,
} from "@/lib/ai/agents/engine";
