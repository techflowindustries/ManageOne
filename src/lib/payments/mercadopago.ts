import "server-only";
import { MERCADOPAGO_ACCESS_TOKEN, PIX_PROVIDER, PIX_WEBHOOK_URL } from "@/lib/config";

/**
 * Cliente mínimo da API do Mercado Pago para cobrança Pix.
 *
 * Tudo roda no servidor: o token nunca vai para o navegador. As funções
 * devolvem dados normalizados — quem decide liberar acesso é `rules.ts`, não
 * este arquivo.
 */

const API_BASE = "https://api.mercadopago.com";
const TIMEOUT_MS = 15_000;

export class PixProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "PixProviderError";
  }
}

export type CreatedPixCharge = {
  providerPaymentId: string;
  status: string;
  pixCode: string;
  pixQrBase64: string | null;
  expiresAt: Date | null;
};

export type ProviderPayment = {
  providerPaymentId: string;
  status: string;
  externalReference: string | null;
  amountCents: number;
  approvedAt: Date | null;
};

type MercadoPagoPayment = {
  id?: number | string;
  status?: string;
  external_reference?: string | null;
  transaction_amount?: number;
  date_approved?: string | null;
  date_of_expiration?: string | null;
  point_of_interaction?: {
    transaction_data?: {
      qr_code?: string | null;
      qr_code_base64?: string | null;
    } | null;
  } | null;
};

function authHeaders(): Record<string, string> {
  if (!MERCADOPAGO_ACCESS_TOKEN) {
    throw new PixProviderError("Cobrança automática não configurada.", null);
  }
  return {
    authorization: `Bearer ${MERCADOPAGO_ACCESS_TOKEN}`,
    "content-type": "application/json",
  };
}

/** Extrai só uma mensagem segura; nunca devolve o corpo inteiro nem o token. */
async function providerError(response: Response): Promise<PixProviderError> {
  let detail = "";
  try {
    const body = (await response.json()) as { message?: unknown; error?: unknown };
    const candidate = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : "";
    detail = candidate.slice(0, 160);
  } catch {
    detail = "";
  }
  return new PixProviderError(
    detail ? `Mercado Pago recusou a operação: ${detail}` : `Mercado Pago respondeu ${response.status}.`,
    response.status,
  );
}

/**
 * Cria a cobrança Pix de um Payment já existente.
 *
 * `external_reference` é o id do Payment: é por ele que o webhook sabe qual
 * assinatura liberar. A chave de idempotência evita duas cobranças quando o
 * botão é clicado duas vezes.
 */
export async function createPixCharge(input: {
  paymentId: string;
  amountCents: number;
  description: string;
  payerEmail: string;
}): Promise<CreatedPixCharge> {
  const response = await fetch(`${API_BASE}/v1/payments`, {
    method: "POST",
    headers: { ...authHeaders(), "x-idempotency-key": input.paymentId },
    body: JSON.stringify({
      transaction_amount: Number((input.amountCents / 100).toFixed(2)),
      description: input.description.slice(0, 250),
      payment_method_id: "pix",
      external_reference: input.paymentId,
      notification_url: PIX_WEBHOOK_URL,
      payer: { email: input.payerEmail },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  if (!response.ok) throw await providerError(response);

  const body = (await response.json()) as MercadoPagoPayment;
  const transaction = body.point_of_interaction?.transaction_data;
  const pixCode = transaction?.qr_code ?? "";

  if (!body.id || !pixCode) {
    throw new PixProviderError("Mercado Pago não devolveu o código Pix da cobrança.", null);
  }

  const expiresAt = body.date_of_expiration ? new Date(body.date_of_expiration) : null;

  return {
    providerPaymentId: String(body.id),
    status: body.status ?? "pending",
    pixCode,
    pixQrBase64: transaction?.qr_code_base64 ?? null,
    expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
  };
}

/**
 * Consulta a cobrança no provedor.
 * Devolve `null` apenas quando o id não existe (404); falhas de rede sobem
 * como PixProviderError para quem chamou poder tentar de novo.
 */
export async function getPixPayment(providerPaymentId: string): Promise<ProviderPayment | null> {
  const response = await fetch(`${API_BASE}/v1/payments/${encodeURIComponent(providerPaymentId)}`, {
    method: "GET",
    headers: authHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  if (response.status === 404) return null;
  if (!response.ok) throw await providerError(response);

  const body = (await response.json()) as MercadoPagoPayment;
  if (!body.id) return null;

  const amount = typeof body.transaction_amount === "number" ? body.transaction_amount : 0;
  const approvedAt = body.date_approved ? new Date(body.date_approved) : null;

  return {
    providerPaymentId: String(body.id),
    status: typeof body.status === "string" ? body.status : "unknown",
    externalReference: typeof body.external_reference === "string" ? body.external_reference : null,
    amountCents: Math.round(amount * 100),
    approvedAt: approvedAt && !Number.isNaN(approvedAt.getTime()) ? approvedAt : null,
  };
}

export { PIX_PROVIDER };
