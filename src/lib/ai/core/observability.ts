import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { redactSecrets } from "@/lib/ai/policy";
import type { AiMetricsSummary, AiObservabilityEvent } from "@/lib/ai/core/types";

/**
 * Registra evento estruturado de observabilidade em `AiUsageLog`.
 *
 * Regras de segurança:
 * - Nunca grava chaves de API, senhas, headers ou conteúdo integral das mensagens.
 * - Redige qualquer padrão de segredo que possa aparecer em mensagens de erro.
 * - Falhas de observabilidade nunca derrubam a resposta principal ao usuário.
 */
export async function recordAiUsageLog(event: AiObservabilityEvent): Promise<void> {
  try {
    const safeErrorMessage = event.errorMessage
      ? redactSecrets(event.errorMessage).slice(0, 300)
      : null;

    await db.aiUsageLog.create({
      data: {
        companyId: event.companyId,
        userId: event.userId,
        conversationId: event.conversationId ?? null,
        provider: event.provider.slice(0, 60),
        model: event.model.slice(0, 120),
        agentDomain: event.agentDomain ?? "geral",
        status: event.status,
        durationMs: Math.max(0, Math.trunc(event.durationMs)),
        inputTokens: event.inputTokens ?? null,
        outputTokens: event.outputTokens ?? null,
        totalTokens:
          event.totalTokens ??
          (event.inputTokens != null && event.outputTokens != null
            ? event.inputTokens + event.outputTokens
            : null),
        errorCode: event.errorCode ? event.errorCode.slice(0, 60) : null,
        errorMessage: safeErrorMessage,
        metadata: event.metadata as Prisma.InputJsonValue | undefined,
      },
    });
  } catch (error) {
    console.error("[intelligence:observability] falha ao gravar AiUsageLog", {
      status: event.status,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

/**
 * Indicadores consolidados de observabilidade por empresa, preparados para
 * futuras telas administrativas.
 */
export async function getCompanyAiMetrics(
  companyId: string,
  options: { days?: number } = {},
): Promise<AiMetricsSummary> {
  const periodDays = Math.min(90, Math.max(1, Math.trunc(options.days ?? 30)));
  const since = new Date(Date.now() - periodDays * 86_400_000);

  const [aggregates, byStatus, byUser, byModel] = await Promise.all([
    db.aiUsageLog.aggregate({
      where: { companyId, createdAt: { gte: since } },
      _count: { _all: true },
      _avg: { durationMs: true },
      _sum: { inputTokens: true, outputTokens: true, totalTokens: true },
    }),
    db.aiUsageLog.groupBy({
      by: ["status"],
      where: { companyId, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    db.aiUsageLog.groupBy({
      by: ["userId"],
      where: { companyId, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { totalTokens: true },
      orderBy: { _count: { userId: "desc" } },
      take: 20,
    }),
    db.aiUsageLog.groupBy({
      by: ["provider", "model"],
      where: { companyId, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { totalTokens: true },
      orderBy: { _count: { model: "desc" } },
      take: 10,
    }),
  ]);

  const statusCounts = new Map(byStatus.map((row) => [row.status, row._count._all]));
  const totalRequests = aggregates._count._all;
  const successCount = statusCounts.get("SUCCESS") ?? 0;
  const blockedCount = statusCounts.get("BLOCKED") ?? 0;
  const rateLimitedCount = statusCounts.get("RATE_LIMITED") ?? 0;
  const timeoutCount = statusCounts.get("TIMEOUT") ?? 0;
  const errorCount =
    (statusCounts.get("ERROR") ?? 0) +
    (statusCounts.get("PROVIDER_UNAVAILABLE") ?? 0) +
    timeoutCount;

  return {
    periodDays,
    totalRequests,
    successCount,
    errorCount,
    blockedCount,
    rateLimitedCount,
    timeoutCount,
    errorRate: totalRequests > 0 ? Number((errorCount / totalRequests).toFixed(4)) : 0,
    averageDurationMs: Math.round(aggregates._avg.durationMs ?? 0),
    totalInputTokens: aggregates._sum.inputTokens ?? 0,
    totalOutputTokens: aggregates._sum.outputTokens ?? 0,
    totalTokens: aggregates._sum.totalTokens ?? 0,
    usageByUser: byUser.map((row) => ({
      userId: row.userId,
      requests: row._count._all,
      totalTokens: row._sum.totalTokens ?? 0,
    })),
    usageByModel: byModel.map((row) => ({
      provider: row.provider,
      model: row.model,
      requests: row._count._all,
      totalTokens: row._sum.totalTokens ?? 0,
    })),
  };
}
