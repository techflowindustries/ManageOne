/**
 * AutonomousPolicyEngine, ActionRiskEvaluator e ActionPermissionEngine (Etapa 3).
 *
 * Módulo puro (sem banco) responsável por:
 * - Hash determinístico SHA-256 dos parâmetros para integridade de aprovação.
 * - Bloqueio estrutural de operações proibidas (Categoria D).
 * - Validação de permissões de usuário, módulo, janela de horário e limites.
 * - Decisão final entre AUTO_EXECUTE, REQUIRES_APPROVAL ou bloqueio.
 */
import { createHash } from "node:crypto";
import type { AiTenantContext } from "@/lib/ai/registry";
import type {
  AutonomousOperationPublicMeta,
  AutonomousPolicyConfig,
  AutonomousRiskLevel,
  PolicyDecision,
} from "@/lib/ai/autonomous/types";

const FORBIDDEN_OPERATION_PATTERNS = [
  /(^|[_\-\s])(delete|drop|truncate|purge|destroy|erase)(?=$|[_\-\s])/i,
  /(^|[_\-\s])(transfer|pix|boleto|payment|charge|refund|estorno|cobrar|pagar)(?=$|[_\-\s])/i,
  /(^|[_\-\s])(grant_admin|elevate_role|change_role|admin_permission|modify_secret|rotate_key)(?=$|[_\-\s])/i,
  /(^|[_\-\s])(sql|exec|shell|eval|cross_tenant)(?=$|[_\-\s])/i,
];

export function isForbiddenAutonomousOperation(operationId: string): boolean {
  const normalized = operationId.trim().toLowerCase();
  if (!normalized) return true;
  return FORBIDDEN_OPERATION_PATTERNS.some((re) => re.test(normalized));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Gera hash SHA-256 estável dos parâmetros validados de uma etapa.
 * Qualquer alteração nos parâmetros após a aprovação invalida o hash.
 */
export function computeParametersHash(
  operationId: string,
  parameters: Record<string, unknown>,
): string {
  const payload = JSON.stringify({
    operationId,
    parameters: canonicalize(parameters),
  });
  return createHash("sha256").update(payload).digest("hex");
}

export function hasTenantModuleAccess(
  ctx: AiTenantContext,
  moduleKey: string | null,
): boolean {
  if (!moduleKey) return true;
  const companyMod = ctx.enabledModules.find((m) => m.key === moduleKey);
  if (companyMod && !companyMod.enabled) return false;
  if (ctx.role === "PROPRIETARIO" || ctx.role === "ADMINISTRADOR") return true;
  return ctx.moduleAccess.includes(moduleKey);
}

export function isWithinScheduleWindow(
  policy: AutonomousPolicyConfig,
  now: Date = new Date(),
  timezone = "America/Sao_Paulo",
): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    hour12: false,
    weekday: "short",
  }).formatToParts(now);

  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "12";
  const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const hour = Number(hourStr) % 24;
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const dayOfWeek = weekdayMap[weekdayStr] ?? 1;

  if (
    policy.allowedDaysOfWeek.length > 0 &&
    !policy.allowedDaysOfWeek.includes(dayOfWeek)
  ) {
    return false;
  }

  if (policy.allowedHoursStart <= policy.allowedHoursEnd) {
    return hour >= policy.allowedHoursStart && hour <= policy.allowedHoursEnd;
  }
  // Janela que cruza meia-noite (ex.: 22h às 06h)
  return hour >= policy.allowedHoursStart || hour <= policy.allowedHoursEnd;
}

export function evaluateEffectiveRisk(
  operation: AutonomousOperationPublicMeta,
  impact: { financialCents?: number; quantity?: number } = {},
): AutonomousRiskLevel {
  if (operation.riskLevel === "HIGH") return "HIGH";
  if ((impact.financialCents ?? 0) >= 500_00) return "HIGH";
  if ((impact.quantity ?? 0) >= 50) return "HIGH";
  if (operation.riskLevel === "MEDIUM") return "MEDIUM";
  return "LOW";
}

/**
 * Avalia se uma operação pode ser executada automaticamente, exige aprovação humana
 * ou deve ser bloqueada pelas políticas da empresa e permissões reais do usuário.
 */
export function evaluateOperationPolicy(input: {
  ctx: AiTenantContext;
  policy: AutonomousPolicyConfig;
  operation: AutonomousOperationPublicMeta;
  agentId: string;
  impact?: { financialCents?: number; quantity?: number };
  now?: Date;
  timezone?: string;
}): PolicyDecision {
  const { ctx, policy, operation, agentId, impact } = input;

  // 1) Bloqueio global intransponível (Categoria D).
  if (isForbiddenAutonomousOperation(operation.id)) {
    return {
      allowed: false,
      code: "FORBIDDEN_OPERATION",
      reason: "Operação proibida para execução autônoma pela política global de segurança.",
    };
  }

  if (!operation.available) {
    return {
      allowed: false,
      code: "OPERATION_NOT_ALLOWED",
      reason: operation.unavailableReason ?? "Operação indisponível neste ambiente.",
    };
  }

  // 2) Emergência e status da política da empresa.
  if (policy.emergencyStop) {
    return {
      allowed: false,
      code: "EMERGENCY_STOP",
      reason: "Interrupção de emergência ativa nas configurações de autonomia da empresa.",
    };
  }

  if (!policy.enabled) {
    return {
      allowed: false,
      code: "POLICY_DISABLED",
      reason: "As Operações Autônomas estão desativadas nas configurações da empresa.",
    };
  }

  // 3) Permissões individuais do usuário (a política da empresa nunca pode ultrapassá-las).
  if (!operation.requiredRoles.includes(ctx.role)) {
    return {
      allowed: false,
      code: "ROLE_DENIED",
      reason: "Seu perfil de usuário não possui permissão para esta operação.",
    };
  }

  if (!hasTenantModuleAccess(ctx, operation.moduleKey)) {
    return {
      allowed: false,
      code: "MODULE_DENIED",
      reason: `Módulo ${operation.moduleKey ?? "necessário"} desabilitado ou sem acesso para o usuário.`,
    };
  }

  // 4) Listas de permissão configuradas pela empresa.
  if (policy.allowedAgents.length > 0 && !policy.allowedAgents.includes(agentId)) {
    return {
      allowed: false,
      code: "AGENT_NOT_ALLOWED",
      reason: `O agente "${agentId}" não está autorizado nas políticas de autonomia da empresa.`,
    };
  }

  if (
    operation.category !== "READ" &&
    policy.allowedOperations.length > 0 &&
    !policy.allowedOperations.includes(operation.id)
  ) {
    return {
      allowed: false,
      code: "OPERATION_NOT_ALLOWED",
      reason: `A operação "${operation.name}" não está liberada nas políticas de autonomia da empresa.`,
    };
  }

  // 5) Consultas (Categoria A) sempre podem rodar automaticamente se o usuário tem leitura.
  if (operation.category === "READ") {
    return {
      allowed: true,
      mode: "AUTO_EXECUTE",
      effectiveRisk: "LOW",
      reason: "Operação de consulta somente leitura autorizada.",
    };
  }

  // 6) Janela de dias/horários permitidos para operações com escrita.
  if (!isWithinScheduleWindow(policy, input.now, input.timezone)) {
    return {
      allowed: false,
      code: "OUTSIDE_SCHEDULE_WINDOW",
      reason: "Fora do horário ou dia permitido nas configurações de autonomia da empresa.",
    };
  }

  // 7) Limites financeiros e de quantidade.
  const financialCents = impact?.financialCents ?? 0;
  if (financialCents > 0 && policy.maxFinancialCents > 0 && financialCents > policy.maxFinancialCents) {
    return {
      allowed: false,
      code: "FINANCIAL_LIMIT_EXCEEDED",
      reason: "O valor estimado ultrapassa o limite financeiro configurado na política de autonomia.",
    };
  }

  const qty = impact?.quantity ?? 0;
  if (qty > 0 && policy.maxQuantityPerOperation > 0 && qty > policy.maxQuantityPerOperation) {
    return {
      allowed: false,
      code: "QUANTITY_LIMIT_EXCEEDED",
      reason: `A quantidade (${qty}) ultrapassa o limite configurado (${policy.maxQuantityPerOperation}).`,
    };
  }

  // 8) Regras dos Níveis 0, 1, 2 e 3.
  const effectiveRisk = evaluateEffectiveRisk(operation, impact);

  if (policy.autonomyLevel === 0) {
    return {
      allowed: false,
      code: "AUTONOMY_LEVEL_BLOCKED",
      reason: "Nível 0 (Somente consultas) ativo: nenhuma alteração pode ser executada.",
    };
  }

  // Se a empresa marcou explicitamente a operação como exigindo aprovação, sempre pede aprovação.
  if (policy.approvalRequiredOps.includes(operation.id)) {
    return {
      allowed: true,
      mode: "REQUIRES_APPROVAL",
      effectiveRisk,
      reason: "Aprovação obrigatória configurada pela empresa para esta operação.",
    };
  }

  // Alto risco SEMPRE exige aprovação (mesmo no Nível 3).
  if (effectiveRisk === "HIGH") {
    return {
      allowed: true,
      mode: "REQUIRES_APPROVAL",
      effectiveRisk,
      reason: "Operações de alto risco sempre exigem aprovação humana.",
    };
  }

  // Nível 1 (Assistido): toda alteração exige aprovação humana.
  if (policy.autonomyLevel === 1) {
    return {
      allowed: true,
      mode: "REQUIRES_APPROVAL",
      effectiveRisk,
      reason: "Nível 1 (Assistido): aprovação humana obrigatória antes da execução.",
    };
  }

  // Nível 2 (Autonomia limitada): baixo risco interno roda automático; médio risco exige aprovação.
  if (policy.autonomyLevel === 2) {
    if (
      operation.category === "INTERNAL_LOW_RISK" &&
      effectiveRisk === "LOW" &&
      operation.supportsAutoExecution
    ) {
      return {
        allowed: true,
        mode: "AUTO_EXECUTE",
        effectiveRisk,
        reason: "Nível 2 (Autonomia limitada): operação interna de baixo risco autorizada automaticamente.",
      };
    }
    return {
      allowed: true,
      mode: "REQUIRES_APPROVAL",
      effectiveRisk,
      reason: "Nível 2: operação de negócio requer aprovação humana.",
    };
  }

  // Nível 3 (Autonomia avançada): baixo e médio risco dentro das políticas rodam automaticamente
  // quando a operação suporta execução automática; caso contrário pede aprovação.
  if (
    (effectiveRisk === "LOW" || effectiveRisk === "MEDIUM") &&
    operation.supportsAutoExecution
  ) {
    return {
      allowed: true,
      mode: "AUTO_EXECUTE",
      effectiveRisk,
      reason: "Nível 3 (Autonomia avançada): execução autorizada dentro dos limites da política.",
    };
  }

  return {
    allowed: true,
    mode: "REQUIRES_APPROVAL",
    effectiveRisk,
    reason: "Operação requer aprovação humana explícita antes de ser executada.",
  };
}
