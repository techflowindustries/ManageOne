"use server";

import { revalidatePath } from "next/cache";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { askAi, resetConversation } from "@/lib/services/ai";
import type { ActionState } from "@/lib/action-state";

export async function askAiAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("IA");
  const question = String(formData.get("question") ?? "").trim();

  if (question.length < 3) return { error: "Escreva uma pergunta com pelo menos 3 caracteres." };
  if (question.length > 2000) return { error: "Pergunta muito longa. Use até 2000 caracteres." };

  const outcome = await askAi({
    companyId: session.membership.companyId,
    userId: session.user.id,
    question,
  });

  if (!outcome.ok) {
    await audit({
      companyId: session.membership.companyId,
      actorUserId: session.user.id,
      action: "ai.request_blocked",
      entity: "AiConversation",
      metadata: { reason: outcome.reason },
    });
    return { error: outcome.message };
  }

  await audit({
    companyId: session.membership.companyId,
    actorUserId: session.user.id,
    action: "ai.message_sent",
    entity: "AiConversation",
    metadata: { length: question.length },
  });

  revalidatePath("/ia");
  return { success: "Resposta recebida." };
}

export async function resetConversationAction(): Promise<void> {
  const session = await requireModule("IA");
  await resetConversation(session.membership.companyId, session.user.id);
  revalidatePath("/ia");
}
