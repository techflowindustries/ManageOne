import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { monthKey } from "@/lib/format";
import { notifyCompany, upsertReminder } from "@/lib/services/notifications";
import { compareMetric } from "./analytics";
import type { BiAutomationAction, BiAutomationMetric, BiAutomationOperator, Priority } from "@prisma/client";

/**
 * Construtor de automações de BI (Etapa 7).
 *
 * Avalia regras ativas com indicadores reais da empresa e executa apenas ações
 * internas (lembrete ou notificação para a equipe). Nunca envia mensagem
 * externa nem movimenta dinheiro. O cooldown é controlado por `lastTriggeredAt`
 * com trava otimista (updateMany condicional) para evitar disparo duplicado
 * quando o cron roda em paralelo.
 */

export const BI_AUTOMATION_BATCH_LIMIT = 200;
const FIVE_DAYS_MS = 5 * 86_400_000;
const THIRTY_DAYS_MS = 30 * 86_400_000;
const MAX_INT = 2_147_483_647;

export type BiAutomationRuleRecord = {
  id: string;
  companyId: string;
  name: string;
  metric: BiAutomationMetric;
  operator: BiAutomationOperator;
  threshold: number;
  action: BiAutomationAction;
  priority: Priority;
  message: string;
  cooldownHours: number;
  createdById: string;
  lastTriggeredAt: Date | null;
};

export type BiAutomationSummary = {
  evaluated: number;
  triggered: number;
  skipped: number;
};

function clampInt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_INT, Math.max(0, Math.round(value)));
}

async function computeMetric(
  companyId: string,
  metric: BiAutomationMetric,
  now: Date,
): Promise<number> {
  switch (metric) {
    case "RECEITA_MES": {
      const monthStart = new Date(`${monthKey(now)}-01T00:00:00-03:00`);
      const aggregate = await db.appointment.aggregate({
        where: {
          companyId,
          status: "CONCLUIDO",
          startsAt: { gte: monthStart, lte: now },
        },
        _sum: { priceCents: true },
      });
      return aggregate._sum.priceCents ?? 0;
    }
    case "ORCAMENTOS_PARADOS": {
      const staleLimit = new Date(now.getTime() - FIVE_DAYS_MS);
      return db.quote.count({
        where: {
          companyId,
          status: { in: ["ENVIADO", "AGUARDANDO"] },
          createdAt: { lt: staleLimit },
        },
      });
    }
    case "ESTOQUE_BAIXO":
      return db.product.count({
        where: {
          companyId,
          active: true,
          quantity: { lte: db.product.fields.minStock },
        },
      });
    case "ORDENS_ATRASADAS":
      return db.workOrder.count({
        where: {
          companyId,
          status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] },
          dueAt: { lt: now },
        },
      });
    case "CLIENTES_INATIVOS": {
      const inactiveLimit = new Date(now.getTime() - THIRTY_DAYS_MS);
      return db.customer.count({
        where: {
          companyId,
          appointments: { some: {} },
          OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: inactiveLimit } }],
        },
      });
    }
    case "CONTAS_VENCIDAS":
      return db.financialEntry.count({
        where: { companyId, status: "PENDENTE", dueDate: { lt: now } },
      });
  }
}

async function executeAction(rule: BiAutomationRuleRecord, now: Date): Promise<string> {
  if (rule.action === "CRIAR_LEMBRETE") {
    const created = await upsertReminder({
      companyId: rule.companyId,
      sourceKey: `bi-auto:${rule.id}:${now.getTime()}`,
      type: "TAREFA",
      title: rule.name,
      description: rule.message,
      dueAt: now,
      priority: rule.priority,
      relatedType: "BiAutomationRule",
      relatedId: rule.id,
      createdById: rule.createdById,
    });
    return created ? "Lembrete criado" : "Lembrete já existia";
  }

  await notifyCompany({
    companyId: rule.companyId,
    type: "SISTEMA",
    title: rule.name,
    message: rule.message,
    priority: rule.priority,
    link: "/inteligencia",
    userId: null,
  });
  return "Notificação enviada";
}

export async function runBiAutomations(
  now: Date = new Date(),
): Promise<BiAutomationSummary> {
  const rules = await db.biAutomationRule.findMany({
    where: { active: true },
    orderBy: [{ companyId: "asc" }, { createdAt: "asc" }],
    take: BI_AUTOMATION_BATCH_LIMIT,
    select: {
      id: true,
      companyId: true,
      name: true,
      metric: true,
      operator: true,
      threshold: true,
      action: true,
      priority: true,
      message: true,
      cooldownHours: true,
      createdById: true,
      lastTriggeredAt: true,
    },
  });

  const summary: BiAutomationSummary = { evaluated: 0, triggered: 0, skipped: 0 };
  const metricCache = new Map<string, number>();

  for (const rule of rules) {
    summary.evaluated += 1;

    if (rule.lastTriggeredAt) {
      const cooldownMs = Math.max(1, rule.cooldownHours) * 3_600_000;
      if (rule.lastTriggeredAt.getTime() + cooldownMs > now.getTime()) {
        summary.skipped += 1;
        continue;
      }
    }

    const cacheKey = `${rule.companyId}:${rule.metric}`;
    let value = metricCache.get(cacheKey);
    if (value === undefined) {
      value = await computeMetric(rule.companyId, rule.metric, now);
      metricCache.set(cacheKey, value);
    }

    const previousTriggeredAt = rule.lastTriggeredAt;
    const storedValue = clampInt(value);

    if (!compareMetric(value, rule.operator, rule.threshold)) {
      await db.biAutomationRule.updateMany({
        where: {
          id: rule.id,
          companyId: rule.companyId,
          active: true,
          lastTriggeredAt: previousTriggeredAt,
        },
        data: {
          lastRunAt: now,
          lastValue: storedValue,
          lastResult: "Condição não atendida",
        },
      });
      continue;
    }

    // Trava otimista: duas execuções simultâneas do cron não disparam a mesma regra.
    const claimed = await db.biAutomationRule.updateMany({
      where: {
        id: rule.id,
        companyId: rule.companyId,
        active: true,
        lastTriggeredAt: previousTriggeredAt,
      },
      data: {
        lastTriggeredAt: now,
        lastRunAt: now,
        lastValue: storedValue,
        lastResult: "Disparo em andamento",
      },
    });
    if (claimed.count !== 1) {
      summary.skipped += 1;
      continue;
    }

    summary.triggered += 1;
    let result: string;
    try {
      result = await executeAction(rule, now);
    } catch {
      result = "Falha ao executar a ação";
    }

    try {
      await db.biAutomationRule.updateMany({
        where: { id: rule.id, companyId: rule.companyId },
        data: { lastResult: result },
      });
      await db.biAutomationRun.create({
        data: {
          companyId: rule.companyId,
          ruleId: rule.id,
          value: storedValue,
          action: rule.action,
          result,
        },
      });
    } catch (error) {
      console.error("[bi/automations] falha ao registrar disparo", {
        ruleId: rule.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }

    // Disparo é do cron/sistema, não do usuário que criou a regra: ator nulo
    // evita atribuir a execução automática a uma pessoa e não prende o
    // histórico de auditoria ao vínculo do criador.
    await audit({
      companyId: rule.companyId,
      actorUserId: null,
      action: "bi.automation_triggered",
      entity: "BiAutomationRule",
      entityId: rule.id,
      metadata: {
        origin: "system",
        metric: rule.metric,
        operator: rule.operator,
        threshold: rule.threshold,
        value: storedValue,
        action: rule.action,
        result,
      },
    });
  }

  return summary;
}
