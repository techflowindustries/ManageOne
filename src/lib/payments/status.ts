/**
 * Mapeamento puro de status do Mercado Pago para o estado interno.
 *
 * Sem banco, sem rede e sem "server-only": o webhook, a conciliação e os
 * testes usam exatamente a mesma decisão. Nada aqui confia no corpo da
 * notificação — os dados chegam de uma consulta autenticada.
 */

export type OrderState = "paid" | "pending" | "rejected" | "review" | "unknown";

const ORDER_STATUS_MAP: Record<string, OrderState> = {
  processed: "paid",
  action_required: "pending",
  processing: "pending",
  created: "pending",
  failed: "rejected",
  canceled: "rejected",
  refunded: "review",
  charged_back: "review",
};

export function mapOrderStatus(status: string | null | undefined): OrderState {
  return ORDER_STATUS_MAP[(status ?? "").trim().toLowerCase()] ?? "unknown";
}

/**
 * Status do pagamento subjacente (`/v1/payments/{id}`).
 *
 * É a única fonte de verdade da recorrência: `authorized_payment.processed`
 * pode significar pago, vencido, estornado ou contestado.
 */
export function mapPaymentStatus(status: string | null | undefined): OrderState {
  switch ((status ?? "").trim().toLowerCase()) {
    case "approved":
      return "paid";
    case "pending":
    case "authorized":
    case "in_process":
      return "pending";
    case "rejected":
    case "cancelled":
      return "rejected";
    case "refunded":
    case "charged_back":
    case "in_mediation":
      return "review";
    default:
      return "unknown";
  }
}

export type PreapprovalState = "pending" | "active" | "paused" | "cancelled" | "unknown";

const PREAPPROVAL_STATUS_MAP: Record<string, PreapprovalState> = {
  pending: "pending",
  authorized: "active",
  paused: "paused",
  cancelled: "cancelled",
};

export function mapPreapprovalStatus(status: string | null | undefined): PreapprovalState {
  return PREAPPROVAL_STATUS_MAP[(status ?? "").trim().toLowerCase()] ?? "unknown";
}

export type PaymentStateLike = {
  status: "PENDENTE" | "CONFIRMADO" | "RECUSADO";
  amountCents: number;
};

export type ActivationDecision =
  | { action: "activate" }
  | {
      action: "ignore";
      reason:
        | "not_paid"
        | "missing_reference"
        | "unknown_payment"
        | "already_confirmed"
        | "rejected"
        | "amount_mismatch"
        | "currency_mismatch"
        | "invalid_installments"
        | "preapproval_inactive";
    };

type CommonChecks = {
  externalReference: string | null;
  paidAmountCents: number | null;
  currencyId: string | null | undefined;
  payment: PaymentStateLike | null;
};

/** Checagens comuns a Pix, cartão avulso e cobrança recorrente. */
function checkPayment(
  input: CommonChecks & { requireReference?: boolean },
): ActivationDecision | null {
  if (input.requireReference !== false && !input.externalReference) {
    return { action: "ignore", reason: "missing_reference" };
  }
  if (!input.payment) {
    return { action: "ignore", reason: "unknown_payment" };
  }
  if (input.payment.status === "CONFIRMADO") {
    return { action: "ignore", reason: "already_confirmed" };
  }
  // `RECUSADO` é um estado **local** (expiração, substituição por uma nova
  // cobrança ou recusa anterior). Não pode vetar um pagamento que o provedor
  // confirma como aprovado: o dinheiro entrou e o cliente precisa do acesso.
  // A transição atômica em `activatePayment` impede período duplicado.
  // Moeda diferente de BRL nunca libera acesso (proteção contra payload estranho).
  if (input.currencyId !== undefined && input.currencyId !== null) {
    if (input.currencyId.trim().toUpperCase() !== "BRL") {
      return { action: "ignore", reason: "currency_mismatch" };
    }
  }
  if (input.paidAmountCents === null || input.paidAmountCents !== input.payment.amountCents) {
    return { action: "ignore", reason: "amount_mismatch" };
  }
  return null;
}

export type OrderActivationInput = CommonChecks & {
  orderStatus: string | null | undefined;
  /** Só para cartão: o produto não vende parcelado. */
  installments?: number | null;
};

/**
 * Decide a ativação a partir de uma order.
 *
 * Ordem das checagens: pago → referência → cobrança conhecida → não repetida →
 * moeda → valor exato → parcelas.
 */
export function decideOrderActivation(input: OrderActivationInput): ActivationDecision {
  if (mapOrderStatus(input.orderStatus) !== "paid") {
    return { action: "ignore", reason: "not_paid" };
  }
  if (input.installments !== undefined && input.installments !== null && input.installments !== 1) {
    return { action: "ignore", reason: "invalid_installments" };
  }
  const failure = checkPayment(input);
  return failure ?? { action: "activate" };
}

export type PaymentActivationInput = CommonChecks & {
  paymentStatus: string | null | undefined;
  installments?: number | null;
};

/**
 * Decide a ativação a partir do pagamento subjacente (tópico `payment`).
 * Usado para cobranças avulsas no cartão e como reforço da recorrência.
 */
export function decidePaymentActivation(input: PaymentActivationInput): ActivationDecision {
  if (mapPaymentStatus(input.paymentStatus) !== "paid") {
    return { action: "ignore", reason: "not_paid" };
  }
  if (input.installments !== undefined && input.installments !== null && input.installments !== 1) {
    return { action: "ignore", reason: "invalid_installments" };
  }
  const failure = checkPayment(input);
  return failure ?? { action: "activate" };
}

export type RecurringActivationInput = CommonChecks & {
  preapprovalStatus: string | null | undefined;
  /** Status do pagamento subjacente (`/v1/payments/{id}`), não da cobrança. */
  paymentStatus: string | null | undefined;
  /** Data de aprovação devolvida pelo recurso autenticado de pagamento. */
  paymentApprovedAt?: string | Date | null;
  /** Data local do cancelamento iniciado pelo Manage One; nula se não comprovada. */
  cancelledAt?: Date | null;
};

/**
 * Decide a ativação de uma cobrança recorrente.
 *
 * `authorized_payment.status = processed` não basta: exige o pagamento
 * subjacente `approved`. Se a assinatura foi cancelada pelo Manage One,
 * só honraremos uma aprovação com timestamp comprovadamente anterior (ou
 * simultâneo) ao cancelamento. Sem timestamp confiável, falha de forma segura.
 */
export function decideRecurringActivation(input: RecurringActivationInput): ActivationDecision {
  const preapprovalState = mapPreapprovalStatus(input.preapprovalStatus);
  if (preapprovalState !== "active") {
    const approvedAt = input.paymentApprovedAt instanceof Date
      ? input.paymentApprovedAt
      : input.paymentApprovedAt
        ? new Date(input.paymentApprovedAt)
        : null;
    const validApprovedAt = approvedAt !== null && !Number.isNaN(approvedAt.getTime());
    const paidBeforeCancellation =
      preapprovalState === "cancelled" &&
      input.cancelledAt instanceof Date &&
      !Number.isNaN(input.cancelledAt.getTime()) &&
      validApprovedAt &&
      approvedAt !== null &&
      approvedAt.getTime() <= input.cancelledAt.getTime();
    if (!paidBeforeCancellation) {
      return { action: "ignore", reason: "preapproval_inactive" };
    }
  }
  if ((input.paymentStatus ?? "").trim().toLowerCase() !== "approved") {
    return { action: "ignore", reason: "not_paid" };
  }
  // O vínculo da recorrência é a preapproval, já conferida pelo chamador
  // (`authorized_payment.preapproval_id`). O `external_reference` do pagamento
  // subjacente é preenchido pelo provedor e nem sempre vem: exigi-lo bloquearia
  // um pagamento legítimo.
  const failure = checkPayment({ ...input, requireReference: false });
  return failure ?? { action: "activate" };
}
