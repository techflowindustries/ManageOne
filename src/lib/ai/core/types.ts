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
  | "NO_AGENT_AVAILABLE"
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
    | "EMPTY_RESPONSE"
    | "NO_AGENT_AVAILABLE";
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
  /** Endpoint lógico de origem (ex.: chat, autonomous-task), sem URL ou dados sensíveis. */
  endpoint?: string | null;
  metadata?: Record<string, unknown>;
};

export type AiProviderCircuitState = "closed" | "open" | "half-open";

export type AiProviderCircuitSnapshot = {
  model: string;
  state: AiProviderCircuitState;
  consecutiveFailures: number;
  retryAfterSeconds: number;
};

export type AiProviderResilienceSnapshot = {
  provider: AiProviderId;
  configured: boolean;
  maxRetries: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  maxConcurrentRequests: number;
  inFlight: number;
  queued: number;
  circuits: AiProviderCircuitSnapshot[];
};

export type AiEstimatedCost = {
  configured: boolean;
  currency: "USD";
  inputTokens: number;
  outputTokens: number;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  estimatedUsd: number | null;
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
  p95DurationMs: number;
  lastRequestAt: string | null;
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
  errorsByAgent: Array<{
    agentDomain: string;
    requests: number;
    errors: number;
  }>;
  errorsByEndpoint: Array<{
    endpoint: string;
    errors: number;
  }>;
  recentErrors: Array<{
    createdAt: string;
    status: string;
    errorCode: string | null;
    agentDomain: string;
    endpoint: string | null;
    durationMs: number;
  }>;
  providerFailures: {
    total: number;
    rateLimited: number;
    timeout: number;
    unavailable: number;
    other: number;
  };
  estimatedCost: AiEstimatedCost;
  quotas: {
    period: string;
    limit: number;
    used: number;
    remaining: number;
    usagePercent: number;
  };
  autonomousOperations: {
    totalTasks: number;
    running: number;
    waitingApproval: number;
    completed: number;
    failed: number;
    partiallyCompleted: number;
    scheduledActive: number;
    schedulesDue: number;
    failedSchedules: number;
    staleLocks: number;
    pendingApprovals: number;
    overdueApprovals: number;
    decidedApprovals: number;
    rejectedApprovals: number;
  };
};

export type AiHealthStatus = "OPERACIONAL" | "DEGRADADO" | "INDISPONIVEL";

export type AiHealthComponent = {
  status: AiHealthStatus;
  detail: string;
};

export type AiHealthReport = {
  generatedAt: string;
  companyId: string;
  periodDays: number;
  status: AiHealthStatus;
  components: {
    database: AiHealthComponent;
    provider: AiHealthComponent & {
      provider: AiProviderId;
      configured: boolean;
      model: string | null;
      circuitState: AiProviderCircuitState;
      retryAfterSeconds: number;
    };
    agents: AiHealthComponent & {
      total: number;
      active: number;
      available: number;
    };
    autonomousOperations: AiHealthComponent & {
      enabled: boolean;
      emergencyStop: boolean;
      running: number;
      waitingApproval: number;
      failed: number;
      recentlyFailed: number;
    };
    scheduler: AiHealthComponent & {
      activeSchedules: number;
      dueSchedules: number;
      failedSchedules: number;
      staleLocks: number;
    };
  };
  metrics: {
    totalRequests: number;
    successCount: number;
    errorCount: number;
    blockedCount: number;
    rateLimitedCount: number;
    timeoutCount: number;
    errorRate: number;
    averageDurationMs: number;
    p95DurationMs: number;
    totalTokens: number;
    quota: AiMetricsSummary["quotas"];
    estimatedCost: AiEstimatedCost;
    providerFailures: AiMetricsSummary["providerFailures"];
    recentErrors: AiMetricsSummary["recentErrors"];
    errorsByAgent: AiMetricsSummary["errorsByAgent"];
    errorsByEndpoint: AiMetricsSummary["errorsByEndpoint"];
    pendingApprovals: number;
    overdueApprovals: number;
  };
  resilience: AiProviderResilienceSnapshot;
  alerts: Array<{
    kind: string;
    severity: "MEDIA" | "ALTA";
    title: string;
    message: string;
  }>;
};
