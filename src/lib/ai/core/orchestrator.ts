import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { monthKey } from "@/lib/format";
import { computeAiUsage } from "@/lib/ai-limit";
import { CURRENT_PLAN } from "@/lib/plans";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import {
  buildSystemPrompt,
  extractProposal,
  guardModelOutput,
} from "@/lib/ai/policy";
import { buildSnapshot, previewToolCall } from "@/lib/ai/tools";
import type { ToolPreview } from "@/lib/ai/registry";
import { resolveAiRuntimeConfig } from "@/lib/ai/core/config";
import { getAiProvider, type AiProviderAdapter } from "@/lib/ai/core/provider";
import { defaultAgentRegistry, type AgentRegistry } from "@/lib/ai/core/agent-registry";
import {
  buildAiPermissionProfile,
  evaluateSecurityPolicy,
  validateTenantContext,
  validateUserMessage,
} from "@/lib/ai/core/permissions";
import {
  getConversationContextWindow,
  persistConversationExchange,
  resolveOrCreateConversation,
} from "@/lib/ai/core/memory";
import { recordAiUsageLog } from "@/lib/ai/core/observability";
import {
  defaultSpecializedAgentEngine,
  recordAgentExecution,
  type MultiAgentMetadata,
  type SpecializedAgentEngine,
} from "@/lib/ai/agents";
import type {
  AiCompletionResult,
  AiProviderMessage,
  AiRequestStatusType,
  IntelligenceRequest,
  IntelligenceResponse,
} from "@/lib/ai/core/types";

export type OrchestratorDependencies = {
  provider?: AiProviderAdapter;
  agentRegistry?: AgentRegistry;
  specializedEngine?: SpecializedAgentEngine;
};

async function getCompanyMonthlyUsage(companyId: string, period = monthKey()) {
  const [settings, usage] = await Promise.all([
    db.companySettings.findUnique({ where: { companyId }, select: { aiMonthlyLimit: true } }),
    db.aiUsage.findUnique({ where: { companyId_period: { companyId, period } } }),
  ]);
  const limit = settings?.aiMonthlyLimit ?? CURRENT_PLAN.aiMonthlyLimit;
  const used = usage?.messageCount ?? 0;
  return { ...computeAiUsage(limit, used), period };
}

async function reserveMonthlyUsage(companyId: string, period: string, limit: number): Promise<boolean> {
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

async function releaseMonthlyUsage(companyId: string, period: string): Promise<void> {
  try {
    await db.aiUsage.updateMany({
      where: { companyId, period, messageCount: { gt: 0 } },
      data: { messageCount: { decrement: 1 } },
    });
  } catch (error) {
    console.error("[intelligence:orchestrator] falha ao devolver reserva de cota", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

async function loadCompanyAiOverrides(companyId: string, role: "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO") {
  const [aiSettings, permissionSetting] = await Promise.all([
    db.aiSettings?.findUnique({ where: { companyId } }).catch(() => null) ?? Promise.resolve(null),
    db.aiPermissionSetting
      ?.findUnique({ where: { companyId_role: { companyId, role } } })
      .catch(() => null) ?? Promise.resolve(null),
  ]);
  return { aiSettings, permissionSetting };
}

function mapProviderFailureStatus(code: string): AiRequestStatusType {
  if (code === "PROVIDER_TIMEOUT") return "TIMEOUT";
  if (code === "PROVIDER_RATE_LIMITED") return "RATE_LIMITED";
  if (code === "PROVIDER_UNAVAILABLE") return "PROVIDER_UNAVAILABLE";
  return "ERROR";
}

/**
 * Núcleo central de orquestração — Manage One Intelligence Core.
 *
 * Fluxo determinístico:
 * 1. Valida identidade, empresa e permissões na sessão.
 * 2. Valida entrada e aplica política de segurança (sem gastar cota/provedor).
 * 3. Aplica configurações da empresa, rate limit (usuário + empresa) e cota mensal.
 * 4. Resolve conversa isolada (empresa + usuário) e monta janela limitada de histórico.
 * 5. Coleta snapshot operacional autorizado (somente leitura).
 * 6. Envia ao provedor Groq via camada de abstração com timeout e tratamento de erro.
 * 7. Aplica guarda de saída, redação de segredos e validação de proposta.
 * 8. Persiste troca na memória, grava observabilidade (`AiUsageLog`) e auditoria (`AuditLog`).
 */
export class ManageOneIntelligenceCore {
  private readonly providerOverride?: AiProviderAdapter;
  private readonly agentRegistry: AgentRegistry;
  private readonly specializedEngine: SpecializedAgentEngine;

  constructor(deps: OrchestratorDependencies = {}) {
    this.providerOverride = deps.provider;
    this.agentRegistry = deps.agentRegistry ?? defaultAgentRegistry;
    this.specializedEngine = deps.specializedEngine ?? defaultSpecializedAgentEngine;
  }

  async process(request: IntelligenceRequest): Promise<IntelligenceResponse> {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const runtimeConfig = resolveAiRuntimeConfig();
    const provider = this.providerOverride ?? getAiProvider(runtimeConfig);

    // 1) Validação de identidade e isolamento multiempresa.
    const tenantCheck = validateTenantContext(request.ctx);
    if (!tenantCheck.ok) {
      return {
        ok: false,
        code: tenantCheck.code,
        reason: "forbidden",
        message: tenantCheck.message,
        requestId,
      };
    }
    const ctx = tenantCheck.ctx;

    // 2) Validação e higienização da mensagem.
    const inputCheck = validateUserMessage(request.message);
    if (!inputCheck.ok) {
      return {
        ok: false,
        code: inputCheck.code,
        reason: "invalid-input",
        message: inputCheck.message,
        requestId,
      };
    }
    const question = inputCheck.sanitized;

    // 3) Verificação de configuração do provedor.
    if (!provider.isConfigured()) {
      return {
        ok: false,
        code: "NOT_CONFIGURED",
        reason: "not-configured",
        message:
          "A IA não está ativada neste ambiente. Configure AI_BASE_URL, AI_API_KEY e AI_MODEL (ou GROQ_API_KEY) no servidor.",
        requestId,
      };
    }

    const agentDomain = this.agentRegistry.resolveExecutionDomain(request.requestedDomain);

    // 4) Configurações e permissões da empresa/perfil.
    const { aiSettings, permissionSetting } = await loadCompanyAiOverrides(ctx.companyId, ctx.role);
    const permissionProfile = buildAiPermissionProfile(ctx, permissionSetting);

    if (aiSettings?.enabled === false || !permissionProfile.canUseAi) {
      await recordAiUsageLog({
        companyId: ctx.companyId,
        userId: ctx.userId,
        provider: provider.id,
        model: aiSettings?.model || runtimeConfig.model,
        agentDomain,
        status: "BLOCKED",
        durationMs: Date.now() - startedAt,
        errorCode: "FORBIDDEN",
        errorMessage: "Uso da IA desabilitado para este perfil ou empresa.",
        endpoint: "chat",
        metadata: { requestId, endpoint: "chat" },
      });
      return {
        ok: false,
        code: "FORBIDDEN",
        reason: "forbidden",
        message: "O uso da IA não está liberado para o seu perfil ou está desativado nas configurações da empresa.",
        requestId,
      };
    }

    const effectiveModel = aiSettings?.model?.trim() || runtimeConfig.model;
    const effectiveTemperature = aiSettings?.temperature ?? runtimeConfig.temperature;
    const effectiveMaxTokens = aiSettings?.maxTokens ?? runtimeConfig.maxTokens;
    const effectiveContextLimit = aiSettings?.contextLimit ?? runtimeConfig.contextLimit;
    const effectiveUserRateLimit =
      aiSettings?.rateLimitPerMinute ?? runtimeConfig.rateLimitUserPerWindow;
    const effectiveCompanyRateLimit = Math.max(
      effectiveUserRateLimit * 3,
      runtimeConfig.rateLimitCompanyPerWindow,
    );

    // 5) Política de segurança (prompt injection, cross-tenant, segredos, SQL, financeiro proibido).
    const decision = evaluateSecurityPolicy(question);
    if (!decision.allowed) {
      await Promise.all([
        audit({
          companyId: ctx.companyId,
          actorUserId: ctx.userId,
          action: "ai.request_blocked",
          entity: "AiConversation",
          metadata: {
            requestId,
            category: decision.category,
            rule: decision.rule,
            outcome: "refused_by_policy",
          },
        }),
        recordAiUsageLog({
          companyId: ctx.companyId,
          userId: ctx.userId,
          provider: provider.id,
          model: effectiveModel,
          agentDomain,
          status: "BLOCKED",
          durationMs: Date.now() - startedAt,
          errorCode: "POLICY_BLOCKED",
          errorMessage: `Bloqueado pela política (${decision.category})`,
          endpoint: "chat",
          metadata: { requestId, endpoint: "chat", category: decision.category, rule: decision.rule },
        }),
      ]);
      return {
        ok: false,
        code: "POLICY_BLOCKED",
        reason: "blocked",
        message: decision.message,
        category: decision.category,
        requestId,
      };
    }

    // 6) Rate limiting por usuário e por empresa (atômico no PostgreSQL).
    const [userRate, companyRate] = await Promise.all([
      consumeRateLimit(
        `ai:user:${ctx.companyId}:${ctx.userId}`,
        effectiveUserRateLimit,
        runtimeConfig.rateLimitWindowSeconds,
      ),
      consumeRateLimit(
        `ai:company:${ctx.companyId}`,
        effectiveCompanyRateLimit,
        runtimeConfig.rateLimitWindowSeconds,
      ),
    ]);

    if (!userRate.ok || !companyRate.ok) {
      await Promise.all([
        audit({
          companyId: ctx.companyId,
          actorUserId: ctx.userId,
          action: "ai.rate_limited",
          entity: "AiConversation",
          metadata: {
            requestId,
            scope: !userRate.ok ? "user" : "company",
          },
        }),
        recordAiUsageLog({
          companyId: ctx.companyId,
          userId: ctx.userId,
          provider: provider.id,
          model: effectiveModel,
          agentDomain,
          status: "RATE_LIMITED",
          durationMs: Date.now() - startedAt,
          errorCode: "RATE_LIMITED",
          errorMessage: "Limite temporário de requisições por minuto atingido.",
          endpoint: "chat",
          metadata: {
            requestId,
            endpoint: "chat",
            scope: !userRate.ok ? "user" : "company",
          },
        }),
      ]);
      return {
        ok: false,
        code: "RATE_LIMITED",
        reason: "rate-limit",
        message: "Muitas solicitações em sequência. Aguarde alguns segundos antes de enviar outra pergunta.",
        retryAfterSeconds: runtimeConfig.rateLimitWindowSeconds,
        requestId,
      };
    }

    // 7) Cota mensal da empresa.
    const usage = await getCompanyMonthlyUsage(ctx.companyId);
    if (usage.limit <= 0) {
      await recordAiUsageLog({
        companyId: ctx.companyId,
        userId: ctx.userId,
        provider: provider.id,
        model: effectiveModel,
        agentDomain,
        status: "BLOCKED",
        durationMs: Date.now() - startedAt,
        errorCode: "QUOTA_EXCEEDED",
        errorMessage: "O uso da IA está desativado nas configurações da empresa.",
        endpoint: "chat",
        metadata: { requestId, endpoint: "chat", quotaLimit: usage.limit },
      });
      return {
        ok: false,
        code: "QUOTA_EXCEEDED",
        reason: "limit",
        message: "O uso da IA está desativado nas configurações da empresa.",
        requestId,
      };
    }
    if (usage.used >= usage.limit) {
      await recordAiUsageLog({
        companyId: ctx.companyId,
        userId: ctx.userId,
        provider: provider.id,
        model: effectiveModel,
        agentDomain,
        status: "BLOCKED",
        durationMs: Date.now() - startedAt,
        errorCode: "QUOTA_EXCEEDED",
        errorMessage: `Limite mensal de ${usage.limit} mensagens atingido.`,
        endpoint: "chat",
        metadata: {
          requestId,
          endpoint: "chat",
          quotaLimit: usage.limit,
          quotaUsed: usage.used,
        },
      });
      return {
        ok: false,
        code: "QUOTA_EXCEEDED",
        reason: "limit",
        message: `Limite mensal de ${usage.limit} mensagens atingido. Ajuste o limite em Configurações ou aguarde o próximo mês.`,
        requestId,
      };
    }

    // 8) Resolução segura da conversa (com isolamento estrito por empresa + usuário).
    const conversationRef = await resolveOrCreateConversation(
      { companyId: ctx.companyId, userId: ctx.userId },
      {
        conversationId: request.conversationId,
        newConversation: request.newConversation,
        initialTitle: question.slice(0, 60),
        agentDomain,
      },
    );

    if (!conversationRef) {
      return {
        ok: false,
        code: "CONVERSATION_NOT_FOUND",
        reason: "forbidden",
        message: "Conversa não encontrada ou sem permissão de acesso.",
        requestId,
      };
    }

    // 9) Contexto autorizado (snapshot operacional) + janela limitada de histórico.
    const [snapshot, history] = await Promise.all([
      buildSnapshot(ctx),
      getConversationContextWindow(
        { companyId: ctx.companyId, userId: ctx.userId },
        conversationRef.id,
        {
          maxMessages: effectiveContextLimit,
          maxChars: runtimeConfig.contextMaxChars,
        },
      ),
    ]);

    const providerMessages: AiProviderMessage[] = [
      {
        role: "system",
        content: buildSystemPrompt(snapshot, snapshot.empresa.nome || "sua empresa"),
      },
      ...history,
      { role: "user", content: question },
    ];

    let quotaReserved = false;
    try {
      const reserved = await reserveMonthlyUsage(ctx.companyId, usage.period, usage.limit);
      if (!reserved) {
        await recordAiUsageLog({
          companyId: ctx.companyId,
          userId: ctx.userId,
          conversationId: conversationRef.id,
          provider: provider.id,
          model: effectiveModel,
          agentDomain,
          status: "BLOCKED",
          durationMs: Date.now() - startedAt,
          errorCode: "QUOTA_EXCEEDED",
          errorMessage: `Limite mensal de ${usage.limit} mensagens atingido (reserva concorrente).`,
          endpoint: "chat",
          metadata: {
            requestId,
            endpoint: "chat",
            quotaLimit: usage.limit,
            quotaUsed: usage.used,
          },
        });
        return {
          ok: false,
          code: "QUOTA_EXCEEDED",
          reason: "limit",
          message: `Limite mensal de ${usage.limit} mensagens atingido. Ajuste o limite em Configurações ou aguarde o próximo mês.`,
          requestId,
        };
      }
      quotaReserved = true;

      // 10) Execução via Sistema Multiagente (Etapa 2) ou fallback núcleo único (Etapa 1).
      const useMultiAgent = request.useMultiAgent !== false;
      let completion: AiCompletionResult;
      let multiAgentMeta: MultiAgentMetadata | undefined;

      if (useMultiAgent) {
        const engineResult = await this.specializedEngine.execute({
          ctx,
          message: question,
          history,
          companyName: snapshot.empresa.nome || "sua empresa",
          provider,
          model: effectiveModel,
          conversationId: conversationRef.id,
          explicitAgentId: request.agentId ?? null,
          correlationId: requestId,
          baseTemperature: effectiveTemperature,
          baseMaxTokens: effectiveMaxTokens,
          enableLlmRouterFallback: true,
        });

        multiAgentMeta = engineResult.multiAgent;

        if (engineResult.ok) {
          completion = {
            ok: true,
            provider: engineResult.provider,
            model: engineResult.model,
            content: engineResult.content,
            durationMs: engineResult.durationMs,
            usage: engineResult.usage,
          };
        } else {
          completion = {
            ok: false,
            provider: engineResult.provider,
            model: engineResult.model,
            durationMs: engineResult.durationMs,
            code: engineResult.code,
            statusCode: engineResult.statusCode,
            retryAfterSeconds: engineResult.retryAfterSeconds,
            message: engineResult.message,
          };
        }
      } else {
        completion = await provider.complete({
          messages: providerMessages,
          model: effectiveModel,
          temperature: effectiveTemperature,
          maxTokens: effectiveMaxTokens,
          timeoutMs: runtimeConfig.timeoutMs,
          requestId,
        });
      }

      if (!completion.ok) {
        await releaseMonthlyUsage(ctx.companyId, usage.period);
        quotaReserved = false;

        await Promise.all([
          audit({
            companyId: ctx.companyId,
            actorUserId: ctx.userId,
            action: "ai.provider_error",
            entity: "AiConversation",
            entityId: conversationRef.id,
            metadata: {
              requestId,
              provider: completion.provider,
              model: completion.model,
              code: completion.code,
              status: completion.statusCode ?? null,
              primaryAgentId: multiAgentMeta?.primaryAgentId ?? null,
            },
          }),
          recordAiUsageLog({
            companyId: ctx.companyId,
            userId: ctx.userId,
            conversationId: conversationRef.id,
            provider: completion.provider,
            model: completion.model,
            agentDomain,
            status: mapProviderFailureStatus(completion.code),
            durationMs: completion.durationMs,
            errorCode: completion.code,
            errorMessage: completion.message,
            endpoint: "chat",
            metadata: {
              requestId,
              endpoint: "chat",
              statusCode: completion.statusCode ?? null,
              primaryAgentId: multiAgentMeta?.primaryAgentId ?? null,
            },
          }),
          multiAgentMeta
            ? recordAgentExecution({
                correlationId: multiAgentMeta.correlationId,
                companyId: ctx.companyId,
                userId: ctx.userId,
                conversationId: conversationRef.id,
                primaryAgentId: multiAgentMeta.primaryAgentId,
                participatingAgentIds: multiAgentMeta.participatingAgents.map((a) => a.id),
                routingReason: multiAgentMeta.routingReason,
                routingMethod: multiAgentMeta.routingMethod,
                toolsUsed: multiAgentMeta.toolsUsed,
                status: mapProviderFailureStatus(completion.code),
                durationMs: completion.durationMs,
                inputTokens: null,
                outputTokens: null,
                totalTokens: null,
                provider: completion.provider,
                model: completion.model,
                errorCode: completion.code,
                errorMessage: completion.message,
              })
            : Promise.resolve(),
        ]);

        return {
          ok: false,
          code: completion.code,
          reason: completion.code === "PROVIDER_RATE_LIMITED" ? "rate-limit" : "error",
          message: completion.message,
          retryAfterSeconds: completion.retryAfterSeconds,
          requestId,
        };
      }

      // 11) Pós-processamento: extração de proposta + guarda de saída.
      const extracted = extractProposal(completion.content);
      const guarded = guardModelOutput(extracted.text);

      let finalAnswer = guarded.text;
      if (!guarded.safe) {
        await audit({
          companyId: ctx.companyId,
          actorUserId: ctx.userId,
          action: "ai.response_blocked",
          entity: "AiConversation",
          entityId: conversationRef.id,
          metadata: { requestId, rule: guarded.rule, outcome: "replaced" },
        });
      }

      let proposal: ToolPreview | undefined;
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
            metadata: {
              requestId,
              tool: extracted.proposal.tool.slice(0, 60),
              outcome: "rejected_by_allowlist",
            },
          });
        }
      }

      if (!finalAnswer) {
        finalAnswer =
          "Não consegui montar uma resposta com os dados disponíveis. Tente reformular a pergunta.";
      }

      // 12) Persistência na memória da conversa.
      await persistConversationExchange(
        { companyId: ctx.companyId, userId: ctx.userId },
        conversationRef.id,
        {
          userContent: question,
          assistantContent: finalAnswer,
          provider: completion.provider,
          model: completion.model,
          inputTokens: completion.usage.inputTokens,
          outputTokens: completion.usage.outputTokens,
          latencyMs: completion.durationMs,
          updateTitleIfEmpty: history.length === 0,
          metadata: {
            requestId,
            agentDomain,
            multiAgent: multiAgentMeta
              ? {
                  correlationId: multiAgentMeta.correlationId,
                  primaryAgentId: multiAgentMeta.primaryAgentId,
                  primaryAgentName: multiAgentMeta.primaryAgentName,
                  participatingAgents: multiAgentMeta.participatingAgents,
                  isMultiAgent: multiAgentMeta.isMultiAgent,
                  routingMethod: multiAgentMeta.routingMethod,
                  routingReason: multiAgentMeta.routingReason,
                  toolsUsed: multiAgentMeta.toolsUsed,
                }
              : null,
          },
        },
      );

      quotaReserved = false;

      const totalDurationMs = Date.now() - startedAt;

      await Promise.all([
        audit({
          companyId: ctx.companyId,
          actorUserId: ctx.userId,
          action: "ai.message_sent",
          entity: "AiConversation",
          entityId: conversationRef.id,
          metadata: {
            requestId,
            provider: completion.provider,
            model: completion.model,
            agentDomain,
            primaryAgentId: multiAgentMeta?.primaryAgentId ?? null,
            participatingAgents: multiAgentMeta?.participatingAgents.map((a) => a.id) ?? [],
            toolsUsed: multiAgentMeta?.toolsUsed ?? [],
            length: question.length,
            responseLength: finalAnswer.length,
            proposal: proposal ? proposal.tool : null,
            durationMs: totalDurationMs,
          },
        }),
        recordAiUsageLog({
          companyId: ctx.companyId,
          userId: ctx.userId,
          conversationId: conversationRef.id,
          provider: completion.provider,
          model: completion.model,
          agentDomain,
          status: "SUCCESS",
          durationMs: totalDurationMs,
          inputTokens: completion.usage.inputTokens,
          outputTokens: completion.usage.outputTokens,
          totalTokens: completion.usage.totalTokens,
          endpoint: "chat",
          metadata: {
            requestId,
            endpoint: "chat",
            proposal: proposal ? proposal.tool : null,
            primaryAgentId: multiAgentMeta?.primaryAgentId ?? null,
            isMultiAgent: multiAgentMeta?.isMultiAgent ?? false,
          },
        }),
        multiAgentMeta
          ? recordAgentExecution({
              correlationId: multiAgentMeta.correlationId,
              companyId: ctx.companyId,
              userId: ctx.userId,
              conversationId: conversationRef.id,
              primaryAgentId: multiAgentMeta.primaryAgentId,
              participatingAgentIds: multiAgentMeta.participatingAgents.map((a) => a.id),
              routingReason: multiAgentMeta.routingReason,
              routingMethod: multiAgentMeta.routingMethod,
              toolsUsed: multiAgentMeta.toolsUsed,
              status: "SUCCESS",
              durationMs: totalDurationMs,
              inputTokens: completion.usage.inputTokens,
              outputTokens: completion.usage.outputTokens,
              totalTokens: completion.usage.totalTokens,
              provider: completion.provider,
              model: completion.model,
            })
          : Promise.resolve(),
      ]);

      return {
        ok: true,
        answer: finalAnswer,
        conversationId: conversationRef.id,
        proposal,
        meta: {
          requestId,
          conversationId: conversationRef.id,
          provider: completion.provider,
          model: completion.model,
          agentDomain,
          durationMs: totalDurationMs,
          usage: completion.usage,
          multiAgent: multiAgentMeta,
        },
      };
    } catch (error) {
      if (quotaReserved) {
        await releaseMonthlyUsage(ctx.companyId, usage.period);
      }

      console.error("[intelligence:orchestrator] falha inesperada", {
        requestId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });

      await recordAiUsageLog({
        companyId: ctx.companyId,
        userId: ctx.userId,
        conversationId: conversationRef.id,
        provider: provider.id,
        model: effectiveModel,
        agentDomain,
        status: "ERROR",
        durationMs: Date.now() - startedAt,
        errorCode: "INTERNAL_ERROR",
        errorMessage: error instanceof Error ? error.name : "InternalError",
        endpoint: "chat",
        metadata: { requestId, endpoint: "chat" },
      });

      return {
        ok: false,
        code: "INTERNAL_ERROR",
        reason: "error",
        message: "Não foi possível falar com o provedor de IA agora. Tente novamente.",
        requestId,
      };
    }
  }
}

export const intelligenceCore = new ManageOneIntelligenceCore();
