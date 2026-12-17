import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { monthKey, zonedDateTimeToUtc } from "@/lib/format";
import { computeAiUsage } from "@/lib/ai-limit";
import { CURRENT_PLAN } from "@/lib/plans";
import type { PolicyCategory } from "@/lib/ai/policy";
import {
  buildSnapshot,
  runAiTool,
  type AiSnapshot,
} from "@/lib/ai/tools";
import type { AiTenantContext, ToolPreview } from "@/lib/ai/registry";
import {
  getLatestConversation,
  intelligenceCore,
  resetUserConversations,
  resolveAiRuntimeConfig,
} from "@/lib/ai/core";
import type { MultiAgentMetadata, SpecializedAgentId } from "@/lib/ai/agents/types";

export type { AiSnapshot };
export { buildSnapshot };

export type AiProposal = ToolPreview;

export type AiOutcome =
  | {
      ok: true;
      answer: string;
      conversationId?: string;
      proposal?: AiProposal;
      multiAgent?: MultiAgentMetadata;
    }
  | {
      ok: false;
      reason: "not-configured" | "limit" | "error" | "blocked";
      message: string;
      category?: PolicyCategory;
    };

/** Monta o contexto da IA a partir da sessão autenticada. Nunca de formulário ou query. */
export function aiContextFromSession(session: {
  user: { id: string };
  membership: {
    companyId: string;
    role: string;
    moduleAccess: string[];
    company: { modules: { key: string; enabled: boolean }[] };
  };
}): AiTenantContext {
  return {
    companyId: session.membership.companyId,
    userId: session.user.id,
    role: session.membership.role as AiTenantContext["role"],
    moduleAccess: session.membership.moduleAccess,
    enabledModules: session.membership.company.modules.map((module) => ({
      key: module.key,
      enabled: module.enabled,
    })),
  };
}

export function aiConfigured(): boolean {
  return resolveAiRuntimeConfig().configured;
}

export async function getAiUsage(companyId: string, period = monthKey()) {
  const [settings, usage] = await Promise.all([
    db.companySettings.findUnique({ where: { companyId }, select: { aiMonthlyLimit: true } }),
    db.aiUsage.findUnique({ where: { companyId_period: { companyId, period } } }),
  ]);
  const limit = settings?.aiMonthlyLimit ?? CURRENT_PLAN.aiMonthlyLimit;
  const used = usage?.messageCount ?? 0;
  return { ...computeAiUsage(limit, used), period };
}

/**
 * Delega ao Manage One Intelligence Core preservando integralmente o contrato
 * esperado pela tela `/ia` e suas Server Actions.
 */
export async function askAi(
  ctx: AiTenantContext,
  question: string,
  options: {
    conversationId?: string | null;
    newConversation?: boolean;
    agentId?: SpecializedAgentId | null;
  } = {},
): Promise<AiOutcome> {
  const result = await intelligenceCore.process({
    ctx,
    message: question,
    conversationId: options.conversationId,
    newConversation: options.newConversation,
    agentId: options.agentId ?? null,
  });

  if (result.ok) {
    return {
      ok: true,
      answer: result.answer,
      conversationId: result.conversationId,
      proposal: result.proposal,
      multiAgent: result.meta.multiAgent,
    };
  }

  const mappedReason: "not-configured" | "limit" | "error" | "blocked" =
    result.reason === "not-configured"
      ? "not-configured"
      : result.reason === "limit" || result.reason === "rate-limit"
        ? "limit"
        : result.reason === "blocked" || result.reason === "forbidden"
          ? "blocked"
          : "error";

  return {
    ok: false,
    reason: mappedReason,
    message: result.message,
    category: result.category,
  };
}

/**
 * Confirmação explícita de uma ação proposta pela IA.
 * Revalida tudo do zero: identidade, empresa, permissão, dados e allowlist.
 */
export async function confirmAiAction(
  ctx: AiTenantContext,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const result = await runAiTool({ ...ctx, confirmed: true }, tool, args, { audit: true });

  if (!result.ok) {
    await audit({
      companyId: ctx.companyId,
      actorUserId: ctx.userId,
      action: "ai.action_refused",
      entity: "AiTool",
      entityId: tool.slice(0, 60),
      metadata: { tool: tool.slice(0, 60), reason: result.reason, rule: result.rule },
    });
    return { ok: false, message: result.message };
  }

  return { ok: true, message: "Ação confirmada e executada no sistema." };
}

export async function getConversation(companyId: string, userId: string) {
  return getLatestConversation({ companyId, userId }, 40);
}

export async function resetConversation(companyId: string, userId: string): Promise<void> {
  await resetUserConversations({ companyId, userId });
}

/** Lembrete de contexto usado no prompt da página (sem chamada externa). */
export function nextAiWindowStart(): Date {
  return zonedDateTimeToUtc(`${monthKey()}-01`, "00:00");
}
