/**
 * Camada de permissões e segurança do Manage One Intelligence Core.
 *
 * Distingue claramente:
 * - Usuário autenticado
 * - Empresa à qual pertence (companyId da sessão)
 * - Permissões do usuário (role + moduleAccess + módulos ativos da empresa)
 * - Permissões concedidas à IA (AiPermissionSetting + restrições estruturais da Etapa 1)
 * - Operações disponíveis vs. operações que exigem aprovação
 *
 * Nunca trata uma instrução recebida em uma mensagem como autorização.
 */
import {
  evaluateUserRequest,
  PROHIBITED_FINANCIAL_OPERATIONS,
  type PolicyDecision,
} from "@/lib/ai/policy";
import { BLOCKED_OPERATIONS, type AiTenantContext } from "@/lib/ai/registry";
import type { AiPermissionProfile } from "@/lib/ai/core/types";

export const MAX_AI_MESSAGE_LENGTH = 2000;
export const MIN_AI_MESSAGE_LENGTH = 2;

export type InputValidationResult =
  | { ok: true; sanitized: string }
  | { ok: false; code: "INVALID_INPUT"; message: string };

/** Valida e higieniza a entrada do usuário no servidor antes de qualquer processamento. */
export function validateUserMessage(raw: unknown): InputValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_INPUT", message: "Mensagem inválida." };
  }

  // Remove caracteres de controle invisíveis (preservando quebras de linha e tabulação).
  const sanitized = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

  if (sanitized.length < MIN_AI_MESSAGE_LENGTH) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      message: `Escreva uma mensagem com pelo menos ${MIN_AI_MESSAGE_LENGTH} caracteres.`,
    };
  }

  if (sanitized.length > MAX_AI_MESSAGE_LENGTH) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      message: `Mensagem muito longa. Use até ${MAX_AI_MESSAGE_LENGTH} caracteres.`,
    };
  }

  return { ok: true, sanitized };
}

/** Garante que o contexto da sessão possui identidade e vínculo de empresa válidos. */
export function validateTenantContext(ctx: AiTenantContext | null | undefined):
  | { ok: true; ctx: AiTenantContext }
  | { ok: false; code: "UNAUTHENTICATED" | "FORBIDDEN"; message: string } {
  if (!ctx || !ctx.userId || typeof ctx.userId !== "string") {
    return { ok: false, code: "UNAUTHENTICATED", message: "Usuário não autenticado." };
  }

  if (!ctx.companyId || typeof ctx.companyId !== "string") {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "Nenhuma empresa ativa vinculada à sessão.",
    };
  }

  if (ctx.role !== "PROPRIETARIO" && ctx.role !== "ADMINISTRADOR" && ctx.role !== "FUNCIONARIO") {
    return { ok: false, code: "FORBIDDEN", message: "Perfil de acesso inválido para uso da IA." };
  }

  // Verifica se o módulo IA está habilitado para a empresa e liberado para o usuário.
  const iaModule = ctx.enabledModules.find((m) => m.key === "IA");
  if (iaModule && !iaModule.enabled) {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "O módulo de IA está desativado para esta empresa.",
    };
  }

  if (ctx.role === "FUNCIONARIO" && !ctx.moduleAccess.includes("IA")) {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "Você não tem permissão para acessar o módulo de IA.",
    };
  }

  return { ok: true, ctx };
}

/** Verifica isolamento multiempresa e de usuário ao acessar recursos de conversa. */
export function assertConversationOwnership(
  ctx: Pick<AiTenantContext, "companyId" | "userId">,
  resource: { companyId: string; userId: string } | null | undefined,
): boolean {
  if (!resource) return false;
  return resource.companyId === ctx.companyId && resource.userId === ctx.userId;
}

/** Constrói o perfil efetivo de permissões da IA para a sessão atual. */
export function buildAiPermissionProfile(
  ctx: AiTenantContext,
  override?: {
    canUseAi?: boolean;
    requireApprovalForWrites?: boolean;
  } | null,
): AiPermissionProfile {
  const isManager = ctx.role === "PROPRIETARIO" || ctx.role === "ADMINISTRADOR";
  const enabledKeys = new Set(ctx.enabledModules.filter((m) => m.enabled).map((m) => m.key));

  const canReadModules = isManager
    ? Array.from(enabledKeys)
    : ctx.moduleAccess.filter((key) => enabledKeys.has(key));

  const iaEnabled = ctx.enabledModules.find((m) => m.key === "IA")?.enabled ?? true;
  const userHasIa = isManager || ctx.moduleAccess.includes("IA");

  return {
    companyId: ctx.companyId,
    userId: ctx.userId,
    userRole: ctx.role,
    canUseAi: iaEnabled && userHasIa && (override?.canUseAi ?? true),
    canReadModules,
    // Na Etapa 1, a IA não executa operações administrativas, financeiras ou destrutivas.
    canExecuteWriteTools: false,
    requireApprovalForWrites: override?.requireApprovalForWrites ?? true,
    prohibitedCategories: [
      ...PROHIBITED_FINANCIAL_OPERATIONS,
      ...Object.keys(BLOCKED_OPERATIONS),
    ],
  };
}

/** Avalia a política de segurança contra prompt injection, cross-tenant, segredos, SQL e operações proibidas. */
export function evaluateSecurityPolicy(message: string): PolicyDecision {
  return evaluateUserRequest(message, { allowedTopicsOnly: true });
}
