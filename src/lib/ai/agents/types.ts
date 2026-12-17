/**
 * Tipos do Sistema Multiagente — Manage One Etapa 2 (Specialized AI Agents).
 *
 * Módulo puro (sem banco, sem cookies, sem server-only) para permitir
 * reutilização entre registro, roteador, engine, APIs, UI e testes.
 */
import type { AiRole } from "@/lib/ai/registry";
import type { AiProviderId, AiRequestStatusType, AiTokenUsage } from "@/lib/ai/core/types";

export const SPECIALIZED_AGENT_IDS = [
  "gestao",
  "financeiro",
  "vendas",
  "estoque",
  "clientes",
  "atendimento",
  "operacoes",
  "compras",
  "rh",
  "marketing",
  "fiscal",
  "suporte",
] as const;

export type SpecializedAgentId = (typeof SPECIALIZED_AGENT_IDS)[number];

export type AgentExecutionConfig = {
  maxTokens: number;
  temperature: number;
  contextLimit: number;
  maxToolsPerRun: number;
  timeoutMs: number;
};

export type SpecializedAgentDefinition = {
  id: SpecializedAgentId;
  name: string;
  shortName: string;
  specialty: string;
  description: string;
  instructions: string;
  knowledgeDomains: readonly string[];
  allowedToolIds: readonly string[];
  requiredRoles: readonly AiRole[];
  requiredModules: readonly string[];
  dataLimitations: string;
  executionConfig: AgentExecutionConfig;
  version: string;
  active: boolean;
};

export type AgentAvailability = {
  agentId: SpecializedAgentId;
  name: string;
  shortName: string;
  specialty: string;
  description: string;
  version: string;
  active: boolean;
  available: boolean;
  unavailableReason: string | null;
  requiredModules: readonly string[];
  requiredRoles: readonly AiRole[];
  allowedToolIds: readonly string[];
  dataLimitations: string;
};

export type RoutingMethod = "explicit" | "heuristic" | "llm-assisted" | "clarification";

export type RoutingDecision = {
  primaryAgentId: SpecializedAgentId;
  collaboratorAgentIds: SpecializedAgentId[];
  isMultiAgent: boolean;
  method: RoutingMethod;
  confidence: number;
  reason: string;
  needsClarification: boolean;
  clarificationPrompt?: string;
};

export type ToolExecutionRecord = {
  toolId: string;
  agentId: SpecializedAgentId;
  ok: boolean;
  cached: boolean;
  durationMs: number;
  source?: string;
  period?: string;
  errorReason?: string;
};

export type AgentContribution = {
  agentId: SpecializedAgentId;
  agentName: string;
  specialty: string;
  summary: string;
  toolsUsed: string[];
  durationMs: number;
  usage: AiTokenUsage;
  ok: boolean;
  error?: string;
};

export type CollaborationLimits = {
  maxAgentsPerRequest: number;
  maxStepsPerExecution: number;
  maxToolsPerExecution: number;
  maxTotalTokens: number;
  timeoutMs: number;
};

export const DEFAULT_COLLABORATION_LIMITS: CollaborationLimits = {
  maxAgentsPerRequest: 4,
  maxStepsPerExecution: 6,
  maxToolsPerExecution: 6,
  maxTotalTokens: 2400,
  timeoutMs: 35_000,
};

export type MultiAgentMetadata = {
  correlationId: string;
  primaryAgentId: SpecializedAgentId;
  primaryAgentName: string;
  participatingAgents: Array<{
    id: SpecializedAgentId;
    name: string;
    specialty: string;
  }>;
  isMultiAgent: boolean;
  routingMethod: RoutingMethod;
  routingReason: string;
  toolsUsed: string[];
  toolRecords: ToolExecutionRecord[];
};

export type AgentExecutionAuditRecord = {
  correlationId: string;
  companyId: string;
  userId: string;
  conversationId?: string | null;
  primaryAgentId: SpecializedAgentId;
  participatingAgentIds: SpecializedAgentId[];
  routingReason: string;
  routingMethod: RoutingMethod;
  toolsUsed: string[];
  status: AiRequestStatusType;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  provider: AiProviderId;
  model: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  metadata?: Record<string, unknown>;
};

export type AgentMetricsSummary = {
  periodDays: number;
  totalExecutions: number;
  multiAgentExecutions: number;
  successRate: number;
  averageDurationMs: number;
  totalTokens: number;
  byAgent: Array<{
    agentId: string;
    executions: number;
    successCount: number;
    averageDurationMs: number;
    totalTokens: number;
  }>;
  topTools: Array<{
    toolId: string;
    count: number;
  }>;
};
