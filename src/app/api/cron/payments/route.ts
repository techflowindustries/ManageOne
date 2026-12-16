import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import {
  CRON_SECRET,
  IS_PREVIEW_DEPLOYMENT,
  MERCADOPAGO_BILLING_READY,
  MP_CARD_RECURRING_ENABLED,
  MP_PIX_ORDERS_ENABLED,
} from "@/lib/config";
import { evaluateProviderOperationGate } from "@/lib/payments/environment";
import { isPreviewSimulationId } from "@/lib/payments/preview-simulation";
import { processWebhook } from "@/lib/payments/webhook-processor";
import { reconcileRecurringSubscription } from "@/lib/payments/subscriptions";
import {
  buildPixReconciliationCursorWhere,
  nextPixReconciliationCursor,
} from "@/lib/payments/reconciliation-cursor";

/**
 * Conciliação agendada.
 *
 * Webhook não é garantia de entrega. Esta rotina recupera o que se perdeu:
 * - cobranças recorrentes (consulta a preapproval e as authorized_payments);
 * - orders Pix pendentes (consulta a order e aplica a decisão normal);
 * - orders vencidas há mais de 2h viram RECUSADO para liberar nova cobrança.
 *
 * Protegida por `CRON_SECRET` (Bearer). Sem a variável, a rota responde 503 e
 * não faz nada — nunca fica aberta por omissão.
 *
 * Gate de ambiente (R5):
 * - Preview Deployment nunca concilia (retorna 200 `skipped: "preview"`), mesmo
 *   com credencial de teste e banco isolado;
 * - sem `billingReady` (ambiente ausente/inválido, credencial faltando ou
 *   Preview com credencial de produção) retorna 503 sem ler nem gravar dados;
 * - cada bloco (recorrência/Pix) só roda com a flag efetiva ligada, e
 *   assinaturas simuladas `preview_sim_*` são sempre ignoradas.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" } as const;
const PIX_EXPIRY_GRACE_MS = 2 * 60 * 60 * 1000;
const PIX_RECONCILIATION_BATCH_SIZE = 50;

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
  const gate = evaluateProviderOperationGate({
    billingReady: MERCADOPAGO_BILLING_READY,
    isPreviewDeployment: IS_PREVIEW_DEPLOYMENT,
    allowInPreview: false,
    featureEnabled: MP_CARD_RECURRING_ENABLED || MP_PIX_ORDERS_ENABLED,
  });

  if (!gate.allowed) {
    if (gate.reason === "environment_not_ready") {
      console.warn("[cron/payments] execução bloqueada: integração indisponível neste ambiente");
      return json({ ok: false, reason: "integracao_indisponivel" }, 503);
    }
    const skipped = gate.reason === "preview_blocked" ? "preview" : "integracao_desativada";
    console.info("[cron/payments] execução ignorada", skipped);
    return json({ ok: true, skipped, checkedAt: now.toISOString() });
  }

  const summary = {
    recurring: { checked: 0, activated: 0, errors: 0 },
    pix: { checked: 0, activated: 0, expired: 0, errors: 0 },
  };

  if (MP_CARD_RECURRING_ENABLED) {
    const subscriptions = await db.subscription.findMany({
      where: {
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: { not: null },
        NOT: { providerPreapprovalId: { startsWith: "preview_sim_" } },
      },
      orderBy: { updatedAt: "asc" },
      take: 50,
    });

    for (const subscription of subscriptions) {
      if (isPreviewSimulationId(subscription.providerPreapprovalId)) continue;
      summary.recurring.checked += 1;
      try {
        const result = await reconcileRecurringSubscription(subscription);
        summary.recurring.activated += result.activated;
      } catch (error) {
        summary.recurring.errors += 1;
        console.error(
          "[cron/payments] falha na recorrência",
          subscription.id,
          error instanceof Error ? error.message : "erro",
        );
      }
    }
  }

  if (MP_PIX_ORDERS_ENABLED) {
    // Persistent keyset cursor: each run advances through the full queue in
    // bounded batches instead of repeatedly selecting the same first 50 rows.
    const reconciliationCursor = await db.paymentReconciliationCursor.upsert({
      where: { id: "pix" },
      create: { id: "pix" },
      update: {},
    });

    const pendingOrders = await db.payment.findMany({
      where: {
        AND: [
          {
            provider: "mercadopago",
            providerOrderId: { not: null },
            OR: [
              { status: "PENDENTE" },
              // Uma cobrança marcada RECUSADO localmente ainda pode ter sido paga
              // no provedor (Pix pago no limite da expiração ou webhook perdido).
              // Reconsulta por até 7 dias — sem isso o pagamento nunca é reconhecido.
              { status: "RECUSADO", createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
            ],
          },
          buildPixReconciliationCursorWhere(reconciliationCursor),
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: PIX_RECONCILIATION_BATCH_SIZE,
      select: { id: true, companyId: true, providerOrderId: true, pixExpiresAt: true, status: true, createdAt: true },
    });

    for (const payment of pendingOrders) {
      if (!payment.providerOrderId) continue;
      summary.pix.checked += 1;

      try {
        const result = await processWebhook({ topic: "order", resourceId: payment.providerOrderId });
        if (result === "ativado") {
          summary.pix.activated += 1;
          continue;
        }

        const expired =
          payment.pixExpiresAt !== null &&
          payment.pixExpiresAt.getTime() + PIX_EXPIRY_GRACE_MS < now.getTime();

        // Vencida sem confirmação de pagamento: `pending` ou status que não
        // soubemos interpretar. Nunca expira `pedido_review` (estorno/contestação)
        // nem `ignorado_*`/`pedido_desconhecido` (exigem conferência).
        if (expired && (result === "pedido_pending" || result === "pedido_unknown")) {
          const marked = await db.payment.updateMany({
            where: { id: payment.id, companyId: payment.companyId, status: "PENDENTE" },
            data: { status: "RECUSADO", notes: "Cobrança Pix expirada sem pagamento." },
          });
          if (marked.count === 1) summary.pix.expired += 1;
        }
      } catch (error) {
        summary.pix.errors += 1;
        console.error(
          "[cron/payments] falha na order",
          payment.providerOrderId,
          error instanceof Error ? error.message : "erro",
        );
      }
    }

    // Compare-and-set prevents overlapping cron invocations from overwriting
    // a cursor that another invocation has already advanced.
    const nextCursor = nextPixReconciliationCursor(pendingOrders, PIX_RECONCILIATION_BATCH_SIZE);
    await db.paymentReconciliationCursor.updateMany({
      where: {
        id: "pix",
        lastCreatedAt: reconciliationCursor.lastCreatedAt,
        lastPaymentId: reconciliationCursor.lastPaymentId,
      },
      data: nextCursor,
    });
  }

  await audit({
    companyId: null,
    action: "payments.reconciliation_run",
    entity: "Payment",
    entityId: null,
    metadata: { ...summary, at: now.toISOString() },
  });

  return json({ ok: true, ...summary, checkedAt: now.toISOString() });
}
