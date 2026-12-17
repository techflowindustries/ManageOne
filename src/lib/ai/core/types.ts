/**
 * Tipos centrais do Manage One Intelligence Core.
 *
 * Módulo puro (sem banco, sem cookies, sem server-only) para permitir
 * reutilização em serviços, controladores, testes e validações.
 */
import type { PolicyCategory } from "@/lib/ai/policy";
import type { AiRole, AiTenantContext, ToolPreview } from "@/lib/ai/registry";
import type { MultiAgentMetadata, SpecializedAgentId } from "@/lib/ai/agents/types";

export type AiProviderId = "groq" | "openai-compatible";

/**
 * Domínios planejados para os agentes especializados das próximas etapas.
 * Na Etapa 1, todas as solicitações passam pelo núcleo central (`geral`).
 */
export const PLANNED_AGENT_DOMAINS = [
  "financeiro",
  "comercial",
  "atendimento",
  "marketing",
  "estoque",
  "rh",
  "administrativo",
  "agendamentos",
  "auditoria",
  "compras",
  "inteligencia_precos",
  "gestao_riscos",
] as const;

export type PlannedAgentDomain = (typeof PLANNED_AGENT_DOMAINS)[number];
export type AgentDomain = "geral" | PlannedAgentDomain;

export type AiErrorCode =
  | "NOT_CONFIGURED"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "POLICY_BLOCKED"
  | "RATE_LIMITED"
  | "QUOTA_EXCEEDED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_ERROR"
  | "EMPTY_RESPONSE"
  | "CONVERSATION_NOT_FOUND"
  | "INTERNAL_ERROR";

export type AiRequestStatusType =
  | "SUCCESS"
  | "ERROR"
  | "BLOCKED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PROVIDER_UNAVAILABLE";

export type AiChatRole = "system" | "user" | "assistant";

export type AiProviderMessage = {
  role: AiChatRole;
  content: string;
};

export type AiCompletionParams = {
  messages: AiProviderMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  requestId?: string;
};

export type AiTokenUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
};

export type AiCompletionSuccess = {
  ok: true;
  provider: AiProviderId;
  model: string;
  content: string;
  durationMs: number;
  usage: AiTokenUsage;
  finishReason?: string | null;
};

export type AiCompletionFailure = {
  ok: false;
  provider: AiProviderId;
  model: string;
  durationMs: number;
  code:
    | "NOT_CONFIGURED"
    | "PROVIDER_TIMEOUT"
    | "PROVIDER_RATE_LIMITED"
    | "PROVIDER_UNAVAILABLE"
    | "PROVIDER_ERROR"
    | "EMPTY_RESPONSE";
  statusCode?: number;
  retryAfterSeconds?: number;
  message: string;
};

export type AiCompletionResult = AiCompletionSuccess | AiCompletionFailure;

export type IntelligenceRequest = {
  ctx: AiTenantContext;
  message: string;
  conversationId?: string | null;
  newConversation?: boolean;
  requestedDomain?: AgentDomain;
  agentId?: SpecializedAgentId | null;
  useMultiAgent?: boolean;
};

export type IntelligenceResponseMeta = {
  requestId: string;
  conversationId: string;
  provider: AiProviderId;
  model: string;
  agentDomain: AgentDomain;
  durationMs: number;
  usage: AiTokenUsage;
  multiAgent?: MultiAgentMetadata;
};

export type IntelligenceSuccess = {
  ok: true;
  answer: string;
  conversationId: string;
  proposal?: ToolPreview;
  meta: IntelligenceResponseMeta;
};

export type IntelligenceFailure = {
  ok: false;
  code: AiErrorCode;
  reason: "not-configured" | "limit" | "error" | "blocked" | "rate-limit" | "forbidden" | "invalid-input";
  message: string;
  category?: PolicyCategory;
  retryAfterSeconds?: number;
  requestId: string;
};

export type IntelligenceResponse = IntelligenceSuccess | IntelligenceFailure;

export type AiPermissionProfile = {
  companyId: string;
  userId: string;
  userRole: AiRole;
  canUseAi: boolean;
  canReadModules: string[];
  canExecuteWriteTools: boolean;
  requireApprovalForWrites: boolean;
  prohibitedCategories: readonly string[];
};

export type AiObservabilityEvent = {
  companyId: string;
  userId: string;
  conversationId?: string | null;
  provider: string;
  model: string;
  agentDomain?: AgentDomain;
  status: AiRequestStatusType;
  durationMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  metadata?: Record<string, unknown>;
};

export type AiMetricsSummary = {
  periodDays: number;
  totalRequests: number;
  successCount: number;
  errorCount: number;
  blockedCount: number;
  rateLimitedCount: number;
  timeoutCount: number;
  errorRate: number;
  averageDurationMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  usageByUser: Array<{
    userId: string;
    requests: number;
    totalTokens: number;
  }>;
  usageByModel: Array<{
    provider: string;
    model: string;
    requests: number;
    totalTokens: number;
  }>;
};
