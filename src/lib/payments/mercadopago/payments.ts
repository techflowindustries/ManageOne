import "server-only";
import { amountToCents, mercadopagoRequest } from "@/lib/payments/mercadopago/client";

/**
 * Consulta do pagamento subjacente (`/v1/payments/{id}`).
 *
 * `authorized_payment.status = processed` **não** significa pago: a cobrança
 * recorrente pode estar vencida, reembolsada ou contestada. Quem libera acesso
 * é sempre o status do pagamento real, obtido aqui.
 */

export type PaymentSnapshot = {
  id: string;
  status: string;
  statusDetail: string | null;
  externalReference: string | null;
  amountCents: number | null;
  currencyId: string | null;
  paymentMethodId: string | null;
  dateApproved: string | null;
  installments: number | null;
};

type RawPayment = {
  id?: string | number;
  status?: string;
  status_detail?: string;
  external_reference?: string | null;
  transaction_amount?: number | string;
  currency_id?: string | null;
  payment_method_id?: string | null;
  date_approved?: string | null;
  installments?: number;
};

export async function getPayment(paymentId: string | number): Promise<PaymentSnapshot> {
  const raw = await mercadopagoRequest<RawPayment>({
    method: "GET",
    path: `/v1/payments/${encodeURIComponent(String(paymentId))}`,
  });

  return {
    id: raw.id === undefined || raw.id === null ? "" : String(raw.id),
    status: raw.status ?? "unknown",
    statusDetail: raw.status_detail ?? null,
    externalReference: raw.external_reference ?? null,
    amountCents: amountToCents(raw.transaction_amount),
    currencyId: raw.currency_id ?? null,
    paymentMethodId: raw.payment_method_id ?? null,
    dateApproved: raw.date_approved ?? null,
    installments: typeof raw.installments === "number" ? raw.installments : null,
  };
}
