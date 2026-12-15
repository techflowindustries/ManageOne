import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AI_BASE_URL, AI_CONFIGURED, AI_MODEL, AI_TIMEOUT_MS } from "@/lib/config";
import { monthKey, zonedDateTimeToUtc } from "@/lib/format";
import { computeAiUsage } from "@/lib/ai-limit";
import {
  buildSystemPrompt,
  evaluateUserRequest,
  extractProposal,
  guardModelOutput,
  redactSecrets,
  type PolicyCategory,
} from "@/lib/ai/policy";
import {
  buildSnapshot,
  previewToolCall,
  runAiTool,
  type AiSnapshot,
} from "@/lib/ai/tools";
import type { AiTenantContext, ToolPreview } from "@/lib/ai/registry";

export type { AiSnapshot };
export { buildSnapshot };

export type AiProposal = ToolPreview;

export type AiOutcome =
  | { ok: true; answer: string; proposal?: AiProposal }
  | { ok: false; reason: "not-configured" | "limit" | "error" | "blocked"; message: string; category?: PolicyCategory };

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
    enabledModules: session.membership.company.modules.map((module) => ({ key: module.key, enabled: module.enabled })),
  };
}

export function aiConfigured(): boolean {
  return AI_CONFIGURED;
}

export async function getAiUsage(companyId: string, period = monthKey()) {
  const [settings, usage] = await Promise.all([
    db.companySettings.findUnique({ where: { companyId }, select: { aiMonthlyLimit: true } }),
    db.aiUsage.findUnique({ where: { companyId_period: { companyId, period } } }),
  ]);
  const limit = settings?.aiMonthlyLimit ?? 100;
  const used = usage?.messageCount ?? 0;
  return { ...computeAiUsage(limit, used), period };
}

/**
 * Reserva uma unidade de cota em uma escrita condicional no banco.
 * O UPDATE é atômico: solicitações concorrentes não conseguem ultrapassar o limite.
 */
async function reserveAiUsage(companyId: string, period: string, limit: number): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await tx.aiUsage.upsert({
      where: { companyId_period: { companyId, period } },
      create: { companyId, period, messageCount: 0 },
      update: {},
    });

    const reserved = await tx.aiUsage.updateMany({
      where: { companyId, period, messageCount: { lt: limit } },
      data: { messageCount: { increment: 1 } },
    });
    return reserved.count === 1;
  });
}

/** Devolve a reserva quando a chamada ao provedor não produz uma resposta utilizável. */
async function releaseAiUsage(companyId: string, period: string): Promise<void> {
  try {
    await db.aiUsage.updateMany({
      where: { companyId, period, messageCount: { gt: 0 } },
      data: { messageCount: { decrement: 1 } },
    });
  } catch (error) {
    console.error("[ai] falha ao devolver reserva de cota", error);
  }
}

/**
 * Chama um endpoint compatível com OpenAI Chat Completions.
 *
 * A segurança não depende do modelo:
 * 1. A política é avaliada antes da chamada e pode recusar sem gastar cota.
 * 2. O resumo é montado por ferramentas da allowlist, com a empresa da sessão.
 * 3. A resposta do modelo passa por uma guarda de saída antes de ser exibida.
 * 4. Ações de escrita só são propostas; execução exige confirmação e nova validação.
 */
export async function askAi(ctx: AiTenantContext, question: string): Promise<AiOutcome> {
  if (!AI_CONFIGURED) {
    return {
      ok: false,
      reason: "not-configured",
      message: "A IA não está ativada neste ambiente. Configure AI_BASE_URL, AI_API_KEY e AI_MODEL no servidor.",
    };
  }

  // 1) Política de segurança. Falha aqui é resposta fixa, sem chamada ao provedor.
  const decision = evaluateUserRequest(question);
  if (!decision.allowed) {
    await audit({
      companyId: ctx.companyId,
      actorUserId: ctx.userId,
      action: "ai.request_blocked",
      entity: "AiConversation",
      metadata: { category: decision.category, rule: decision.rule, outcome: "refused_by_policy" },
    });
    return { ok: false, reason: "blocked", message: decision.message, category: decision.category };
  }

  const usage = await getAiUsage(ctx.companyId);
  if (usage.limit <= 0) {
    return { ok: false, reason: "limit", message: "O uso da IA está desativado nas configurações da empresa." };
  }
  if (usage.used >= usage.limit) {
    return {
      ok: false,
      reason: "limit",
      message: `Limite mensal de ${usage.limit} mensagens atingido. Ajuste o limite em Configurações ou aguarde o próximo mês.`,
    };
  }

  // 2) Resumo exclusivamente por ferramentas autorizadas, vinculadas à sessão.
  const snapshot = await buildSnapshot(ctx);

  const conversation =
    (await db.aiConversation.findFirst({
      where: { companyId: ctx.companyId, userId: ctx.userId },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    })) ??
    (await db.aiConversation.create({
      data: { companyId: ctx.companyId, userId: ctx.userId, title: redactSecrets(question).slice(0, 60) },
      select: { id: true },
    }));

  const history = await db.aiMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { role: true, content: true },
  });

  const messages = [
    { role: "system" as const, content: buildSystemPrompt(snapshot, snapshot.empresa.nome || "sua empresa") },
    ...history.reverse().map((message) => ({
      role: message.role === "USER" ? ("user" as const) : ("assistant" as const),
      content: message.content,
    })),
    { role: "user" as const, content: question },
  ];

  let quotaReserved = false;
  try {
    const reserved = await reserveAiUsage(ctx.companyId, usage.period, usage.limit);
    if (!reserved) {
      return {
        ok: false,
        reason: "limit",
        message: `Limite mensal de ${usage.limit} mensagens atingido. Ajuste o limite em Configurações ou aguarde o próximo mês.`,
      };
    }
    quotaReserved = true;

    const response = await fetch(`${AI_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
      },
      body: JSON.stringify({ model: AI_MODEL, messages, temperature: 0.2, max_tokens: 700 }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });

    if (!response.ok) {
      await releaseAiUsage(ctx.companyId, usage.period);
      quotaReserved = false;
      console.error("[ai] resposta do provedor", response.status);
      await audit({
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "ai.provider_error",
        entity: "AiConversation",
        metadata: { status: response.status },
      });
      return { ok: false, reason: "error", message: "O provedor de IA retornou um erro. Tente novamente em instantes." };
    }

    const payload = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const raw = payload.choices?.[0]?.message?.content?.trim();
    if (!raw) {
      await releaseAiUsage(ctx.companyId, usage.period);
      quotaReserved = false;
      return { ok: false, reason: "error", message: "A IA não retornou uma resposta. Tente novamente." };
    }

    // 3) A proposta é lida do texto bruto ANTES de qualquer limpeza, para não
    //    corromper o bloco JSON. Em seguida a resposta passa pela guarda de saída.
    const extracted = extractProposal(raw);
    const guarded = guardModelOutput(extracted.text);

    let finalAnswer = guarded.text;

    if (!guarded.safe) {
      await audit({
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "ai.response_blocked",
        entity: "AiConversation",
        metadata: { rule: guarded.rule, outcome: "replaced" },
      });
    }

    // 4) Proposta de ação: validada contra a allowlist antes de chegar à tela.
    //    Se a guarda substituiu a resposta inteira, a proposta é descartada.
    let proposal: AiProposal | undefined;
    if (extracted.proposal && guarded.safe) {
      const preview = previewToolCall(ctx, extracted.proposal.tool, extracted.proposal.args);
      if (preview) {
        proposal = preview;
      } else {
        await audit({
          companyId: ctx.companyId,
          actorUserId: ctx.userId,
          action: "ai.proposal.discarded",
          entity: "AiTool",
          entityId: extracted.proposal.tool.slice(0, 60),
          metadata: { tool: extracted.proposal.tool.slice(0, 60), outcome: "rejected_by_allowlist" },
        });
      }
    }

    if (!finalAnswer) {
      finalAnswer = "Não consegui montar uma resposta com os dados disponíveis. Tente reformular a pergunta.";
    }

    await db.$transaction(async (tx) => {
      await tx.aiMessage.create({
        data: { conversationId: conversation.id, role: "USER", content: redactSecrets(question) },
      });
      await tx.aiMessage.create({
        data: {
          conversationId: conversation.id,
          role: "ASSISTANT",
          content: finalAnswer,
          model: AI_MODEL,
          inputTokens: payload.usage?.prompt_tokens ?? null,
          outputTokens: payload.usage?.completion_tokens ?? null,
        },
      });
      await tx.aiConversation.update({
        where: { id: conversation.id },
        data: {
          updatedAt: new Date(),
          ...(history.length === 0 ? { title: redactSecrets(question).slice(0, 60) } : {}),
        },
      });
    });

    quotaReserved = false;

    await audit({
      companyId: ctx.companyId,
      actorUserId: ctx.userId,
      action: "ai.message_sent",
      entity: "AiConversation",
      metadata: {
        length: question.length,
        responseLength: finalAnswer.length,
        proposal: proposal ? proposal.tool : null,
        model: AI_MODEL,
      },
    });

    return { ok: true, answer: finalAnswer, proposal };
  } catch (error) {
    if (quotaReserved) {
      await releaseAiUsage(ctx.companyId, usage.period);
    }
    console.error("[ai] falha na chamada", error);
    return { ok: false, reason: "error", message: "Não foi possível falar com o provedor de IA agora. Tente novamente." };
  }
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
  const conversation = await db.aiConversation.findFirst({
    where: { companyId, userId },
    orderBy: { updatedAt: "desc" },
    include: { messages: { orderBy: { createdAt: "asc" }, take: 40 } },
  });
  return conversation;
}

export async function resetConversation(companyId: string, userId: string): Promise<void> {
  await db.aiConversation.deleteMany({ where: { companyId, userId } });
}

/** Lembrete de contexto usado no prompt da página (sem chamada externa). */
export function nextAiWindowStart(): Date {
  return zonedDateTimeToUtc(`${monthKey()}-01`, "00:00");
}
