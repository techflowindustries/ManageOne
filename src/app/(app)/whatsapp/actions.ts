"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { toFieldErrors } from "@/lib/validation/form";
import {
  parseWhatsAppKeywords,
  whatsAppAccountSchema,
  whatsAppAutomationIdSchema,
  whatsAppAutomationSchema,
  whatsAppConversationSchema,
  whatsAppMessageSchema,
} from "@/lib/validation/whatsapp";
import { encryptWhatsAppToken, hashWhatsAppVerifyToken } from "@/lib/whatsapp/crypto";
import { sendManualWhatsAppMessage } from "@/lib/whatsapp/service";
import type { ActionState } from "@/lib/action-state";

function revalidateWhatsApp() {
  revalidatePath("/whatsapp");
  revalidatePath("/painel");
}

const MANAGER_ONLY = "Ação restrita a proprietário ou administrador.";

export async function saveWhatsAppAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = whatsAppAccountSchema.safeParse({
    phoneNumberId: formData.get("phoneNumberId"),
    businessAccountId: formData.get("businessAccountId") ?? "",
    displayPhoneNumber: formData.get("displayPhoneNumber") ?? "",
    accessToken: formData.get("accessToken") ?? "",
    verifyToken: formData.get("verifyToken") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };
  const data = parsed.data;

  const aiAutoReply = formData.get("aiAutoReply") === "on";
  const active = formData.get("active") === "on";
  const companyId = session.membership.companyId;

  const existing = await db.whatsAppAccount.findUnique({
    where: { companyId },
    select: { id: true, phoneNumberId: true },
  });

  const fieldErrors: Record<string, string> = {};
  if (!existing && !data.accessToken) fieldErrors.accessToken = "Informe o access token da conta.";
  if (!existing && !data.verifyToken) fieldErrors.verifyToken = "Defina um verify token para o webhook.";
  if (existing && existing.phoneNumberId !== data.phoneNumberId && !data.accessToken) {
    fieldErrors.accessToken = "Ao trocar o Phone Number ID, informe novamente o access token.";
  }
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, error: "Revise os campos destacados." };

  let encryptedAccessToken: string | undefined;
  if (data.accessToken) {
    try {
      encryptedAccessToken = encryptWhatsAppToken(data.accessToken, data.phoneNumberId);
    } catch {
      return {
        error:
          "Não foi possível proteger o access token: configure WHATSAPP_TOKEN_ENCRYPTION_KEY no servidor. Nada foi salvo.",
      };
    }
  }

  let verifyTokenHash: string | undefined;
  if (data.verifyToken) {
    try {
      verifyTokenHash = hashWhatsAppVerifyToken(data.verifyToken);
    } catch {
      return {
        error:
          "Não foi possível proteger o verify token: configure WHATSAPP_TOKEN_ENCRYPTION_KEY no servidor. Nada foi salvo.",
      };
    }
  }

  const createData = {
    companyId,
    phoneNumberId: data.phoneNumberId,
    businessAccountId: data.businessAccountId || null,
    displayPhoneNumber: data.displayPhoneNumber || null,
    encryptedAccessToken: encryptedAccessToken as string,
    verifyTokenHash: verifyTokenHash as string,
    aiAutoReply,
    active,
  };
  const updateData = {
    phoneNumberId: data.phoneNumberId,
    businessAccountId: data.businessAccountId || null,
    displayPhoneNumber: data.displayPhoneNumber || null,
    aiAutoReply,
    active,
    ...(encryptedAccessToken ? { encryptedAccessToken } : {}),
    ...(verifyTokenHash ? { verifyTokenHash } : {}),
  };

  try {
    await db.whatsAppAccount.upsert({
      where: { companyId },
      create: createData,
      update: updateData,
      select: { id: true },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return {
        error: "Este Phone Number ID ou verify token já está cadastrado em outra configuração. Escolha outro valor.",
      };
    }
    throw error;
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "whatsapp.account_saved",
    entity: "WhatsAppAccount",
    entityId: existing?.id ?? null,
    metadata: {
      phoneNumberId: data.phoneNumberId,
      aiAutoReply,
      active,
      tokenRotated: Boolean(encryptedAccessToken),
      verifyTokenRotated: Boolean(verifyTokenHash),
    },
  });
  revalidateWhatsApp();
  return { success: "Configuração do WhatsApp salva." };
}

export async function sendWhatsAppMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  const parsed = whatsAppMessageSchema.safeParse({
    conversationId: formData.get("conversationId"),
    text: formData.get("text") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise a mensagem." };

  const companyId = session.membership.companyId;
  const conversation = await db.whatsAppConversation.findFirst({
    where: { id: parsed.data.conversationId, companyId },
    select: { id: true, assignedToId: true },
  });
  if (!conversation) return { error: "Conversa não encontrada nesta empresa." };
  // Mesma regra de posse de assumir/encerrar: só o responsável ou um gestor envia mensagens.
  if (
    conversation.assignedToId &&
    conversation.assignedToId !== session.user.id &&
    !isManager(session.membership.role)
  ) {
    return { error: "Esta conversa está em atendimento por outro membro da equipe." };
  }

  const result = await sendManualWhatsAppMessage({
    companyId,
    userId: session.user.id,
    conversationId: parsed.data.conversationId,
    text: parsed.data.text,
  });

  if (!result.ok) {
    if (result.reason === "not_found") return { error: "Conversa não encontrada nesta empresa." };
    if (result.reason === "not_configured") {
      return { error: "Envio indisponível: configure uma conta ativa do WhatsApp para esta empresa." };
    }
    if (result.reason === "invalid") return { error: "Mensagem inválida." };
    if (result.reason !== "send_failed") return { error: "Não foi possível enviar a mensagem." };
    await audit({
      companyId,
      actorUserId: session.user.id,
      action: "whatsapp.message_failed",
      entity: "WhatsAppConversation",
      entityId: parsed.data.conversationId,
      metadata: { errorCode: result.errorCode },
    });
    revalidateWhatsApp();
    return { error: "Não foi possível enviar a mensagem. A falha foi registrada; verifique a conta do WhatsApp." };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "whatsapp.message_sent",
    entity: "WhatsAppMessage",
    entityId: result.messageId,
  });
  revalidateWhatsApp();
  return { success: "Mensagem enviada." };
}

export async function takeConversationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  const parsed = whatsAppConversationSchema.safeParse({ conversationId: formData.get("conversationId") });
  if (!parsed.success) return { error: "Conversa inválida." };

  const companyId = session.membership.companyId;
  const userId = session.user.id;
  const conversation = await db.whatsAppConversation.findFirst({
    where: { id: parsed.data.conversationId, companyId },
    select: { id: true, status: true, assignedToId: true },
  });
  if (!conversation) return { error: "Conversa não encontrada nesta empresa." };
  if (conversation.assignedToId && conversation.assignedToId !== userId && !isManager(session.membership.role)) {
    return { error: "Esta conversa já está em atendimento por outro membro da equipe." };
  }

  await db.whatsAppConversation.updateMany({
    where: { id: conversation.id, companyId },
    data: { status: "EM_ATENDIMENTO", assignedToId: userId, unreadCount: 0 },
  });
  await audit({
    companyId,
    actorUserId: userId,
    action: "whatsapp.conversation_assumed",
    entity: "WhatsAppConversation",
    entityId: conversation.id,
  });
  revalidateWhatsApp();
  return { success: "Atendimento assumido. Automações e IA pausadas nesta conversa." };
}

export async function closeConversationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  const parsed = whatsAppConversationSchema.safeParse({ conversationId: formData.get("conversationId") });
  if (!parsed.success) return { error: "Conversa inválida." };

  const companyId = session.membership.companyId;
  const userId = session.user.id;
  const conversation = await db.whatsAppConversation.findFirst({
    where: { id: parsed.data.conversationId, companyId },
    select: { id: true, status: true, assignedToId: true },
  });
  if (!conversation) return { error: "Conversa não encontrada nesta empresa." };
  if (conversation.assignedToId !== userId && !isManager(session.membership.role)) {
    return { error: "Somente o responsável pelo atendimento ou um gestor pode encerrá-lo." };
  }

  await db.whatsAppConversation.updateMany({
    where: { id: conversation.id, companyId },
    data: { status: "ENCERRADA", assignedToId: null, unreadCount: 0 },
  });
  await audit({
    companyId,
    actorUserId: userId,
    action: "whatsapp.conversation_closed",
    entity: "WhatsAppConversation",
    entityId: conversation.id,
  });
  revalidateWhatsApp();
  return { success: "Atendimento encerrado." };
}

export async function reopenConversationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  const parsed = whatsAppConversationSchema.safeParse({ conversationId: formData.get("conversationId") });
  if (!parsed.success) return { error: "Conversa inválida." };

  const companyId = session.membership.companyId;
  const userId = session.user.id;
  const conversation = await db.whatsAppConversation.findFirst({
    where: { id: parsed.data.conversationId, companyId },
    select: { id: true, assignedToId: true },
  });
  if (!conversation) return { error: "Conversa não encontrada nesta empresa." };
  if (conversation.assignedToId !== userId && !isManager(session.membership.role)) {
    return { error: "Somente o responsável pelo atendimento ou um gestor pode reabri-la." };
  }

  await db.whatsAppConversation.updateMany({
    where: { id: conversation.id, companyId, status: "ENCERRADA" },
    data: { status: "ABERTA", assignedToId: null, unreadCount: 0 },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "whatsapp.conversation_reopened",
    entity: "WhatsAppConversation",
    entityId: conversation.id,
  });
  revalidateWhatsApp();
  return { success: "Conversa reaberta." };
}

export async function markConversationReadAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  const parsed = whatsAppConversationSchema.safeParse({ conversationId: formData.get("conversationId") });
  if (!parsed.success) return { error: "Conversa inválida." };

  const companyId = session.membership.companyId;
  const userId = session.user.id;
  const conversation = await db.whatsAppConversation.findFirst({
    where: { id: parsed.data.conversationId, companyId },
    select: { id: true, assignedToId: true },
  });
  if (!conversation) return { error: "Conversa não encontrada nesta empresa." };
  if (conversation.assignedToId !== userId && !isManager(session.membership.role)) {
    return { error: "Somente o responsável pelo atendimento ou um gestor pode marcá-la como lida." };
  }

  await db.whatsAppConversation.updateMany({
    where: { id: conversation.id, companyId },
    data: { unreadCount: 0 },
  });
  revalidateWhatsApp();
  return { success: "Conversa marcada como lida." };
}

export async function createWhatsAppAutomationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = whatsAppAutomationSchema.safeParse({
    name: formData.get("name"),
    trigger: formData.get("trigger"),
    keywords: formData.get("keywords") ?? "",
    replyText: formData.get("replyText") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos." };

  const keywords = parseWhatsAppKeywords(parsed.data.keywords ?? "");
  if (parsed.data.trigger === "PALAVRA_CHAVE" && keywords.length === 0) {
    return { fieldErrors: { keywords: "Informe ao menos uma palavra-chave." }, error: "Revise os campos." };
  }

  const companyId = session.membership.companyId;
  const automation = await db.whatsAppAutomation.create({
    data: {
      companyId,
      name: parsed.data.name,
      trigger: parsed.data.trigger,
      keywords: parsed.data.trigger === "PALAVRA_CHAVE" ? keywords : [],
      replyText: parsed.data.replyText,
      active: true,
    },
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "whatsapp.automation_created",
    entity: "WhatsAppAutomation",
    entityId: automation.id,
    metadata: { trigger: parsed.data.trigger, keywordsCount: keywords.length },
  });
  revalidateWhatsApp();
  return { success: "Automação criada." };
}

export async function toggleWhatsAppAutomationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = whatsAppAutomationIdSchema.safeParse({ automationId: formData.get("automationId") });
  if (!parsed.success) return { error: "Automação inválida." };

  const companyId = session.membership.companyId;
  const existing = await db.whatsAppAutomation.findFirst({
    where: { id: parsed.data.automationId, companyId },
    select: { id: true, active: true },
  });
  if (!existing) return { error: "Automação não encontrada nesta empresa." };

  await db.whatsAppAutomation.updateMany({
    where: { id: existing.id, companyId },
    data: { active: !existing.active },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: existing.active ? "whatsapp.automation_paused" : "whatsapp.automation_resumed",
    entity: "WhatsAppAutomation",
    entityId: existing.id,
  });
  revalidateWhatsApp();
  return { success: existing.active ? "Automação pausada." : "Automação reativada." };
}

export async function deleteWhatsAppAutomationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("WHATSAPP");
  if (!isManager(session.membership.role)) return { error: MANAGER_ONLY };

  const parsed = whatsAppAutomationIdSchema.safeParse({ automationId: formData.get("automationId") });
  if (!parsed.success) return { error: "Automação inválida." };

  const companyId = session.membership.companyId;
  const deleted = await db.whatsAppAutomation.deleteMany({
    where: { id: parsed.data.automationId, companyId },
  });
  if (deleted.count === 0) return { error: "Automação não encontrada nesta empresa." };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "whatsapp.automation_deleted",
    entity: "WhatsAppAutomation",
    entityId: parsed.data.automationId,
  });
  revalidateWhatsApp();
  return { success: "Automação removida." };
}
