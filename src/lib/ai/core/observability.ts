import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { monthKey } from "@/lib/format";
import { CURRENT_PLAN } from "@/lib/plans";
import { redactSecrets } from "@/lib/ai/policy";
import type {
  AiEstimatedCost,
  AiMetricsSummary,
  AiObservabilityEvent,
} from "@/lib/ai/core/types";

/**
 * Observabilidade centralizada do Manage One Intelligence Core (Etapas 1 e 4).
 *
 * Regras de segurança:
 * - Nunca grava chaves de API, senhas, headers ou conteúdo integral das mensagens.
 * - Redige qualquer padrão de segredo em mensagens de erro e em metadados (inclusive aninhados).
 * - Limita profundidade, quantidade de chaves, arrays e tamanho de strings.
 * - Falhas de observabilidade nunca derrubam a resposta principal ao usuário.
 * - Consultas de métricas possuem limites explícitos (sem histórico ilimitado).
 */

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|apikey|api_key|authorization|credential|cookie|private_?key|jwt|bearer|cron_?secret|connection_?string|database_?url)/i;

const MAX_METADATA_DEPTH = 3;
const MAX_METADATA_KEYS = 40;
const MAX_METADATA_ARRAY = 20;
const MAX_METADATA_STRING = 500;
const STALE_LOCK_MS = 10 * 60_000;

/** Sanitização estrutural para metadados persistidos em `AiUsageLog`. */
export function sanitizeObservabilityMetadata(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") {
    return redactSecrets(value).slice(0, MAX_METADATA_STRING);
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString().slice(0, 80);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (depth >= MAX_METADATA_DEPTH) return "[TRUNCATED]";

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_METADATA_ARRAY)
      .map((item) => sanitizeObservabilityMetadata(item, depth + 1));
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(
      0,
      MAX_METADATA_KEYS,
    )) {
      const safeKey = key.slice(0, 80);
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[safeKey] = "[REDACTED]";
      } else {
        out[safeKey] = sanitizeObservabilityMetadata(entry, depth + 1);
      }
    }
    return out;
  }

  return null;
}

/**
 * Registra evento estruturado de observabilidade em `AiUsageLog`.
 */
export async function recordAiUsageLog(event: AiObservabilityEvent): Promise<void> {
  try {
    const safeErrorMessage = event.errorMessage
      ? redactSecrets(event.errorMessage).slice(0, 300)
      : null;

    const rawMetadata: Record<string, unknown> =
      event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
        ? { ...event.metadata }
        : {};
    if (event.endpoint && rawMetadata.endpoint === undefined) {
      rawMetadata.endpoint = event.endpoint;
    }
    const safeMetadata =
      Object.keys(rawMetadata).length > 0
        ? (sanitizeObservabilityMetadata(rawMetadata) as Prisma.InputJsonValue)
        : undefined;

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
        metadata: safeMetadata,
      },
    });
  } catch (error) {
    console.error("[intelligence:observability] falha ao gravar AiUsageLog", {
      status: event.status,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

export type EstimatedCostRates = {
  configured: boolean;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
};

function parseRate(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/**
 * Tarifas estimadas configuráveis por ambiente (USD por 1 milhão de tokens).
 * Sem tarifas configuradas, o custo é retornado como `null` (nunca inventamos preço).
 */
export function resolveEstimatedCostRates(
  env: NodeJS.ProcessEnv = process.env,
): EstimatedCostRates {
  const input = parseRate(env.AI_COST_INPUT_USD_PER_1M ?? env.GROQ_COST_INPUT_USD_PER_1M);
  const output = parseRate(env.AI_COST_OUTPUT_USD_PER_1M ?? env.GROQ_COST_OUTPUT_USD_PER_1M);
  const configured = input !== null || output !== null;
  return {
    configured,
    inputUsdPerMillion: input ?? 0,
    outputUsdPerMillion: output ?? 0,
  };
}

function computeEstimatedCost(
  inputTokens: number,
  outputTokens: number,
  rates: EstimatedCostRates = resolveEstimatedCostRates(),
): AiEstimatedCost {
  const estimatedUsd = rates.configured
    ? Number(
        (
          (inputTokens / 1_000_000) * rates.inputUsdPerMillion +
          (outputTokens / 1_000_000) * rates.outputUsdPerMillion
        ).toFixed(6),
      )
    : null;

  return {
    configured: rates.configured,
    currency: "USD",
    inputTokens,
    outputTokens,
    inputUsdPerMillion: rates.inputUsdPerMillion,
    outputUsdPerMillion: rates.outputUsdPerMillion,
    estimatedUsd,
  };
}

function readEndpointFromMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const endpoint = (metadata as Record<string, unknown>).endpoint;
  if (typeof endpoint !== "string" || !endpoint.trim()) return null;
  return endpoint.slice(0, 80);
}

type ErrorRow = {
  createdAt: Date;
  status: string;
  errorCode: string | null;
  agentDomain: string;
  durationMs: number;
  metadata: unknown;
};

async function safeCount(fn: () => Promise<number>): Promise<number> {
  try {
    return await fn();
  } catch {
    return 0;
  }
}

async function loadQuota(companyId: string): Promise<AiMetricsSummary["quotas"]> {
  const period = monthKey();
  let limit = CURRENT_PLAN.aiMonthlyLimit;
  let used = 0;
  try {
    const [settings, usage] = await Promise.all([
      db.companySettings?.findUnique({
        where: { companyId },
        select: { aiMonthlyLimit: true },
      }),
      db.aiUsage?.findUnique({
        where: { companyId_period: { companyId, period } },
        select: { messageCount: true },
      }),
    ]);
    if (settings?.aiMonthlyLimit !== undefined) limit = settings.aiMonthlyLimit;
    if (usage?.messageCount !== undefined) used = usage.messageCount;
  } catch {
    // Mantém defaults conservadores quando a leitura auxiliar falha.
  }
  const remaining = Math.max(0, limit - used);
  const usagePercent =
    limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return { period, limit, used, remaining, usagePercent };
}

async function loadAutonomousMetrics(
  companyId: string,
  since: Date,
  now: Date,
): Promise<AiMetricsSummary["autonomousOperations"]> {
  let taskCounts = new Map<string, number>();
  try {
    const grouped = await db.autonomousTask.groupBy({
      by: ["status"],
      where: { companyId },
      _count: { _all: true },
    });
    taskCounts = new Map(grouped.map((row) => [row.status, row._count._all]));
  } catch {
    taskCounts = new Map();
  }

  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);

  const [
    scheduledActive,
    schedulesDue,
    failedSchedules,
    staleLocks,
    pendingApprovals,
    overdueApprovals,
    decidedApprovals,
    rejectedApprovals,
  ] = await Promise.all([
    safeCount(() => db.autonomousSchedule.count({ where: { companyId, enabled: true } })),
    safeCount(() =>
      db.autonomousSchedule.count({
        where: { companyId, enabled: true, nextRunAt: { lte: now } },
      }),
    ),
    safeCount(() =>
      db.autonomousSchedule.count({
        where: { companyId, lastStatus: "FAILED", lastRunAt: { gte: since } },
      }),
    ),
    safeCount(() =>
      db.autonomousSchedule.count({
        where: { companyId, lockedAt: { lt: staleBefore } },
      }),
    ),
    safeCount(() =>
      db.autonomousApproval.count({ where: { companyId, status: "PENDING" } }),
    ),
    safeCount(() =>
      db.autonomousApproval.count({
        where: { companyId, status: "PENDING", expiresAt: { lte: now } },
      }),
    ),
    safeCount(() =>
      db.autonomousApproval.count({
        where: { companyId, status: { not: "PENDING" }, decidedAt: { gte: since } },
      }),
    ),
    safeCount(() =>
      db.autonomousApproval.count({
        where: { companyId, status: "REJECTED", createdAt: { gte: since } },
      }),
    ),
  ]);

  const count = (status: string) => taskCounts.get(status) ?? 0;
  const totalTasks = Array.from(taskCounts.values()).reduce((acc, n) => acc + n, 0);

  return {
    totalTasks,
    running: count("PENDING") + count("PLANNING") + count("RUNNING"),
    waitingApproval: count("WAITING_APPROVAL"),
    completed: count("COMPLETED"),
    failed: count("FAILED"),
    partiallyCompleted: count("PARTIALLY_COMPLETED"),
    scheduledActive,
    schedulesDue,
    failedSchedules,
    staleLocks,
    pendingApprovals,
    overdueApprovals,
    decidedApprovals,
    rejectedApprovals,
  };
}

/**
 * Indicadores consolidados de observabilidade por empresa para o painel "Saúde da IA".
 */
export async function getCompanyAiMetrics(
  companyId: string,
  options: { days?: number } = {},
): Promise<AiMetricsSummary> {
  const periodDays = Math.min(90, Math.max(1, Math.trunc(options.days ?? 30)));
  const now = new Date();
  const since = new Date(now.getTime() - periodDays * 86_400_000);

  const [
    aggregates,
    byStatus,
    byUser,
    byModel,
    byAgentStatus,
    byError,
    errorRows,
    quota,
    autonomousOperations,
  ] = await Promise.all([
    db.aiUsageLog.aggregate({
      where: { companyId, createdAt: { gte: since } },
      _count: { _all: true },
      _avg: { durationMs: true },
      _sum: { inputTokens: true, outputTokens: true, totalTokens: true },
      _max: { createdAt: true },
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
    db.aiUsageLog.groupBy({
      by: ["agentDomain", "status"],
      where: { companyId, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    db.aiUsageLog.groupBy({
      by: ["provider", "status", "errorCode"],
      where: { companyId, createdAt: { gte: since }, status: { not: "SUCCESS" } },
      _count: { _all: true },
    }),
    db.aiUsageLog.findMany({
      where: {
        companyId,
        createdAt: { gte: since },
        status: { notIn: ["SUCCESS", "BLOCKED"] },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        createdAt: true,
        status: true,
        errorCode: true,
        agentDomain: true,
        durationMs: true,
        metadata: true,
      },
    }),
    loadQuota(companyId),
    loadAutonomousMetrics(companyId, since, now),
  ]);

  let p95DurationMs = 0;
  try {
    const rows = await db.$queryRaw<Array<{ p95: number | string | null }>>`
      SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs") AS p95
      FROM "AiUsageLog"
      WHERE "companyId" = ${companyId} AND "createdAt" >= ${since}
    `;
    const parsed = Number(rows?.[0]?.p95 ?? 0);
    p95DurationMs = Number.isFinite(parsed) ? Math.round(parsed) : 0;
  } catch {
    p95DurationMs = 0;
  }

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

  // Erros por agente (requisições totais e falhas, excluindo bloqueios de política/cota).
  const agentAgg = new Map<string, { requests: number; errors: number }>();
  for (const row of byAgentStatus) {
    const agentKey = row.agentDomain ?? "geral";
    const current = agentAgg.get(agentKey) ?? { requests: 0, errors: 0 };
    current.requests += row._count._all;
    if (row.status !== "SUCCESS" && row.status !== "BLOCKED") {
      current.errors += row._count._all;
    }
    agentAgg.set(agentKey, current);
  }
  const errorsByAgent = Array.from(agentAgg.entries())
    .map(([agentDomain, counts]) => ({ agentDomain, ...counts }))
    .sort((a, b) => b.errors - a.errors || b.requests - a.requests)
    .slice(0, 20);

  // Falhas do provedor (Groq) por código, sem depender de mensagens livres.
  const providerFailures = {
    total: 0,
    rateLimited: 0,
    timeout: 0,
    unavailable: 0,
    other: 0,
  };
  for (const row of byError) {
    const countRows = row._count._all;
    const code = row.errorCode ?? "";
    if (code === "PROVIDER_RATE_LIMITED") {
      providerFailures.rateLimited += countRows;
    } else if (code === "PROVIDER_TIMEOUT") {
      providerFailures.timeout += countRows;
    } else if (code === "PROVIDER_UNAVAILABLE") {
      providerFailures.unavailable += countRows;
    } else if (
      code === "PROVIDER_ERROR" ||
      code === "EMPTY_RESPONSE" ||
      code === "INTERNAL_ERROR"
    ) {
      providerFailures.other += countRows;
    } else {
      continue;
    }
    providerFailures.total += countRows;
  }

  const endpointCounts = new Map<string, number>();
  for (const row of errorRows as ErrorRow[]) {
    const endpoint = readEndpointFromMetadata(row.metadata) ?? "unclassified";
    endpointCounts.set(endpoint, (endpointCounts.get(endpoint) ?? 0) + 1);
  }
  const errorsByEndpoint = Array.from(endpointCounts.entries())
    .map(([endpoint, errors]) => ({ endpoint, errors }))
    .sort((a, b) => b.errors - a.errors)
    .slice(0, 20);

  const recentErrors = (errorRows as ErrorRow[]).slice(0, 10).map((row) => ({
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    status: row.status,
    errorCode: row.errorCode,
    agentDomain: row.agentDomain,
    endpoint: readEndpointFromMetadata(row.metadata),
    durationMs: row.durationMs,
  }));

  const totalInputTokens = aggregates._sum.inputTokens ?? 0;
  const totalOutputTokens = aggregates._sum.outputTokens ?? 0;
  const totalTokens = aggregates._sum.totalTokens ?? 0;
  const estimatedCost = computeEstimatedCost(totalInputTokens, totalOutputTokens);
  const lastCreatedAt = aggregates._max?.createdAt ?? null;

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
    p95DurationMs,
    lastRequestAt: lastCreatedAt ? new Date(lastCreatedAt).toISOString() : null,
    totalInputTokens,
    totalOutputTokens,
    totalTokens,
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
    errorsByAgent,
    errorsByEndpoint,
    recentErrors,
    providerFailures,
    estimatedCost,
    quotas: quota,
    autonomousOperations,
  };
}
