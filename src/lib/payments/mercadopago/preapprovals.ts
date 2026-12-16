import "server-only";
import {
  amountToCents,
  centsToAmount,
  mercadopagoRequest,
  type MercadoPagoRequest,
} from "@/lib/payments/mercadopago/client";

/**
 * API de Assinaturas (preapproval).
 *
 * Uma assinatura combina um plano implícito (valor, frequência) com um cartão
 * tokenizado. O servidor nunca vê o número do cartão: recebe apenas
 * `card_token_id` gerado pelo MercadoPago.js no navegador.
 *
 * `status: "authorized"` na criação confirma a adesão imediatamente; sem
 * `repetitions` e sem `end_date`, a recorrência segue até ser cancelada.
 * Não há parcelamento: a cobrança recorrente é sempre à vista.
 */

export type PreapprovalSnapshot = {
  id: string;
  status: string;
  externalReference: string | null;
  amountCents: number | null;
  currencyId: string | null;
  nextPaymentDate: string | null;
  paymentMethodId: string | null;
};

export type AuthorizedPaymentSnapshot = {
  id: string;
  status: string;
  preapprovalId: string | null;
  paymentId: string | null;
  externalReference: string | null;
  amountCents: number | null;
  currencyId: string | null;
  debitDate: string | null;
  dateCreated: string | null;
};

type RawPreapproval = {
  id?: string;
  status?: string;
  external_reference?: string | null;
  next_payment_date?: string | null;
  payment_method_id?: string | null;
  auto_recurring?: {
    transaction_amount?: number | string;
    currency_id?: string;
  };
};

type RawAuthorizedPayment = {
  id?: string | number;
  status?: string;
  preapproval_id?: string | null;
  payment_id?: string | number | null;
  external_reference?: string | null;
  transaction_amount?: number | string;
  currency_id?: string | null;
  debit_date?: string | null;
  date_created?: string | null;
};

function normalizePreapproval(raw: RawPreapproval): PreapprovalSnapshot {
  return {
    id: raw.id ?? "",
    status: raw.status ?? "unknown",
    externalReference: raw.external_reference ?? null,
    amountCents: amountToCents(raw.auto_recurring?.transaction_amount),
    currencyId: raw.auto_recurring?.currency_id ?? null,
    nextPaymentDate: raw.next_payment_date ?? null,
    paymentMethodId: raw.payment_method_id ?? null,
  };
}

function normalizeAuthorizedPayment(raw: RawAuthorizedPayment): AuthorizedPaymentSnapshot {
  return {
    id: raw.id === undefined || raw.id === null ? "" : String(raw.id),
    status: raw.status ?? "unknown",
    preapprovalId: raw.preapproval_id ?? null,
    paymentId:
      raw.payment_id === undefined || raw.payment_id === null ? null : String(raw.payment_id),
    externalReference: raw.external_reference ?? null,
    amountCents: amountToCents(raw.transaction_amount),
    currencyId: raw.currency_id ?? null,
    debitDate: raw.debit_date ?? null,
    dateCreated: raw.date_created ?? null,
  };
}

export type CreatePreapprovalInput = {
  /** Identificador da empresa (vai em `external_reference`; nada de CPF/e-mail). */
  externalReference: string;
  payerEmail: string;
  /** Token de cartão gerado no navegador, com CVV, de uso único. */
  cardTokenId: string;
  amountCents: number;
  reason: string;
  backUrl: string;
  /** Primeira cobrança; quando omitido, o provedor agenda a partir de hoje. */
  startDate?: Date;
  /**
   * URL de notificação da assinatura.
   *
   * A referência do `POST /preapproval` não lista o campo, mas a documentação
   * de notificações afirma que Assinaturas não aceitam configuração pelo
   * painel. Por isso o campo é opcional e só vai quando quem chama decide —
   * nunca às cegas (campo desconhecido pode gerar 400).
   */
  notificationUrl?: string;
  /**
   * Chave estável para repetir a chamada sem criar duas assinaturas.
   * Padrão: `preapproval-<external_reference>`.
   */
  idempotencyKey?: string;
  /**
   * Identificadores de dispositivo coletados pelo security.js no navegador.
   * O provedor recomenda enviá-los nos headers `X-Meli-Session-Id` e
   * `X-Device-Session-Id` ao criar a assinatura. Opcionais: sem eles a chamada
   * continua válida, apenas com menos sinais antifraude.
   */
  deviceId?: string | null;
  deviceSessionId?: string | null;
};

export async function createPreapproval(
  input: CreatePreapprovalInput,
): Promise<PreapprovalSnapshot> {
  const body: Record<string, unknown> = {
    reason: input.reason.slice(0, 60),
    external_reference: input.externalReference.slice(0, 255),
    payer_email: input.payerEmail,
    card_token_id: input.cardTokenId,
    status: "authorized",
    back_url: input.backUrl,
    ...(input.notificationUrl ? { notification_url: input.notificationUrl } : {}),
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      // A referência da API declara `transaction_amount` como número; enviar
      // string funciona em alguns casos, mas não é o contrato documentado.
      transaction_amount: Number(centsToAmount(input.amountCents)),
      currency_id: "BRL",
      ...(input.startDate ? { start_date: input.startDate.toISOString() } : {}),
    },
  };

  // A referência do `POST /preapproval` não documenta `notification_url`, e a
  // documentação de notificações diz que Assinaturas precisam configurar o
  // aviso na criação. Em vez de escolher um dos lados, o campo é opt-in:
  // `MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL=true` envia a URL do webhook
  // desta integração. Sem a flag, nada de campo desconhecido no corpo.

  const request: MercadoPagoRequest = {
    method: "POST",
    path: "/preapproval",
    body,
    // Chave estável: repetir a chamada devolve a mesma assinatura em vez de
    // criar uma segunda cobrança recorrente para a empresa.
    idempotencyKey: input.idempotencyKey ?? `preapproval-${input.externalReference}`,
    ...(input.deviceId ? { deviceId: input.deviceId } : {}),
    ...(input.deviceSessionId ? { deviceSessionId: input.deviceSessionId } : {}),
  };

  const raw = await mercadopagoRequest<RawPreapproval>(request);
  return normalizePreapproval(raw);
}

export async function getPreapproval(preapprovalId: string): Promise<PreapprovalSnapshot> {
  const raw = await mercadopagoRequest<RawPreapproval>({
    method: "GET",
    path: `/preapproval/${encodeURIComponent(preapprovalId)}`,
  });
  return normalizePreapproval(raw);
}

type SearchPreapprovalResponse = { results?: RawPreapproval[] };

/**
 * Busca assinaturas pelo `external_reference` (a empresa).
 *
 * Serve para recuperar uma preapproval criada no provedor cuja resposta se
 * perdeu (timeout): sem isso, um novo cadastro criaria uma **segunda**
 * cobrança recorrente e o cliente pagaria duas mensalidades.
 */
export async function searchPreapprovals(input: {
  externalReference: string;
  limit?: number;
}): Promise<PreapprovalSnapshot[]> {
  const raw = await mercadopagoRequest<SearchPreapprovalResponse>({
    method: "GET",
    path: "/preapproval/search",
    query: {
      external_reference: input.externalReference,
      limit: Math.min(Math.max(input.limit ?? 20, 1), 100),
    },
  });
  const results = Array.isArray(raw.results) ? raw.results : [];
  return results.map(normalizePreapproval);
}

/** Pausa ou cancela. `cancelled` é irreversível no provedor. */
export async function updatePreapprovalStatus(
  preapprovalId: string,
  status: "paused" | "cancelled",
): Promise<PreapprovalSnapshot> {
  const raw = await mercadopagoRequest<RawPreapproval>({
    method: "PUT",
    path: `/preapproval/${encodeURIComponent(preapprovalId)}`,
    body: { status },
  });
  return normalizePreapproval(raw);
}

export async function getAuthorizedPayment(
  authorizedPaymentId: string,
): Promise<AuthorizedPaymentSnapshot> {
  const raw = await mercadopagoRequest<RawAuthorizedPayment>({
    method: "GET",
    path: `/authorized_payments/${encodeURIComponent(authorizedPaymentId)}`,
  });
  return normalizeAuthorizedPayment(raw);
}

type SearchResponse = { results?: RawAuthorizedPayment[] };

/**
 * Lista as cobranças de uma assinatura. Usado na conciliação diária para
 * recuperar webhook perdido.
 */
export async function searchAuthorizedPayments(
  preapprovalId: string,
  limit = 20,
): Promise<AuthorizedPaymentSnapshot[]> {
  const raw = await mercadopagoRequest<SearchResponse>({
    method: "GET",
    path: "/authorized_payments/search",
    query: { preapproval_id: preapprovalId, limit: Math.min(Math.max(limit, 1), 100) },
  });
  const results = Array.isArray(raw.results) ? raw.results : [];
  return results.map(normalizeAuthorizedPayment);
}
