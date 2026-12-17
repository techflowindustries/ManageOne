import "server-only";
import { db } from "@/lib/db";
import { notifyCompany } from "@/lib/services/notifications";
import type { AiTenantContext } from "@/lib/ai/registry";
import {
  defaultSpecializedAgentRegistry,
  loadCompanyAgentOverrides,
} from "@/lib/ai/agents";
import { getAiResilienceSnapshot } from "@/lib/ai/core/provider";
import { getCompanyAiMetrics } from "@/lib/ai/core/observability";
import type {
  AiHealthComponent,
  AiHealthReport,
  AiHealthStatus,
} from "@/lib/ai/core/types";

const DEFAULT_ALERT_COOLDOWN_MS = 6 * 3_600_000;
const ALERT_LINK = "/operacoes-autonomas?tab=saude";

function worstStatus(statuses: AiHealthStatus[]): AiHealthStatus {
  if (statuses.includes("INDISPONIVEL")) return "INDISPONIVEL";
  if (statuses.includes("DEGRADADO")) return "DEGRADADO";
  return "OPERACIONAL";
}

function statusOf(ok: boolean, degraded: boolean): AiHealthStatus {
  if (!ok) return "INDISPONIVEL";
  return degraded ? "DEGRADADO" : "OPERACIONAL";
}

/**
 * Relatório consolidado de saúde da IA por empresa.
 *
 * - Restrito a gestores no endpoint (`/api/ai/health`).
 * - Nunca inclui chaves de API, segredos, prompts ou conteúdo de mensagens.
 * - Combina métricas da empresa, resiliência do provedor (sem segredos),
 *   disponibilidade dos 12 agentes e estado das operações autônomas/scheduler.
 */
export async function getAiHealthReport(input: {
  ctx: AiTenantContext;
  periodDays?: number;
}): Promise<AiHealthReport> {
  const { ctx } = input;
  const periodDays = Math.min(90, Math.max(1, Math.trunc(input.periodDays ?? 30)));
  const now = new Date();

  let databaseOk = true;
  try {
    await db.$queryRaw`SELECT 1`;
  } catch {
    databaseOk = false;
  }

  const [metrics, overrides, policy] = await Promise.all([
    getCompanyAiMetrics(ctx.companyId, { days: periodDays }).catch(() => null),
    loadCompanyAgentOverrides(ctx.companyId).catch(() => []),
    db.autonomousPolicy
      .findUnique({
        where: { companyId: ctx.companyId },
        select: { enabled: true, emergencyStop: true },
      })
      .catch(() => null),
  ]);

  const resilience = getAiResilienceSnapshot();
  const agentsAvailability = defaultSpecializedAgentRegistry.listForContext(ctx, overrides);
  const totalAgents = agentsAvailability.length;
  const activeAgents = agentsAvailability.filter((a) => a.active).length;
  const availableAgents = agentsAvailability.filter((a) => a.available).length;

  const policyEnabled = policy?.enabled ?? true;
  const emergencyStop = policy?.emergencyStop ?? false;

  const metricsSummary =
    metrics ?? {
      totalRequests: 0,
      successCount: 0,
      errorCount: 0,
      blockedCount: 0,
      rateLimitedCount: 0,
      timeoutCount: 0,
      errorRate: 0,
      averageDurationMs: 0,
      p95DurationMs: 0,
      totalTokens: 0,
      quotas: { period: "", limit: 0, used: 0, remaining: 0, usagePercent: 0 },
      estimatedCost: {
        configured: false,
        currency: "USD" as const,
        inputTokens: 0,
        outputTokens: 0,
        inputUsdPerMillion: 0,
        outputUsdPerMillion: 0,
        estimatedUsd: null,
      },
      providerFailures: { total: 0, rateLimited: 0, timeout: 0, unavailable: 0, other: 0 },
      recentErrors: [],
      errorsByAgent: [],
      errorsByEndpoint: [],
      autonomousOperations: {
        totalTasks: 0,
        running: 0,
        waitingApproval: 0,
        completed: 0,
        failed: 0,
        partiallyCompleted: 0,
        scheduledActive: 0,
        schedulesDue: 0,
        failedSchedules: 0,
        staleLocks: 0,
        pendingApprovals: 0,
        overdueApprovals: 0,
        decidedApprovals: 0,
        rejectedApprovals: 0,
      },
    };

  const openCircuit = resilience.circuits.find((c) => c.state === "open");
  const circuitState = openCircuit ? "open" : resilience.circuits.some((c) => c.state === "half-open") ? "half-open" : "closed";
  const retryAfterSeconds = resilience.circuits.reduce(
    (max, c) => Math.max(max, c.retryAfterSeconds),
    0,
  );

  // --- Componentes ---
  const database: AiHealthComponent = databaseOk
    ? { status: "OPERACIONAL", detail: "Banco de dados respondeu à verificação." }
    : { status: "INDISPONIVEL", detail: "Falha ao consultar o banco de dados." };

  const providerStatus: AiHealthStatus = !resilience.configured
    ? "INDISPONIVEL"
    : openCircuit
      ? "INDISPONIVEL"
      : statusOf(
          true,
          metricsSummary.providerFailures.total >= 5 ||
            resilience.inFlight >= resilience.maxConcurrentRequests,
        );

  const providerDetail = !resilience.configured
    ? "Provedor de IA não configurado neste ambiente."
    : openCircuit
      ? `Circuit breaker aberto para o modelo ${openCircuit.model}. Nova tentativa em ~${retryAfterSeconds}s.`
      : metricsSummary.providerFailures.total > 0
        ? `${metricsSummary.providerFailures.total} falha(s) do provedor no período (429: ${metricsSummary.providerFailures.rateLimited}, timeout: ${metricsSummary.providerFailures.timeout}, indisponível: ${metricsSummary.providerFailures.unavailable}).`
        : "Provedor configurado e sem falhas recentes.";

  const agentsStatus: AiHealthStatus =
    totalAgents === 0 || activeAgents === 0
      ? "INDISPONIVEL"
      : availableAgents === 0
        ? "DEGRADADO"
        : "OPERACIONAL";

  const opMetrics = metricsSummary.autonomousOperations;
  const autonomousOk = policyEnabled && !emergencyStop;
  const autonomousDegraded =
    opMetrics.staleLocks > 0 ||
    opMetrics.overdueApprovals > 0 ||
    opMetrics.failed > 0 ||
    opMetrics.failedSchedules > 0;
  const autonomousStatus: AiHealthStatus = emergencyStop
    ? "DEGRADADO"
    : !policyEnabled
      ? "DEGRADADO"
      : statusOf(autonomousOk, autonomousDegraded);

  const schedulerStatus: AiHealthStatus =
    opMetrics.failedSchedules > 0 || opMetrics.staleLocks > 0
      ? "DEGRADADO"
      : "OPERACIONAL";

  const components: AiHealthReport["components"] = {
    database,
    provider: {
      status: providerStatus,
      detail: providerDetail,
      provider: resilience.provider,
      configured: resilience.configured,
      model: resilience.configured ? resilience.circuits[0]?.model ?? null : null,
      circuitState,
      retryAfterSeconds,
    },
    agents: {
      status: agentsStatus,
      detail: `${availableAgents} de ${totalAgents} agente(s) disponíveis para o seu perfil/módulos (${activeAgents} ativos).`,
      total: totalAgents,
      active: activeAgents,
      available: availableAgents,
    },
    autonomousOperations: {
      status: autonomousStatus,
      detail: emergencyStop
        ? "Interrupção de emergência ativa."
        : !policyEnabled
          ? "Operações autônomas desativadas pela política da empresa."
          : `${opMetrics.running} em andamento, ${opMetrics.waitingApproval} aguardando aprovação, ${opMetrics.failed} com falha.`,
      enabled: policyEnabled,
      emergencyStop,
      running: opMetrics.running,
      waitingApproval: opMetrics.waitingApproval,
      failed: opMetrics.failed,
      recentlyFailed: opMetrics.failedSchedules,
    },
    scheduler: {
      status: schedulerStatus,
      detail: `${opMetrics.scheduledActive} automação(ões) ativa(s), ${opMetrics.schedulesDue} vencida(s), ${opMetrics.failedSchedules} com falha recente, ${opMetrics.staleLocks} lock(s) expirado(s).`,
      activeSchedules: opMetrics.scheduledActive,
      dueSchedules: opMetrics.schedulesDue,
      failedSchedules: opMetrics.failedSchedules,
      staleLocks: opMetrics.staleLocks,
    },
  };

  const alerts: AiHealthReport["alerts"] = [];
  if (!databaseOk) {
    alerts.push({
      kind: "database_unavailable",
      severity: "ALTA",
      title: "Banco de dados indisponível",
      message: "A verificação de saúde não conseguiu consultar o banco de dados.",
    });
  }
  if (!resilience.configured) {
    alerts.push({
      kind: "provider_not_configured",
      severity: "ALTA",
      title: "Provedor de IA não configurado",
      message: "Configure o provedor de IA no servidor para reativar o chat e os agentes.",
    });
  }
  if (openCircuit) {
    alerts.push({
      kind: "provider_circuit_open",
      severity: "ALTA",
      title: "Circuit breaker do provedor aberto",
      message: `O modelo ${openCircuit.model} está temporariamente bloqueado após falhas consecutivas.`,
    });
  }
  if (metricsSummary.providerFailures.total >= 5) {
    alerts.push({
      kind: "provider_failures",
      severity: "MEDIA",
      title: "Falhas recorrentes do provedor de IA",
      message: `${metricsSummary.providerFailures.total} falha(s) no período analisado. Verifique cotas e disponibilidade do provedor.`,
    });
  }
  if (metricsSummary.quotas.limit > 0 && metricsSummary.quotas.usagePercent >= 90) {
    alerts.push({
      kind: "quota_near_limit",
      severity: metricsSummary.quotas.usagePercent >= 100 ? "ALTA" : "MEDIA",
      title: "Cota mensal de IA próxima do limite",
      message: `Uso em ${metricsSummary.quotas.usagePercent}% da cota mensal (${metricsSummary.quotas.used}/${metricsSummary.quotas.limit}).`,
    });
  }
  if (opMetrics.staleLocks > 0) {
    alerts.push({
      kind: "stale_locks",
      severity: "ALTA",
      title: "Locks autônomos expirados detectados",
      message: `${opMetrics.staleLocks} automação(ões) com lock expirado. A rotina de recuperação do cron irá reconciliar.`,
    });
  }
  if (opMetrics.overdueApprovals > 0) {
    alerts.push({
      kind: "overdue_approvals",
      severity: "MEDIA",
      title: "Aprovações vencidas pendentes",
      message: `${opMetrics.overdueApprovals} aprovação(ões) expirada(s) aguardando expiração automática.`,
    });
  }
  if (opMetrics.failedSchedules > 0) {
    alerts.push({
      kind: "scheduler_failures",
      severity: "ALTA",
      title: "Falhas em automações agendadas",
      message: `${opMetrics.failedSchedules} automação(ões) falharam recentemente. Revise a aba Automações.`,
    });
  }
  if (opMetrics.failed > 0) {
    alerts.push({
      kind: "autonomous_failures",
      severity: "MEDIA",
      title: "Tarefas autônomas com falha",
      message: `${opMetrics.failed} tarefa(s) autônoma(s) em estado FAILED.`,
    });
  }
  if (emergencyStop) {
    alerts.push({
      kind: "emergency_stop",
      severity: "ALTA",
      title: "Parada de emergência ativa",
      message: "As operações autônomas estão bloqueadas por interrupção de emergência.",
    });
  }
  if (totalAgents > 0 && availableAgents === 0) {
    alerts.push({
      kind: "agents_unavailable",
      severity: "MEDIA",
      title: "Nenhum agente disponível",
      message: "Nenhum agente especializado está disponível para o perfil/módulos atuais.",
    });
  }
  if (metricsSummary.totalRequests >= 10 && metricsSummary.errorRate >= 0.5) {
    alerts.push({
      kind: "high_error_rate",
      severity: "MEDIA",
      title: "Taxa de erro elevada na IA",
      message: `Taxa de erro de ${(metricsSummary.errorRate * 100).toFixed(1)}% no período analisado.`,
    });
  }

  const status = worstStatus([
    database.status,
    providerStatus,
    agentsStatus,
    ...(emergencyStop || !policyEnabled ? (["DEGRADADO"] as AiHealthStatus[]) : []),
    ...(opMetrics.failed > 0 || opMetrics.failedSchedules > 0 || opMetrics.staleLocks > 0
      ? (["DEGRADADO"] as AiHealthStatus[])
      : []),
  ]);

  return {
    generatedAt: now.toISOString(),
    companyId: ctx.companyId,
    periodDays,
    status,
    components,
    metrics: {
      totalRequests: metricsSummary.totalRequests,
      successCount: metricsSummary.successCount,
      errorCount: metricsSummary.errorCount,
      blockedCount: metricsSummary.blockedCount,
      rateLimitedCount: metricsSummary.rateLimitedCount,
      timeoutCount: metricsSummary.timeoutCount,
      errorRate: metricsSummary.errorRate,
      averageDurationMs: metricsSummary.averageDurationMs,
      p95DurationMs: metricsSummary.p95DurationMs,
      totalTokens: metricsSummary.totalTokens,
      quota: metricsSummary.quotas,
      estimatedCost: metricsSummary.estimatedCost,
      providerFailures: metricsSummary.providerFailures,
      recentErrors: metricsSummary.recentErrors,
      errorsByAgent: metricsSummary.errorsByAgent,
      errorsByEndpoint: metricsSummary.errorsByEndpoint,
      pendingApprovals: opMetrics.pendingApprovals,
      overdueApprovals: opMetrics.overdueApprovals,
    },
    resilience,
    alerts,
  };
}

/**
 * Emite alertas internos para administradores/proprietários da empresa.
 *
 * - Canal exclusivamente interno (`Notification` via `notifyCompany`); nenhum
 *   e-mail/WhatsApp/mensagem externa é disparado.
 * - Deduplicação por empresa + título do alerta dentro de uma janela de cooldown
 *   (`AI_ALERT_COOLDOWN_MINUTES`, padrão 360 minutos), evitando spam a cada consulta.
 * - Falhas de alerta nunca derrubam o endpoint de saúde.
 */
export async function emitAiHealthAlerts(
  report: AiHealthReport,
  options: { now?: Date; cooldownMs?: number } = {},
): Promise<{ emitted: number; deduplicated: number }> {
  const now = options.now ?? new Date();
  const envCooldown = Number(process.env.AI_ALERT_COOLDOWN_MINUTES);
  const cooldownMs =
    options.cooldownMs ??
    (Number.isFinite(envCooldown) && envCooldown >= 0
      ? envCooldown * 60_000
      : DEFAULT_ALERT_COOLDOWN_MS);

  let emitted = 0;
  let deduplicated = 0;

  if (report.alerts.length === 0) return { emitted, deduplicated };

  try {
    const admins = await db.membership.findMany({
      where: {
        companyId: report.companyId,
        active: true,
        role: { in: ["PROPRIETARIO", "ADMINISTRADOR"] },
      },
      select: { userId: true },
      take: 20,
    });

    const since = new Date(now.getTime() - cooldownMs);

    for (const alert of report.alerts) {
      const title = `[Saúde da IA] ${alert.title}`.slice(0, 120);

      const existing = await db.notification.findFirst({
        where: {
          companyId: report.companyId,
          title,
          createdAt: { gte: since },
        },
        select: { id: true },
      });
      if (existing) {
        deduplicated += 1;
        continue;
      }

      if (admins.length === 0) {
        // Sem gestores ativos identificados: registra alerta interno visível à empresa.
        await notifyCompany({
          companyId: report.companyId,
          userId: null,
          type: "SISTEMA",
          title,
          message: alert.message.slice(0, 400),
          priority: alert.severity,
          link: ALERT_LINK,
        });
        emitted += 1;
        continue;
      }

      for (const admin of admins) {
        await notifyCompany({
          companyId: report.companyId,
          userId: admin.userId,
          type: "SISTEMA",
          title,
          message: alert.message.slice(0, 400),
          priority: alert.severity,
          link: ALERT_LINK,
        });
      }
      emitted += 1;
    }
  } catch (error) {
    console.error("[intelligence:health] falha ao emitir alertas internos", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }

  return { emitted, deduplicated };
}
