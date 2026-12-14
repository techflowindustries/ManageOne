import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import {
  MERCADOPAGO_ENV,
  MERCADOPAGO_ENV_ISSUE,
  MERCADOPAGO_SANDBOX,
  MERCADOPAGO_WEBHOOK_SECRET,
  MP_CARD_ONEOFF_ENABLED,
  MP_CARD_RECURRING_ENABLED,
  MP_PIX_ORDERS_ENABLED,
  PIX_PROVIDER,
} from "@/lib/config";
import { isMercadoPagoConfigured } from "@/lib/payments/mercadopago/client";
import { MercadoPagoError } from "@/lib/payments/mercadopago/client";
import {
  isSupportedTopic,
  normalizeTopic,
  buildWebhookDedupeKey,
} from "@/lib/payments/webhook-events";
import {
  markWebhookEventProcessed,
  registerWebhookEvent,
} from "@/lib/payments/webhook-events-store";
import { verifyMercadoPagoWebhookSignature } from "@/lib/payments/mercadopago-signature";
import { processWebhook } from "@/lib/payments/webhook-processor";

/**
 * Webhook unificado do Mercado Pago: Orders (Pix/cartão) + Assinaturas.
 *
 * Ordem de defesa:
 * 1. `x-signature` (HMAC-SHA256) — sem ela, nada é processado;
 * 2. deduplicação por id da notificação (`WebhookEvent`);
 * 3. consulta autenticada ao recurso — o corpo é só um aviso;
 * 4. ativação idempotente no serviço central.
 *
 * Códigos: 2xx = tratado/ignorado em definitivo; 401 = assinatura inválida;
 * 5xx = falha temporária (o provedor deve reenviar).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" } as const;

function json(payload: Record<string, unknown>, status = 200) {
  return NextResponse.json(payload, { status, headers: NO_STORE });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/** Diagnóstico sem revelar segredo algum. */
export async function GET() {
  const configured = isMercadoPagoConfigured() && Boolean(MERCADOPAGO_WEBHOOK_SECRET);
  return json({
    ok: true,
    provider: PIX_PROVIDER,
    enabled: configured,
    environment: MERCADOPAGO_ENV ?? "unset",
    sandbox: MERCADOPAGO_SANDBOX,
    issue: MERCADOPAGO_ENV_ISSUE,
    topics: {
      order: MP_PIX_ORDERS_ENABLED,
      cardOneOff: MP_CARD_ONEOFF_ENABLED,
      cardRecurring: MP_CARD_RECURRING_ENABLED,
    },
    checkedAt: new Date().toISOString(),
  });
}

export async function POST(request: NextRequest) {
  if (!MERCADOPAGO_WEBHOOK_SECRET) {
    return json({ ok: false, reason: "webhook_nao_configurado" }, 503);
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = asRecord(await request.json());
  } catch {
    body = null;
  }

  const search = request.nextUrl.searchParams;
  const dataRecord = asRecord(body?.data);

  const type =
    search.get("type") ??
    search.get("topic") ??
    asString(body?.type) ??
    asString(body?.topic);
  const dataId =
    search.get("data.id") ??
    search.get("data_id") ??
    asString(dataRecord?.id);

  if (!isSupportedTopic(type)) {
    // Tópico fora do escopo (ou desconhecido): confirma para não gerar reenvio infinito.
    return json({ ok: true, ignored: "topico", type: type ?? null });
  }
  if (!dataId) {
    return json({ ok: false, reason: "sem_data_id" }, 400);
  }

  const signature = verifyMercadoPagoWebhookSignature({
    signatureHeader: request.headers.get("x-signature"),
    requestId: request.headers.get("x-request-id"),
    dataId,
    secret: MERCADOPAGO_WEBHOOK_SECRET,
  });
  if (!signature.ok) {
    console.warn("[mp/webhook] assinatura rejeitada", signature.reason);
    return json({ ok: false, reason: "assinatura_invalida" }, 401);
  }

  // Credenciais existem (a assinatura já provou), mas nenhum recurso está ligado.
  if (!MP_PIX_ORDERS_ENABLED && !MP_CARD_ONEOFF_ENABLED && !MP_CARD_RECURRING_ENABLED) {
    return json({ ok: true, ignored: "integracao_desativada" });
  }

  const topic = normalizeTopic(type);
  const dedupeKey = buildWebhookDedupeKey({
    topic,
    resourceId: dataId,
    eventId: asString(body?.id),
    action: asString(body?.action),
    ts: request.headers.get("x-signature")?.match(/ts=(\d+)/)?.[1] ?? null,
  });

  let registration;
  try {
    registration = await registerWebhookEvent({
      topic,
      dedupeKey,
      resourceId: dataId,
      eventId: asString(body?.id),
      action: asString(body?.action),
    });
  } catch (error) {
    console.error("[mp/webhook] falha ao registrar evento", error instanceof Error ? error.message : "erro");
    return json({ ok: false, reason: "falha_registro" }, 500);
  }

  if (registration.status === "duplicate") {
    return json({ ok: true, duplicate: true });
  }

  try {
    const result = await processWebhook({ topic, resourceId: dataId });
    await markWebhookEventProcessed(registration.id, result);

    revalidatePath("/assinatura");
    revalidatePath("/painel");
    revalidatePath("/admin");

    return json({ ok: true, result });
  } catch (error) {
    // Recurso inexistente no provedor é uma condição definitiva: não há
    // benefício em pedir reenvios. A assinatura já foi validada.
    if (error instanceof MercadoPagoError && error.status === 404) {
      await markWebhookEventProcessed(registration.id, "recurso_nao_encontrado");
      console.warn("[mp/webhook] recurso inexistente no provedor", topic, dataId);
      return json({ ok: true, ignored: "recurso_nao_encontrado" });
    }

    // Falhas transitórias do provedor mantêm o evento pendente para retry.
    const transient =
      error instanceof MercadoPagoError && (error.status === null || (error.status ?? 0) >= 500);

    await audit({
      companyId: null,
      action: "payment.webhook_failed",
      entity: "WebhookEvent",
      entityId: registration.id,
      metadata: {
        topic,
        resourceId: dataId,
        transient,
        status: error instanceof MercadoPagoError ? error.status : null,
      },
    }).catch(() => undefined);

    console.error(
      "[mp/webhook] falha ao processar",
      topic,
      error instanceof Error ? error.message : "erro",
    );
    return json({ ok: false, reason: transient ? "provedor_indisponivel" : "falha_processamento" }, transient ? 502 : 500);
  }
}

/**
 * Alguns testes de configuração do painel usam GET em `/api/webhooks`.
 * O Mercado Pago envia POST; uma chamada GET não deve alterar nada.
 */
export async function HEAD() {
  return new NextResponse(null, { status: 200, headers: NO_STORE });
}
