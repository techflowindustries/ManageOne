import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { CRON_SECRET } from "@/lib/config";
import { autonomousOperationsEngine } from "@/lib/ai/autonomous";
import { emitAiHealthAlertsForAllCompanies } from "@/lib/ai/core/health";
import { runBiAutomations } from "@/lib/bi/automations";

/**
 * Cron persistente de Operações Autônomas (Etapa 3) e saúde da IA (Etapa 4).
 *
 * - Protegido por `CRON_SECRET` via Bearer ou `x-cron-secret` com comparação
 *   em tempo constante (`timingSafeEqual`).
 * - Executa automações vencidas (`AutonomousSchedule`) com lock otimista e
 *   idempotência por janela, sem timers em memória.
 * - Emite os alertas internos de saúde da IA com deduplicação atômica no banco
 *   (o GET /api/ai/health é somente leitura).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" } as const;

function json(payload: Record<string, unknown>, status = 200) {
  return NextResponse.json(payload, { status, headers: NO_STORE });
}

function sameSecret(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const left = Buffer.from(candidate, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function authorized(request: NextRequest): boolean {
  if (!CRON_SECRET) return false;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const direct = request.headers.get("x-cron-secret") ?? "";
  return sameSecret(bearer, CRON_SECRET) || sameSecret(direct, CRON_SECRET);
}

export async function GET(request: NextRequest) {
  if (!CRON_SECRET) {
    return json({ ok: false, reason: "cron_nao_configurado" }, 503);
  }
  if (!authorized(request)) {
    return json({ ok: false, reason: "nao_autorizado" }, 401);
  }

  const now = new Date();
  try {
    // 1) Expira aprovações vencidas; 2) recupera tarefas/etapas presas por crash/timeout;
    // 3) executa automações agendadas vencidas. Todas as operações são condicionais/idempotentes.
    const approvals = await autonomousOperationsEngine.expireOverdueApprovals(now);
    const recovery = await autonomousOperationsEngine.recoverStuckOperations(now);
    const summary = await autonomousOperationsEngine.runDueSchedules(now);

    // 4) avalia as automações de BI (indicadores reais -> lembrete/notificação interna).
    const biAutomations = await runBiAutomations(now);

    // 5) alertas internos de saúde da IA (deduplicação atômica; falha não derruba o cron).
    let aiHealthAlerts: {
      companies: number;
      emitted: number;
      deduplicated: number;
      failed: number;
    };
    try {
      aiHealthAlerts = await emitAiHealthAlertsForAllCompanies({ now });
    } catch (error) {
      aiHealthAlerts = { companies: 0, emitted: 0, deduplicated: 0, failed: 1 };
      console.error("[cron/autonomous] falha ao emitir alertas de saúde da IA", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }

    return json({
      ok: true,
      executedAt: now.toISOString(),
      ...summary,
      approvalsExpired: approvals.expired,
      recovery,
      biAutomations,
      aiHealthAlerts,
    });
  } catch (error) {
    console.error("[cron/autonomous] falha ao executar automações agendadas", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return json({ ok: false, reason: "erro_execucao" }, 500);
  }
}
