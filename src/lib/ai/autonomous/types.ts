/**
 * Tipos puros do Manage One Autonomous Operations (Etapa 3).
 *
 * Sem dependências de banco, cookies ou `server-only`, para uso compartilhado
 * entre engine, serviços, rotas de API, UI e testes unitários.
 */
import type { AiRole, AiTenantContext } from "@/lib/ai/registry";
import type { SpecializedAgentId } from "@/lib/ai/agents/types";

export const AUTONOMOUS_TASK_STATUSES = [
  "PENDING",
  "PLANNING",
  "WAITING_APPROVAL",
  "APPROVED",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "PARTIALLY_COMPLETED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
] as const;

export type AutonomousTaskStatus = (typeof AUTONOMOUS_TASK_STATUSES)[number];

export const AUTONOMOUS_RISK_LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
export type AutonomousRiskLevel = (typeof AUTONOMOUS_RISK_LEVELS)[number];

export const AUTONOMOUS_APPROVAL_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
] as const;
export type AutonomousApprovalStatus = (typeof AUTONOMOUS_APPROVAL_STATUSES)[number];

export const AUTONOMOUS_SCHEDULE_FREQUENCIES = [
  "ONCE",
  "DAILY",
  "WEEKLY",
  "MONTHLY",
] as const;
export type AutonomousScheduleFrequency = (typeof AUTONOMOUS_SCHEDULE_FREQUENCIES)[number];

/**
 * Níveis de autonomia configuráveis por empresa (Nível 0 a Nível 3).
 * Nunca existe autonomia irrestrita.
 */
export type AutonomyLevel = 0 | 1 | 2 | 3;

export const AUTONOMY_LEVEL_LABELS: Record<
  AutonomyLevel,
  { name: string; summary: string }
> = {
  0: {
    name: "Nível 0 — Somente consultas",
    summary: "A IA apenas consulta dados e gera análises. Nenhuma alteração é executada.",
  },
  1: {
    name: "Nível 1 — Assistido",
    summary: "A IA elabora planos e prepara operações, mas exige aprovação humana antes de executar alterações.",
  },
  2: {
    name: "Nível 2 — Autonomia limitada",
    summary: "Executa automaticamente operações internas de baixo risco autorizadas. Alterações de negócio exigem aprovação.",
  },
  3: {
    name: "Nível 3 — Autonomia avançada",
    summary: "Executa operações de baixo e médio risco dentro das políticas e limites da empresa. Alto risco sempre exige aprovação.",
  },
};

export type OperationCategory =
  | "READ"
  | "INTERNAL_LOW_RISK"
  | "BUSINESS_REQUIRES_APPROVAL";

export type AutonomousPolicyConfig = {
  companyId: string;
  policyVersion: number;
  autonomyLevel: AutonomyLevel;
  enabled: boolean;
  allowedAgents: string[];
  allowedOperations: string[];
  approvalRequiredOps: string[];
  maxFinancialCents: number;
  maxQuantityPerOperation: number;
  maxConcurrentTasks: number;
  maxStepsPerPlan: number;
  maxDailyExecutions: number;
  maxExternalMessagesDay: number;
  maxScheduledAutomations: number;
  allowedHoursStart: number;
  allowedHoursEnd: number;
  allowedDaysOfWeek: number[];
  allowedChannels: string[];
  approverRoles: AiRole[];
  notifyOnApproval: boolean;
  notifyOnCompletion: boolean;
  notifyOnFailure: boolean;
  emergencyStop: boolean;
};

export const DEFAULT_AUTONOMOUS_POLICY: Omit<AutonomousPolicyConfig, "companyId"> = {
  policyVersion: 1,
  autonomyLevel: 1,
  enabled: true,
  allowedAgents: [],
  allowedOperations: [],
  approvalRequiredOps: [],
  maxFinancialCents: 0,
  maxQuantityPerOperation: 50,
  maxConcurrentTasks: 3,
  maxStepsPerPlan: 6,
  maxDailyExecutions: 30,
  maxExternalMessagesDay: 0,
  maxScheduledAutomations: 10,
  allowedHoursStart: 0,
  allowedHoursEnd: 23,
  allowedDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
  allowedChannels: ["INTERNAL"],
  approverRoles: ["PROPRIETARIO", "ADMINISTRADOR"],
  notifyOnApproval: true,
  notifyOnCompletion: true,
  notifyOnFailure: true,
  emergencyStop: false,
};

export type OperationExecutionContext = {
  tenant: AiTenantContext;
  correlationId: string;
  taskId: string;
  stepId: string;
  idempotencyKey: string;
  approvedByUserId?: string | null;
};

export type OperationExecutionOutcome = {
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  previousState?: Record<string, unknown> | null;
  nextState?: Record<string, unknown> | null;
  reversible?: boolean;
  errorMessage?: string;
};

export type OperationImpactPreview = {
  changesSummary: string[];
  recipientsSummary?: string | null;
  estimatedImpact: string;
  risks: string[];
  financialCents?: number;
  quantity?: number;
};

export type PlannedStepDraft = {
  stepOrder: number;
  operationId: string;
  agentId: SpecializedAgentId;
  description: string;
  parameters: Record<string, unknown>;
  dependsOnOrders: number[];
};

export type TaskPlanDraft = {
  title: string;
  planSummary: string;
  primaryAgentId: SpecializedAgentId;
  participatingAgentIds: SpecializedAgentId[];
  moduleKey: string | null;
  priority: "BAIXA" | "MEDIA" | "ALTA" | "URGENTE";
  steps: PlannedStepDraft[];
  unsupportedActions: string[];
};

export type PolicyDecision =
  | {
      allowed: true;
      mode: "AUTO_EXECUTE" | "REQUIRES_APPROVAL";
      effectiveRisk: AutonomousRiskLevel;
      reason: string;
    }
  | {
      allowed: false;
      code:
        | "POLICY_DISABLED"
        | "EMERGENCY_STOP"
        | "FORBIDDEN_OPERATION"
        | "OUTSIDE_SCHEDULE_WINDOW"
        | "AUTONOMY_LEVEL_BLOCKED"
        | "AGENT_NOT_ALLOWED"
        | "OPERATION_NOT_ALLOWED"
        | "ROLE_DENIED"
        | "MODULE_DENIED"
        | "FINANCIAL_LIMIT_EXCEEDED"
        | "QUANTITY_LIMIT_EXCEEDED"
        | "DAILY_LIMIT_EXCEEDED"
        | "CONCURRENCY_LIMIT_EXCEEDED";
      reason: string;
    };

export type AutonomousDashboardStats = {
  running: number;
  completed: number;
  waitingApproval: number;
  failed: number;
  partiallyCompleted: number;
  scheduledActive: number;
  successRate: number;
  averageDurationMs: number;
};

export type AutonomousOperationPublicMeta = {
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
};
