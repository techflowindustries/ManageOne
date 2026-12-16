import "server-only";
import type { PaymentMethod } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notifyCompany } from "@/lib/services/notifications";
import { nextMonthlyPeriodEnd } from "@/lib/payments/rules";

/**
 * Serviço central de ativação e renovação.
 *
 * É o único lugar que estende o período da assinatura. O administrador, o
 * webhook do provedor, o botão "verificar agora" e a conciliação agendada
 * passam todos por aqui — assim a regra de idempotência e o cálculo do
 * vencimento não divergem entre caminhos.
 *
 * A guarda de status dentro do `updateMany` é a idempotência real: se dois
 * avisos chegarem juntos, apenas um encontra o pagamento pendente (ou recusado
 * localmente, quando `reviveRejected` é autorizado) e estende o período. O
 * outro não faz nada.
 */

export type ActivationSource = "admin" | "webhook" | "check" | "reconciliation";

export type ActivationResult = { activated: boolean; periodEnd: Date | null };

export type ActivationInput = {
  companyId: string;
  subscriptionId: string;
  paymentId: string;
  amountCents: number;
  paidAt: Date;
  confirmedById: string | null;
  source: ActivationSource;
  method?: PaymentMethod;
  reference?: string | null;
  notes?: string | null;
  providerPaymentId?: string | null;
  providerOrderId?: string | null;
  providerStatus?: string | null;
  providerStatusDetail?: string | null;
  /**
   * Permite confirmar uma cobrança marcada como `RECUSADO` localmente (por
   * expiração ou substituição) quando o provedor já comprovou o pagamento.
   * Sem essa opção, só `PENDENTE` é ativado.
   */
  reviveRejected?: boolean;
  /** Mantém a data de cancelamento para conciliar outras cobranças pré-cancelamento. */
  preserveCancellationAt?: boolean;
};

type ProviderStateInput = {
  paymentId: string;
  companyId: string;
  providerStatus?: string | null;
  providerStatusDetail?: string | null;
  providerOrderId?: string | null;
  providerPaymentId?: string | null;
  providerAuthorizedPaymentId?: string | null;
  markRejected?: boolean;
  notes?: string | null;
};

/** Estornos e contestações precisam ser registrados mesmo em pagamento confirmado. */
const REVERSAL_STATUSES = new Set(["refunded", "charged_back", "in_mediation"]);

const SOURCE_AUDIT_ACTION: Record<ActivationSource, string> = {
  admin: "payment.confirmed_by_admin",
  webhook: "payment.confirmed_by_webhook",
  check: "payment.confirmed_by_check",
  reconciliation: "payment.confirmed_by_reconciliation",
};

export async function activatePayment(input: ActivationInput): Promise<ActivationResult> {
  const now = new Date();

  const result = await db.$transaction(async (tx) => {
    // Serializa ativações de cobranças distintas da mesma assinatura. Sem este
    // lock, duas transações podem ler o mesmo currentPeriodEnd e ambas gravar
    // o mesmo próximo vencimento, confirmando dois pagamentos mas concedendo
    // apenas um mês. FOR UPDATE faz a segunda transação reler o período após
    // a primeira confirmar (READ COMMITTED do PostgreSQL).
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "Subscription"
      WHERE "id" = ${input.subscriptionId}
        AND "companyId" = ${input.companyId}
      FOR UPDATE
    `;

    const subscription = await tx.subscription.findFirst({
      where: { id: input.subscriptionId, companyId: input.companyId },
      select: { id: true, startedAt: true, currentPeriodEnd: true, lastPaymentAt: true },
    });
    if (!subscription) return null;

    const base =
      subscription.currentPeriodEnd && subscription.currentPeriodEnd.getTime() > now.getTime()
        ? subscription.currentPeriodEnd
        : now;
    const end = nextMonthlyPeriodEnd(subscription.currentPeriodEnd, now);

    const updated = await tx.payment.updateMany({
      where: {
        id: input.paymentId,
        companyId: input.companyId,
        status: input.reviveRejected ? { in: ["PENDENTE", "RECUSADO"] } : "PENDENTE",
      },
      data: {
        status: "CONFIRMADO",
        paidAt: input.paidAt,
        confirmedById: input.confirmedById,
        confirmedAt: now,
        ...(input.method ? { method: input.method } : {}),
        ...(input.providerPaymentId ? { providerPaymentId: input.providerPaymentId } : {}),
        ...(input.providerOrderId ? { providerOrderId: input.providerOrderId } : {}),
        ...(input.providerStatus ? { providerStatus: input.providerStatus } : {}),
        ...(input.providerStatusDetail ? { providerStatusDetail: input.providerStatusDetail } : {}),
        ...(input.reference ? { reference: input.reference } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
      },
    });

    // Já confirmado por outro caminho: não estende o período de novo.
    if (updated.count !== 1) return null;

    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: "ATIVA",
        startedAt: subscription.startedAt ?? now,
        currentPeriodStart: base,
        currentPeriodEnd: end,
        // Não anda para trás quando um evento antigo é reprocessado depois de
        // um pagamento mais recente.
        lastPaymentAt:
          subscription.lastPaymentAt && subscription.lastPaymentAt.getTime() > input.paidAt.getTime()
            ? subscription.lastPaymentAt
            : input.paidAt,
        suspendedAt: null,
        // Uma cobrança nova paga reabre a assinatura e desfaz um cancelamento
        // agendado (inclusive o de assinatura Pix/legada). A exceção é a
        // cobrança recorrente aprovada antes do cancelamento, que preserva o
        // registro para conciliação.
        ...(input.preserveCancellationAt
          ? {}
          : { cancelledAt: null, cancelAtPeriodEnd: false }),
        // Uma cobrança recebida reabre a assinatura, mas não altera o modo de
        // cobrança escolhido pelo cliente (Pix ou cartão recorrente).
      },
    });

    return { periodEnd: end };
  });

  if (!result) return { activated: false, periodEnd: null };

  const end = result.periodEnd;

  await notifyCompany({
    companyId: input.companyId,
    type: "ASSINATURA",
    title: "Pagamento confirmado",
    message: `Recebemos seu pagamento de ${(input.amountCents / 100).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    })}. Assinatura ativa até ${end.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
    priority: "ALTA",
    link: "/assinatura",
  });

  await audit({
    companyId: input.companyId,
    actorUserId: input.confirmedById,
    action: SOURCE_AUDIT_ACTION[input.source],
    entity: "Payment",
    entityId: input.paymentId,
    metadata: {
      amount: input.amountCents,
      periodEnd: end.toISOString(),
      source: input.source,
      method: input.method ?? null,
      reference: input.reference ?? null,
      providerOrderId: input.providerOrderId ?? null,
      providerPaymentId: input.providerPaymentId ?? null,
      revivedRejected: input.reviveRejected === true,
    },
  });

  return { activated: true, periodEnd: end };
}

/**
 * Atualiza o estado do provedor sem liberar acesso.
 *
 * Usado quando a cobrança ainda está pendente, foi recusada, estornada ou
 * contestada. Nunca muda o `status` do pagamento para CONFIRMADO.
 *
 * Duas regras importantes:
 * - um pagamento já confirmado **nunca** volta para `RECUSADO` por um aviso
 *   atrasado; o período pago permanece e o estorno fica registrado em
 *   `providerStatus` + auditoria;
 * - estorno/chargeback `in_mediation` é a exceção que atualiza o
 *   `providerStatus` de um pagamento confirmado, para o histórico não esconder
 *   o dinheiro devolvido.
 */
export async function updatePaymentProviderState(input: ProviderStateInput): Promise<void> {
  const normalizedStatus = (input.providerStatus ?? "").trim().toLowerCase();
  const isReversal = normalizedStatus !== "" && REVERSAL_STATUSES.has(normalizedStatus);

  const before = await db.payment.findFirst({
    where: { id: input.paymentId, companyId: input.companyId },
    select: { status: true, providerStatus: true },
  });
  if (!before) return;

  await db.payment.updateMany({
    // Avisos comuns não sobrescrevem o estado de um pagamento confirmado.
    // Estorno/contestação precisa aparecer no histórico.
    where: {
      id: input.paymentId,
      companyId: input.companyId,
      ...(isReversal ? {} : { status: { not: "CONFIRMADO" } }),
    },
    data: {
      ...(input.providerStatus !== undefined ? { providerStatus: input.providerStatus } : {}),
      ...(input.providerStatusDetail !== undefined
        ? { providerStatusDetail: input.providerStatusDetail }
        : {}),
      ...(input.providerOrderId ? { providerOrderId: input.providerOrderId } : {}),
      ...(input.providerPaymentId ? { providerPaymentId: input.providerPaymentId } : {}),
      ...(input.providerAuthorizedPaymentId
        ? { providerAuthorizedPaymentId: input.providerAuthorizedPaymentId }
        : {}),
      ...(input.notes ? { notes: input.notes } : {}),
    },
  });

  // `markRejected` só rebaixa quem ainda não foi confirmado. Confirmado com
  // estorno continua CONFIRMADO: apagar o status esconderia o período pago.
  if (input.markRejected) {
    await db.payment.updateMany({
      where: {
        id: input.paymentId,
        companyId: input.companyId,
        status: { not: "CONFIRMADO" },
      },
      data: { status: "RECUSADO" },
    });
  }

  const previousStatus = (before.providerStatus ?? "").trim().toLowerCase();
  if (isReversal && before.status === "CONFIRMADO" && previousStatus !== normalizedStatus) {
    await audit({
      companyId: input.companyId,
      actorUserId: null,
      action: `payment.${normalizedStatus}`,
      entity: "Payment",
      entityId: input.paymentId,
      metadata: {
        providerStatus: input.providerStatus ?? null,
        providerStatusDetail: input.providerStatusDetail ?? null,
        source: "webhook",
      },
    });
  }
}
