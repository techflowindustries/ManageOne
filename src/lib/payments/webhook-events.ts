/**
 * Deduplicação de webhooks — parte pura.
 *
 * O Mercado Pago reenvia a mesma notificação por muito tempo. Antes de
 * qualquer escrita, o webhook precisa saber se aquele aviso já foi processado.
 * A chave é derivada do identificador da notificação (estável entre
 * retentativas), nunca do relógio.
 *
 * A chave não contém dados pessoais: apenas tópico normalizado, id do recurso
 * e, quando existe, o id do evento.
 */

export const WEBHOOK_PROVIDER = "mercadopago";

export type WebhookTopic =
  | "order"
  | "payment"
  | "subscription_preapproval"
  | "subscription_authorized_payment"
  | "unknown";

/**
 * Normaliza o tópico recebido.
 *
 * A Orders API usa `order` no corpo e `orders` na tabela de tópicos; os dois
 * precisam cair no mesmo handler.
 */
export function normalizeTopic(raw: string | null | undefined): WebhookTopic {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "order":
    case "orders":
      return "order";
    case "payment":
    case "payments":
      return "payment";
    case "subscription_preapproval":
      return "subscription_preapproval";
    case "subscription_authorized_payment":
      return "subscription_authorized_payment";
    default:
      return "unknown";
  }
}

export function isSupportedTopic(raw: string | null | undefined): boolean {
  return normalizeTopic(raw) !== "unknown";
}

/**
 * Chave única do evento.
 *
 * Preferência absoluta para `eventId` (id da notificação): retentativas do
 * mesmo aviso colidem e são descartadas. Sem ele, cai para
 * `tópico:recurso:ação:ts` — menos preciso, mas a idempotência por cobrança
 * (`Payment`) continua impedindo período duplicado.
 */
export function buildWebhookDedupeKey(input: {
  topic: string | null | undefined;
  resourceId: string;
  eventId?: string | null;
  action?: string | null;
  ts?: string | null;
}): string {
  const topic = normalizeTopic(input.topic);
  const eventId = input.eventId?.trim();
  if (eventId) {
    return `${WEBHOOK_PROVIDER}:${topic}:event:${eventId}`;
  }
  const action = (input.action ?? "").trim().toLowerCase();
  const ts = (input.ts ?? "").trim();
  return `${WEBHOOK_PROVIDER}:${topic}:resource:${input.resourceId}:${action}:${ts}`;
}
