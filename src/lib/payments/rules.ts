/**
 * Regras puras da cobrança Pix automática.
 *
 * Sem banco, sem rede e sem "server-only": o webhook e os testes usam
 * exatamente a mesma decisão. Toda autorização é tomada aqui, nunca a partir
 * do corpo da notificação (que é dado não confiável).
 */

/** Valores em centavos, arredondando como o provedor faz (49.9 -> 4990). */
export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export type ActivationReason =
  | "not_approved"
  | "missing_reference"
  | "unknown_payment"
  | "already_confirmed"
  | "rejected"
  | "amount_mismatch";

export type ActivationDecision = { action: "activate" } | { action: "ignore"; reason: ActivationReason };

export type PaymentState = {
  status: "PENDENTE" | "CONFIRMADO" | "RECUSADO";
  amountCents: number;
};

/**
 * Decide o que fazer com a notificação de pagamento já verificada no provedor.
 *
 * Ordem importa:
 * 1. Só pagamento aprovado libera acesso.
 * 2. Precisa apontar para uma cobrança nossa.
 * 3. Repetição do mesmo aviso é ignorada (idempotência).
 * 4. Valor pago tem que ser exatamente o cobrado.
 */
export function decideActivation(input: {
  providerStatus: string;
  externalReference: string | null;
  paidAmountCents: number;
  payment: PaymentState | null;
}): ActivationDecision {
  if (input.providerStatus !== "approved") {
    return { action: "ignore", reason: "not_approved" };
  }
  if (!input.externalReference) {
    return { action: "ignore", reason: "missing_reference" };
  }
  if (!input.payment) {
    return { action: "ignore", reason: "unknown_payment" };
  }
  if (input.payment.status === "CONFIRMADO") {
    return { action: "ignore", reason: "already_confirmed" };
  }
  if (input.payment.status === "RECUSADO") {
    return { action: "ignore", reason: "rejected" };
  }
  if (input.paidAmountCents !== input.payment.amountCents) {
    return { action: "ignore", reason: "amount_mismatch" };
  }
  return { action: "activate" };
}

/** Período de 30 dias, somando ao período vigente quando ainda não venceu. */
export const PERIOD_DAYS = 30;

export function nextPeriodEnd(currentPeriodEnd: Date | null, now: Date): Date {
  const base =
    currentPeriodEnd && currentPeriodEnd.getTime() > now.getTime() ? currentPeriodEnd : now;
  const end = new Date(base.getTime());
  end.setDate(end.getDate() + PERIOD_DAYS);
  return end;
}
