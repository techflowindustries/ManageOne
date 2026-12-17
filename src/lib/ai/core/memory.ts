import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { redactSecrets } from "@/lib/ai/policy";
import type { AgentDomain, AiProviderMessage } from "@/lib/ai/core/types";

export type TenantUserScope = {
  companyId: string;
  userId: string;
};

export type ConversationSummary = {
  id: string;
  title: string;
  agentDomain: string | null;
  createdAt: Date;
  updatedAt: Date;
  lastMessageAt: Date | null;
};

export type ContextWindowOptions = {
  maxMessages: number;
  maxChars: number;
};

/**
 * Limita o histórico enviado ao modelo respeitando:
 * 1. Número máximo de mensagens (`maxMessages`)
 * 2. Orçamento máximo de caracteres (`maxChars`), mantendo sempre as mensagens mais recentes.
 */
export function trimContextMessages(
  messages: AiProviderMessage[],
  options: ContextWindowOptions,
): AiProviderMessage[] {
  const maxMessages = Math.max(1, Math.trunc(options.maxMessages));
  const maxChars = Math.max(500, Math.trunc(options.maxChars));

  const recent = messages.slice(-maxMessages);
  const selected: AiProviderMessage[] = [];
  let charBudget = 0;

  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const item = recent[i]!;
    const len = item.content.length;
    if (selected.length > 0 && charBudget + len > maxChars) {
      break;
    }
    selected.push(
      len > maxChars
        ? { role: item.role, content: item.content.slice(0, maxChars) }
        : item,
    );
    charBudget += Math.min(len, maxChars);
  }

  return selected.reverse();
}

/** Cria uma nova conversa isolada para o usuário dentro da empresa da sessão. */
export async function createConversation(
  scope: TenantUserScope,
  options: { title?: string; agentDomain?: AgentDomain } = {},
) {
  const safeTitle = redactSecrets((options.title || "Nova conversa").trim()).slice(0, 80) || "Nova conversa";
  return db.aiConversation.create({
    data: {
      companyId: scope.companyId,
      userId: scope.userId,
      title: safeTitle,
      agentDomain: options.agentDomain ?? "geral",
    },
    select: {
      id: true,
      companyId: true,
      userId: true,
      title: true,
      agentDomain: true,
      createdAt: true,
      updatedAt: true,
      lastMessageAt: true,
    },
  });
}

/** Lista conversas ativas pertencentes exclusivamente à empresa e ao usuário da sessão. */
export async function listConversations(
  scope: TenantUserScope,
  limit = 20,
): Promise<ConversationSummary[]> {
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  return db.aiConversation.findMany({
    where: {
      companyId: scope.companyId,
      userId: scope.userId,
      archivedAt: null,
    },
    orderBy: { updatedAt: "desc" },
    take: safeLimit,
    select: {
      id: true,
      title: true,
      agentDomain: true,
      createdAt: true,
      updatedAt: true,
      lastMessageAt: true,
    },
  });
}

/** Recupera uma conversa específica verificando isolamento de empresa e usuário. */
export async function getConversationById(
  scope: TenantUserScope,
  conversationId: string,
  messageLimit = 40,
) {
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(messageLimit)));
  return db.aiConversation.findFirst({
    where: {
      id: conversationId,
      companyId: scope.companyId,
      userId: scope.userId,
      archivedAt: null,
    },
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
        take: safeLimit,
      },
    },
  });
}

/** Recupera a conversa mais recente do usuário dentro da empresa da sessão. */
export async function getLatestConversation(scope: TenantUserScope, messageLimit = 40) {
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(messageLimit)));
  return db.aiConversation.findFirst({
    where: {
      companyId: scope.companyId,
      userId: scope.userId,
      archivedAt: null,
    },
    orderBy: { updatedAt: "desc" },
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
        take: safeLimit,
      },
    },
  });
}

/**
 * Resolve ou cria a conversa alvo para uma nova mensagem.
 * Se `conversationId` for informado e não pertencer ao usuário+empresa, retorna `null`
 * (bloqueando tentativa de acesso cruzado).
 */
export async function resolveOrCreateConversation(
  scope: TenantUserScope,
  options: {
    conversationId?: string | null;
    newConversation?: boolean;
    initialTitle: string;
    agentDomain?: AgentDomain;
  },
): Promise<{ id: string; isNew: boolean } | null> {
  if (options.newConversation) {
    const created = await createConversation(scope, {
      title: options.initialTitle,
      agentDomain: options.agentDomain,
    });
    return { id: created.id, isNew: true };
  }

  if (options.conversationId) {
    const existing = await db.aiConversation.findFirst({
      where: {
        id: options.conversationId,
        companyId: scope.companyId,
        userId: scope.userId,
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!existing) return null;
    return { id: existing.id, isNew: false };
  }

  const latest = await db.aiConversation.findFirst({
    where: {
      companyId: scope.companyId,
      userId: scope.userId,
      archivedAt: null,
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });

  if (latest) return { id: latest.id, isNew: false };

  const created = await createConversation(scope, {
    title: options.initialTitle,
    agentDomain: options.agentDomain,
  });
  return { id: created.id, isNew: true };
}

/** Carrega a janela limitada de contexto histórico da conversa (já validada por tenant+user). */
export async function getConversationContextWindow(
  scope: TenantUserScope,
  conversationId: string,
  options: ContextWindowOptions,
): Promise<AiProviderMessage[]> {
  const rows = await db.aiMessage.findMany({
    where: {
      conversationId,
      conversation: {
        companyId: scope.companyId,
        userId: scope.userId,
        archivedAt: null,
      },
    },
    orderBy: { createdAt: "desc" },
    take: Math.max(1, Math.trunc(options.maxMessages)),
    select: { role: true, content: true },
  });

  const chronological: AiProviderMessage[] = rows.reverse().map((row) => ({
    role: row.role === "USER" ? "user" : row.role === "SYSTEM" ? "system" : "assistant",
    content: row.content,
  }));

  return trimContextMessages(chronological, options);
}

/** Persiste a troca (mensagem do usuário + resposta do assistente) com redação de segredos. */
export async function persistConversationExchange(
  scope: TenantUserScope,
  conversationId: string,
  exchange: {
    userContent: string;
    assistantContent: string;
    provider: string;
    model: string;
    inputTokens: number | null;
    outputTokens: number | null;
    latencyMs: number;
    updateTitleIfEmpty?: boolean;
    metadata?: Prisma.InputJsonValue;
  },
): Promise<void> {
  const now = new Date();
  const safeUserContent = redactSecrets(exchange.userContent);

  await db.$transaction(async (tx) => {
    // Revalida propriedade dentro da transação.
    const owned = await tx.aiConversation.findFirst({
      where: { id: conversationId, companyId: scope.companyId, userId: scope.userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error("Conversa não encontrada ou não pertence à sessão.");
    }

    await tx.aiMessage.create({
      data: {
        conversationId,
        role: "USER",
        content: safeUserContent,
      },
    });

    await tx.aiMessage.create({
      data: {
        conversationId,
        role: "ASSISTANT",
        content: exchange.assistantContent,
        provider: exchange.provider,
        model: exchange.model,
        inputTokens: exchange.inputTokens,
        outputTokens: exchange.outputTokens,
        latencyMs: exchange.latencyMs,
        metadata: exchange.metadata,
      },
    });

    await tx.aiConversation.update({
      where: { id: conversationId },
      data: {
        updatedAt: now,
        lastMessageAt: now,
        ...(exchange.updateTitleIfEmpty ? { title: safeUserContent.slice(0, 60) } : {}),
      },
    });
  });
}

/** Arquiva (soft-delete) uma conversa específica do usuário na empresa. */
export async function archiveConversation(
  scope: TenantUserScope,
  conversationId: string,
): Promise<boolean> {
  const result = await db.aiConversation.updateMany({
    where: {
      id: conversationId,
      companyId: scope.companyId,
      userId: scope.userId,
      archivedAt: null,
    },
    data: { archivedAt: new Date() },
  });
  return result.count > 0;
}

/** Remove conversas do usuário na empresa (compatibilidade com resetConversation). */
export async function resetUserConversations(scope: TenantUserScope): Promise<void> {
  await db.aiConversation.deleteMany({
    where: {
      companyId: scope.companyId,
      userId: scope.userId,
    },
  });
}
