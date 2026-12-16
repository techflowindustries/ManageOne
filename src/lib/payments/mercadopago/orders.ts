import "server-only";
import { IS_PREVIEW_DEPLOYMENT, MERCADOPAGO_ENV } from "@/lib/config";
import {
  amountToCents,
  centsToAmount,
  mercadopagoRequest,
  type MercadoPagoRequest,
} from "@/lib/payments/mercadopago/client";

/**
 * Orders API (Checkout Transparente).
 *
 * Um pedido agrupa uma ou mais transações; o status consolidado fica em
 * `status` e o status de cada tentativa em `transactions.payments[]`. Quem
 * decide liberar acesso é `status.ts`, nunca este arquivo.
 *
 * Observação importante: a Orders API **não aceita `notification_url` no
 * corpo**. As notificações são configuradas no painel da aplicação (tópico
 * `order`/`orders`) e apontam para o webhook desta integração.
 */

export type OrderPaymentInfo = {
  id: string;
  status: string;
  statusDetail: string | null;
  amountCents: number | null;
  paymentMethodId: string | null;
  installments: number | null;
  qrCode: string | null;
  qrCodeBase64: string | null;
  ticketUrl: string | null;
  /** Expiração real informada pelo provedor (ISO 8601), quando presente. */
  expiresAt: string | null;
};

/**
 * Validade da order Pix criada por esta integração (o provedor aceita ISO 8601).
 *
 * O Mercado Pago exige no mínimo 30 minutos a partir da criação. Usar 60 min
 * evita que a order nasça no limite mínimo (uma pequena diferença de relógio
 * ou latência a deixaria inválida no instante da criação).
 */
export const PIX_ORDER_EXPIRY_MINUTES = 60;
/** Valor fixo exigido pelo cenário oficial de teste Pix da Orders API. */
export const PIX_TEST_ORDER_AMOUNT_CENTS = 5000;

export type OrderSnapshot = {
  id: string;
  status: string;
  statusDetail: string | null;
  externalReference: string | null;
  totalAmountCents: number | null;
  currencyId: string | null;
  payments: OrderPaymentInfo[];
};

type RawOrderPayment = {
  id?: string | number;
  status?: string;
  status_detail?: string;
  amount?: string | number;
  payment_method?: {
    id?: string;
    type?: string;
    installments?: number;
    qr_code?: string;
    qr_code_base64?: string;
    ticket_url?: string;
  };
  /** Devolvido pelo provedor para Pix (data/hora exata de expiração). */
  date_of_expiration?: string | null;
};

type RawOrder = {
  id?: string | number;
  status?: string;
  status_detail?: string;
  external_reference?: string | null;
  total_amount?: string | number;
  currency_id?: string | null;
  transactions?: { payments?: RawOrderPayment[] };
};

function normalizeOrder(raw: RawOrder): OrderSnapshot {
  const payments = Array.isArray(raw.transactions?.payments) ? raw.transactions.payments : [];

  return {
    id: raw.id === undefined || raw.id === null ? "" : String(raw.id),
    status: raw.status ?? "unknown",
    statusDetail: raw.status_detail ?? null,
    externalReference: raw.external_reference ?? null,
    totalAmountCents: amountToCents(raw.total_amount),
    currencyId: raw.currency_id ?? null,
    payments: payments.map((payment) => ({
      id: payment.id === undefined || payment.id === null ? "" : String(payment.id),
      status: payment.status ?? "unknown",
      statusDetail: payment.status_detail ?? null,
      amountCents: amountToCents(payment.amount),
      paymentMethodId: payment.payment_method?.id ?? null,
      installments:
        typeof payment.payment_method?.installments === "number"
          ? payment.payment_method.installments
          : null,
      qrCode: payment.payment_method?.qr_code ?? null,
      qrCodeBase64: payment.payment_method?.qr_code_base64 ?? null,
      ticketUrl: payment.payment_method?.ticket_url ?? null,
      expiresAt: payment.date_of_expiration ?? null,
    })),
  };
}

/** Chave de idempotência: o id do `Payment` local. Curta, única e sem PII. */
function orderRequest(
  idempotencyKey: string,
  body: unknown,
  deviceId?: string,
): MercadoPagoRequest {
  return {
    method: "POST",
    path: "/v1/orders",
    body,
    idempotencyKey,
    ...(deviceId ? { deviceId } : {}),
  };
}

export type CreatePixOrderInput = {
  /** Id do `Payment` local; vira `external_reference` e chave de idempotência. */
  paymentId: string;
  amountCents: number;
  payerEmail: string;
  description?: string;
  /** Device ID do navegador (`X-Meli-Session-Id`), opcional. */
  deviceId?: string;
};

/** Cria uma order Pix. O QR só aparece depois que o provedor responde. */
export async function createPixOrder(input: CreatePixOrderInput): Promise<OrderSnapshot> {
  const isPixTestScenario = IS_PREVIEW_DEPLOYMENT && MERCADOPAGO_ENV === "test";
  const amountCents = isPixTestScenario ? PIX_TEST_ORDER_AMOUNT_CENTS : input.amountCents;
  const amount = centsToAmount(amountCents);
  const raw = await mercadopagoRequest<RawOrder>(
    orderRequest(input.paymentId, {
      type: "online",
      processing_mode: "automatic",
      external_reference: input.paymentId,
      total_amount: amount,
      ...(input.description ? { description: input.description.slice(0, 250) } : {}),
      payer: {
        email: input.payerEmail,
        ...(isPixTestScenario ? { first_name: "APRO" } : {}),
      },
      transactions: {
        payments: [
          {
            amount,
            // A Orders API aceita `expiration_time` em ISO 8601 no nível da
            // transação Pix (mínimo 30 min, máximo 30 dias). Enviamos 60 min
            // para não ficar no limite mínimo e mantemos a mesma validade que
            // o banco mostra enquanto o provedor não devolve a data real.
            expiration_time: `PT${PIX_ORDER_EXPIRY_MINUTES}M`,
            payment_method: { id: "pix", type: "bank_transfer" },
          },
        ],
      },
    }, input.deviceId),
  );
  return normalizeOrder(raw);
}

export type CreateCardOrderInput = {
  paymentId: string;
  amountCents: number;
  payerEmail: string;
  /** Token de uso único gerado pelo MercadoPago.js/Brick no navegador. */
  cardToken: string;
  /** Bandeira/método devolvido pelo Brick (ex.: "visa", "master"). */
  paymentMethodId: string;
  description?: string;
};

/**
 * Cria uma order de cartão de crédito **à vista**.
 *
 * `installments` é fixado em 1 no servidor: o produto não vende parcelado e o
 * cliente não pode alterar isso pelo navegador.
 */
export async function createCardOrder(input: CreateCardOrderInput): Promise<OrderSnapshot> {
  const amount = centsToAmount(input.amountCents);
  const raw = await mercadopagoRequest<RawOrder>(
    orderRequest(input.paymentId, {
      type: "online",
      processing_mode: "automatic",
      external_reference: input.paymentId,
      total_amount: amount,
      ...(input.description ? { description: input.description.slice(0, 250) } : {}),
      payer: { email: input.payerEmail },
      transactions: {
        payments: [
          {
            amount,
            payment_method: {
              id: input.paymentMethodId,
              type: "credit_card",
              token: input.cardToken,
              installments: 1,
            },
          },
        ],
      },
    }),
  );
  return normalizeOrder(raw);
}

/** Consulta a order autenticada — sempre a fonte de verdade do webhook. */
export async function getOrder(orderId: string): Promise<OrderSnapshot> {
  const raw = await mercadopagoRequest<RawOrder>({
    method: "GET",
    path: `/v1/orders/${encodeURIComponent(orderId)}`,
  });
  return normalizeOrder(raw);
}
