"use server";

import { revalidatePath } from "next/cache";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { aiContextFromSession, askAi, confirmAiAction, resetConversation } from "@/lib/services/ai";
import { SPECIALIZED_AGENT_IDS, type SpecializedAgentId } from "@/lib/ai/agents/types";
import type { ActionState } from "@/lib/action-state";

const MAX_QUESTION = 2000;

/**
 * A empresa e o usuário vêm exclusivamente da sessão autenticada.
 * Nenhum identificador de empresa é aceito do formulário.
 */
export async function askAiAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("IA");
  const question = String(formData.get("question") ?? "").trim();
  const rawAgentId = String(formData.get("agentId") ?? "").trim();
  const agentId = (SPECIALIZED_AGENT_IDS as readonly string[]).includes(rawAgentId)
    ? (rawAgentId as SpecializedAgentId)
    : null;

  if (question.length < 3) return { error: "Escreva uma pergunta com pelo menos 3 caracteres." };
  if (question.length > MAX_QUESTION) {
    return { error: "Pergunta muito longa. Use até 2000 caracteres." };
  }

  const ctx = aiContextFromSession(session);
  const outcome = await askAi(ctx, question, { agentId });

  if (!outcome.ok) {
    if (outcome.reason === "blocked") {
      return { error: outcome.message, blocked: true };
    }

    await audit({
      companyId: ctx.companyId,
      actorUserId: ctx.userId,
      action: "ai.request_blocked",
      entity: "AiConversation",
      metadata: { reason: outcome.reason },
    });
    return { error: outcome.message };
  }

  revalidatePath("/ia");
  return {
    success: outcome.proposal ? "Resposta recebida. Confirme a ação abaixo para executá-la." : "Resposta recebida.",
    proposal: outcome.proposal,
  };
}

/**
 * Executa a ação previamente proposta, somente após confirmação do usuário.
 * Tudo é revalidado no backend: allowlist, empresa da sessão, permissão, dados
 * e regras de negócio. Confirmação não permite ultrapassar proibições financeiras.
 */
export async function confirmAiActionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("IA");
  const tool = String(formData.get("tool") ?? "").trim();
  const rawPayload = String(formData.get("payload") ?? "");

  if (!tool || !rawPayload) return { error: "Ação inválida." };

  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawPayload) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("payload");
    args = parsed as Record<string, unknown>;
  } catch {
    return { error: "Não foi possível ler a ação proposta. Faça a pergunta novamente." };
  }

  const ctx = aiContextFromSession(session);
  const result = await confirmAiAction(ctx, tool, args);

  if (!result.ok) {
    return { error: result.message, blocked: true };
  }

  revalidatePath("/ia");
  revalidatePath("/lembretes");
  revalidatePath("/painel");
  return { success: result.message };
}

export async function resetConversationAction(): Promise<void> {
  const session = await requireModule("IA");
  await resetConversation(session.membership.companyId, session.user.id);
  revalidatePath("/ia");
}
