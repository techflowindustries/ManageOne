import "server-only";
import { db } from "@/lib/db";
import { activatePayment, updatePaymentProviderState } from "@/lib/payments/activate";
import {
  decideOrderActivation,
  decidePaymentActivation,
  mapOrderStatus,
  mapPreapprovalStatus,
} from "@/lib/payments/status";
import { shouldCancelImmediately } from "@/lib/payments/billing-rules";
import { isPreviewSimulationId } from "@/lib/payments/preview-simulation";
import { applyAuthorizedPayment } from "@/lib/payments/subscriptions";
import {
  getAuthorizedPayment,
  getPreapproval,
  searchAuthorizedPayments,
} from "@/lib/payments/mercadopago/preapprovals";
import { getOrder } from "@/lib/payments/mercadopago/orders";
import { getPayment } from "@/lib/payments/mercadopago/payments";
import type { WebhookTopic } from "@/lib/payments/webhook-events";

/**
 * Processa uma notificação **já autenticada e deduplicada**.
 *
 * O corpo da notificação nunca é tratado como prova: cada tópico consulta o
 * recurso na API do provedor com o Access Token do servidor. A ativação passa
 * sempre pelo serviço central.
 *
 * O retorno é uma string curta, gravada em `WebhookEvent.result` para
 * auditoria. Nunca contém dado pessoal nem credencial.
 */

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function processWebhook(input: {
  topic: WebhookTopic;
  resourceId: string;
}): Promise<string> {
  switch (input.topic) {
    case "order":
      return processOrder(input.resourceId);
    case "payment":
      return processPayment(input.resourceId);
    case "subscription_preapproval":
      return processPreapproval(input.resourceId);
    case "subscription_authorized_payment":
      return processAuthorizedPayment(input.resourceId);
    default:
      return "topico_desconhecido";
  }
}

async function processOrder(orderId: string): Promise<string> {
  const order = await getOrder(orderId);
  if (!order.id) return "pedido_invalido";

  const payment = await db.payment.findFirst({
    where: {
      OR: [
        { providerOrderId: order.id },
        ...(order.externalReference ? [{ id: order.externalReference }] : []),
      ],
    },
    select: {
      id: true,
      companyId: true,
      subscriptionId: true,
      amountCents: true,
      status: true,
      method: true,
      reference: true,
    },
  });

  if (!payment) return "pedido_desconhecido";
  if (order.externalReference && order.externalReference !== payment.id) {
    return "referencia_divergente";
  }

  const firstPayment = order.payments[0] ?? null;
  const transactionPaid = ["processed", "approved"].includes((firstPayment?.status ?? "").trim().toLowerCase());
  const state = mapOrderStatus(order.status) === "paid" || transactionPaid
    ? "paid"
    : mapOrderStatus(order.status);

  if (state !== "paid") {
    await updatePaymentProviderState({
      paymentId: payment.id,
      companyId: payment.companyId,
      providerOrderId: order.id,
      providerPaymentId: firstPayment?.id || null,
      providerStatus: order.status,
      providerStatusDetail: order.statusDetail,
      markRejected: state === "rejected",
      notes:
        state === "rejected"
          ? `Cobrança ${order.status} no provedor.`
          : state === "review"
            ? `Estorno/contestação (${order.status}) registrado no provedor.`
            : undefined,
    });
    return `pedido_${state}`;
  }

  const decision = decideOrderActivation({
    orderStatus: transactionPaid ? "processed" : order.status,
    externalReference: order.externalReference,
    paidAmountCents: order.totalAmountCents,
    currencyId: order.currencyId,
    installments: payment.method === "CARTAO" ? firstPayment?.installments ?? null : null,
    payment: { status: payment.status, amountCents: payment.amountCents },
  });

  if (decision.action === "ignore") return `ignorado_${decision.reason}`;

  const subscriptionId =
    payment.subscriptionId ??
    (await db.subscription.findUnique({
      where: { companyId: payment.companyId },
      select: { id: true },
    }))?.id ??
    null;

  if (!subscriptionId) return "assinatura_inexistente";

  const result = await activatePayment({
    companyId: payment.companyId,
    subscriptionId,
    paymentId: payment.id,
    amountCents: payment.amountCents,
    paidAt: new Date(),
    confirmedById: null,
    source: "webhook",
    method: payment.method,
    reference: order.externalReference,
    providerOrderId: order.id,
    providerPaymentId: firstPayment?.id || null,
    providerStatus: order.status,
    providerStatusDetail: order.statusDetail,
    // A cobrança pode ter sido marcada RECUSADO localmente por expiração ou
    // substituição; o provedor diz que foi paga e isso prevalece.
    reviveRejected: true,
  });

  return result.activated ? "ativado" : "ja_confirmado";
}

async function processPayment(paymentId: string): Promise<string> {
  const providerPayment = await getPayment(paymentId);
  if (!providerPayment.id) return "pagamento_invalido";

  // 1) Cobrança avulsa (Orders API) já registrada.
  let local =
    (await db.payment.findUnique({
      where: { providerPaymentId: providerPayment.id },
      select: {
        id: true,
        companyId: true,
        subscriptionId: true,
        amountCents: true,
        status: true,
        method: true,
      },
    })) ?? null;

  // 2) Order criada, mas o id do pagamento ainda não estava gravado.
  if (!local && providerPayment.externalReference) {
    local = await db.payment.findFirst({
      where: {
        id: providerPayment.externalReference,
        provider: "mercadopago",
        providerOrderId: { not: null },
      },
      select: {
        id: true,
        companyId: true,
        subscriptionId: true,
        amountCents: true,
        status: true,
        method: true,
      },
    });
  }

  if (local) {
    const decision = decidePaymentActivation({
      paymentStatus: providerPayment.status,
      externalReference: providerPayment.externalReference,
      paidAmountCents: providerPayment.amountCents,
      currencyId: providerPayment.currencyId,
      installments: providerPayment.installments,
      payment: { status: local.status, amountCents: local.amountCents },
    });

    if (decision.action === "ignore") {
      const normalized = providerPayment.status.trim().toLowerCase();
      const rejected = ["rejected", "cancelled", "refunded", "charged_back"].includes(normalized);
      // Mesmo um pagamento já confirmado precisa registrar estorno/chargeback;
      // `updatePaymentProviderState` preserva o status e audita a devolução.
      await updatePaymentProviderState({
        paymentId: local.id,
        companyId: local.companyId,
        providerPaymentId: providerPayment.id,
        providerStatus: providerPayment.status,
        providerStatusDetail: providerPayment.statusDetail,
        markRejected: rejected && local.status !== "CONFIRMADO",
        notes: rejected ? `Cobrança ${providerPayment.status} no provedor.` : undefined,
      });
      return `ignorado_${decision.reason}`;
    }

    const subscriptionId =
      local.subscriptionId ??
      (await db.subscription.findUnique({
        where: { companyId: local.companyId },
        select: { id: true },
      }))?.id ??
      null;
    if (!subscriptionId) return "assinatura_inexistente";

    const result = await activatePayment({
      companyId: local.companyId,
      subscriptionId,
      paymentId: local.id,
      amountCents: local.amountCents,
      paidAt: parseDate(providerPayment.dateApproved) ?? new Date(),
      confirmedById: null,
      source: "webhook",
      method: local.method,
      providerPaymentId: providerPayment.id,
      providerStatus: providerPayment.status,
      providerStatusDetail: providerPayment.statusDetail,
      reviveRejected: true,
    });
    return result.activated ? "ativado" : "ja_confirmado";
  }

  // 3) Recorrência: o pagamento pertence a uma preapproval.
  if (!providerPayment.externalReference) return "pagamento_desconhecido";

  const subscription = await db.subscription.findUnique({
    where: { companyId: providerPayment.externalReference },
  });
  if (!subscription?.providerPreapprovalId) return "assinatura_desconhecida";
  // R7: vínculo simulado do Preview nunca é enviado ao provedor.
  if (isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return "preview_simulation_ignorada";
  }

  const charges = await searchAuthorizedPayments(subscription.providerPreapprovalId, 20);
  const charge = charges.find((item) => item.paymentId === providerPayment.id);
  if (!charge) return "cobranca_nao_encontrada";

  const preapproval = await getPreapproval(subscription.providerPreapprovalId);
  const result = await applyAuthorizedPayment({
    subscription,
    authorizedPaymentId: charge.id,
    preapprovalStatus: preapproval.status,
  });

  return result.applied ? `recorrente_${result.reason}` : `ignorado_${result.reason}`;
}

/**
 * Ciclo de vida da assinatura.
 *
 * Este handler **nunca** ativa acesso: só espelha o estado do provedor. Um
 * evento antigo de `authorized` não reabre assinatura cancelada porque a
 * liberação exige pagamento aprovado e a preapproval correspondente.
 */
async function processPreapproval(preapprovalId: string): Promise<string> {
  if (isPreviewSimulationId(preapprovalId)) return "preview_simulation_ignorada";
  const preapproval = await getPreapproval(preapprovalId);
  const subscription = await db.subscription.findUnique({
    where: { providerPreapprovalId: preapprovalId },
  });
  if (!subscription) return "assinatura_desconhecida";

  const mapped = mapPreapprovalStatus(preapproval.status);
  const now = new Date();
  const closeNow =
    mapped === "cancelled" && shouldCancelImmediately(subscription.currentPeriodEnd, now);

  await db.subscription.update({
    where: { id: subscription.id },
    data: {
      providerStatus: preapproval.status,
      nextChargeAt: parseDate(preapproval.nextPaymentDate),
      ...(mapped === "cancelled"
        ? {
            cancelAtPeriodEnd: !closeNow,
            ...(closeNow ? { status: "CANCELADA" as const } : {}),
          }
        : {}),
    },
  });

  return `preapproval_${mapped}`;
}

async function processAuthorizedPayment(authorizedPaymentId: string): Promise<string> {
  const charge = await getAuthorizedPayment(authorizedPaymentId);
  if (!charge.preapprovalId) return "cobranca_sem_assinatura";

  const subscription = await db.subscription.findUnique({
    where: { providerPreapprovalId: charge.preapprovalId },
  });
  if (!subscription) return "assinatura_desconhecida";
  if (isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return "preview_simulation_ignorada";
  }

  const preapproval = await getPreapproval(charge.preapprovalId);
  const result = await applyAuthorizedPayment({
    subscription,
    authorizedPaymentId: charge.id,
    preapprovalStatus: preapproval.status,
  });

  return result.applied ? `recorrente_${result.reason}` : `ignorado_${result.reason}`;
}
