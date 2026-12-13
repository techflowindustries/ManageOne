import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { MERCADOPAGO_WEBHOOK_SECRET, PIX_AUTOMATIC_ENABLED, PIX_PROVIDER } from "@/lib/config";
import { verifyMercadoPagoSignature } from "@/lib/payments/mercadopago-signature";
import { decideActivation, type ActivationReason } from "@/lib/payments/rules";
import { getPixPayment } from "@/lib/payments/mercadopago";
import { activatePayment } from "@/lib/payments/activate";

/**
 * Webhook do Mercado Pago.
 *
 * Regra de ouro: o corpo da notificação NÃO é prova de pagamento. Ele só diz
 * "consulte o pagamento X". A verdade vem da consulta autenticada à API do
 * provedor, e a liberação passa por `decideActivation` (status aprovado,
 * cobrança conhecida, não repetida, valor exato).
 *
 * Códigos de resposta:
 * - 2xx: processado ou ignorado de forma definitiva (o provedor para de tentar).
 * - 401: assinatura inválida (não é o provedor).
 * - 5xx: falha temporária (o provedor deve tentar de novo).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" } as const;

function json(payload: Record<string, unknown>, status = 200) {
  return NextResponse.json(payload, { status, headers: NO_STORE });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** GET serve para o provedor testar a URL e para diagnóstico manual. */
export async function GET() {
  return json({
    ok: true,
    provider: PIX_PROVIDER,
    enabled: PIX_AUTOMATIC_ENABLED,
    checkedAt: new Date().toISOString(),
  });
}

async function logIgnored(companyId: string | null, reason: ActivationReason, providerPaymentId: string) {
  if (!companyId) return;
  await audit({
    companyId,
    action: "payment.webhook_ignored",
    entity: "Payment",
    entityId: null,
    metadata: { reason, providerPaymentId, provider: PIX_PROVIDER },
  });
}

export async function POST(request: NextRequest) {
  if (!PIX_AUTOMATIC_ENABLED) {
    return json({ ok: false, reason: "pix_automatico_desativado" }, 503);
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = asRecord(await request.json());
  } catch {
    return json({ ok: false, reason: "json_invalido" }, 400);
  }
  if (!body) return json({ ok: false, reason: "json_invalido" }, 400);

  const search = request.nextUrl.searchParams;
  const dataRecord = asRecord(body.data);
  const bodyDataId =
    (typeof dataRecord?.id === "string" || typeof dataRecord?.id === "number" ? String(dataRecord.id) : null) ?? null;
  const dataId = search.get("data.id") ?? search.get("data_id") ?? bodyDataId;
  const type =
    search.get("type") ??
    (typeof body.type === "string" ? body.type : null) ??
    (typeof body.topic === "string" ? body.topic : null);

  // Só pagamentos interessam. Outros tópicos são confirmados e ignorados,
  // senão o provedor fica reenviando para sempre.
  if (type !== "payment") {
    return json({ ok: true, ignored: "topic", type });
  }
  if (!dataId) {
    return json({ ok: false, reason: "sem_data_id" }, 400);
  }

  const signature = verifyMercadoPagoSignature({
    signatureHeader: request.headers.get("x-signature"),
    requestId: request.headers.get("x-request-id"),
    dataId,
    secret: MERCADOPAGO_WEBHOOK_SECRET,
  });

  if (!signature.ok) {
    console.warn("[pix/webhook] assinatura rejeitada", signature.reason);
    return json({ ok: false, reason: "assinatura_invalida" }, 401);
  }

  let providerPayment;
  try {
    providerPayment = await getPixPayment(dataId);
  } catch (error) {
    // Falha de rede/provedor: pede nova tentativa.
    console.error("[pix/webhook] falha ao consultar pagamento", error instanceof Error ? error.message : "erro");
    return json({ ok: false, reason: "provedor_indisponivel" }, 502);
  }

  if (!providerPayment || providerPayment.providerPaymentId !== dataId) {
    return json({ ok: true, ignored: "pagamento_inexistente" });
  }

  const providerPaymentId = providerPayment.providerPaymentId;

  const byProvider = await db.payment.findUnique({
    where: { providerPaymentId },
    select: {
      id: true,
      companyId: true,
      subscriptionId: true,
      amountCents: true,
      status: true,
      reference: true,
    },
  });

  const payment =
    byProvider ??
    (providerPayment.externalReference
      ? await db.payment.findUnique({
          where: { id: providerPayment.externalReference },
          select: {
            id: true,
            companyId: true,
            subscriptionId: true,
            amountCents: true,
            status: true,
            reference: true,
          },
        })
      : null);

  // Cobrança conhecida, mas apontando para outro Payment: não é legítimo.
  if (payment && providerPayment.externalReference && providerPayment.externalReference !== payment.id) {
    await logIgnored(payment.companyId, "unknown_payment", providerPaymentId);
    return json({ ok: true, ignored: "referencia_divergente" });
  }

  const decision = decideActivation({
    providerStatus: providerPayment.status,
    externalReference: providerPayment.externalReference,
    paidAmountCents: providerPayment.amountCents,
    payment: payment ? { status: payment.status, amountCents: payment.amountCents } : null,
  });

  if (decision.action === "ignore") {
    await logIgnored(payment?.companyId ?? null, decision.reason, providerPaymentId);
    return json({ ok: true, ignored: decision.reason });
  }

  if (!payment) {
    // Inalcançável pelo decideActivation, mas mantém o tipo honesto.
    return json({ ok: true, ignored: "unknown_payment" });
  }

  const subscriptionId =
    payment.subscriptionId ??
    (
      await db.subscription.findUnique({ where: { companyId: payment.companyId }, select: { id: true } })
    )?.id ??
    null;

  if (!subscriptionId) {
    await logIgnored(payment.companyId, "unknown_payment", providerPaymentId);
    return json({ ok: true, ignored: "assinatura_inexistente" });
  }

  try {
    const result = await activatePayment({
      companyId: payment.companyId,
      subscriptionId,
      paymentId: payment.id,
      amountCents: payment.amountCents,
      paidAt: providerPayment.approvedAt ?? new Date(),
      confirmedById: null,
      source: "webhook",
      reference: payment.reference,
      providerPaymentId,
      reviveRejected: true,
    });

    if (!result.activated) {
      // Já confirmado entre a consulta e a transação: nada a fazer.
      return json({ ok: true, ignored: "already_confirmed" });
    }

    revalidatePath("/assinatura");
    revalidatePath("/painel");
    revalidatePath("/admin");

    return json({ ok: true, activated: true, paymentId: payment.id });
  } catch (error) {
    console.error("[pix/webhook] falha ao ativar", error instanceof Error ? error.message : "erro");
    return json({ ok: false, reason: "falha_ativacao" }, 500);
  }
}
