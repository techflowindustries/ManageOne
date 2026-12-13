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
  // Recusa local (ex.: cobrança expirada ou substituída) não anula um
  // pagamento aprovado no provedor. A idempotência fica em `activatePayment`.
  if (input.paidAmountCents !== input.payment.amountCents) {
    return { action: "ignore", reason: "amount_mismatch" };
  }
  return { action: "activate" };
}

/** Período de 30 dias (fluxo legado). Mantido para compatibilidade. */
export const PERIOD_DAYS = 30;

export function nextPeriodEnd(currentPeriodEnd: Date | null, now: Date): Date {
  const base =
    currentPeriodEnd && currentPeriodEnd.getTime() > now.getTime() ? currentPeriodEnd : now;
  const end = new Date(base.getTime());
  end.setDate(end.getDate() + PERIOD_DAYS);
  return end;
}

/**
 * Soma meses a uma data preservando o "dia do aniversário".
 *
 * Um mês não tem 30 dias: 31/01 + 1 mês é 28/02 (ou 29/02 em ano bissexto), e
 * 31/03 + 1 mês é 30/04. O ajuste é feito em UTC para não depender do fuso do
 * servidor — as datas de assinatura são gravadas em UTC.
 */
export function addMonthsClamped(date: Date, months: number): Date {
  const target = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() + months,
      1,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
  const daysInTargetMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), daysInTargetMonth));
  return target;
}

/**
 * Renovação mensal de verdade: soma **1 mês** ao período vigente (ou a hoje,
 * quando já venceu). Nunca soma 30 dias corridos.
 */
export function nextMonthlyPeriodEnd(currentPeriodEnd: Date | null, now: Date): Date {
  const base =
    currentPeriodEnd && currentPeriodEnd.getTime() > now.getTime() ? currentPeriodEnd : now;
  return addMonthsClamped(base, 1);
}
