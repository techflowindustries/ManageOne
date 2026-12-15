/**
 * Deduplicação de webhooks — parte pura.
 *
 * Prioriza o ID da notificação. Quando ele não existe, usa a data de criação
 * enviada no payload (estável entre reenvios), nunca o timestamp de assinatura
 * do header, que muda a cada tentativa.
 *
 * Sem ID/data do evento, usa tópico + recurso + ação como fallback.
 */

export const WEBHOOK_PROVIDER = "mercadopago";

export type WebhookTopic =
  | "order"
  | "payment"
  | "subscription_preapproval"
  | "subscription_authorized_payment"
  | "unknown";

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
 * A assinatura HMAC autentica a entrega, mas seu ts é horário da tentativa,
 * não identidade do evento. Não deve participar da chave de deduplicação.
 */
export function buildWebhookDedupeKey(input: {
  topic: string | null | undefined;
  resourceId: string;
  eventId?: string | null;
  action?: string | null;
  eventCreatedAt?: string | null;
}): string {
  const topic = normalizeTopic(input.topic);
  const eventId = input.eventId?.trim();
  if (eventId) {
    return `${WEBHOOK_PROVIDER}:${topic}:event:${eventId}`;
  }

  const action = (input.action ?? "").trim().toLowerCase();
  const createdAt = (input.eventCreatedAt ?? "").trim();
  if (createdAt) {
    return `${WEBHOOK_PROVIDER}:${topic}:resource:${input.resourceId}:${action}:created:${createdAt}`;
  }

  return `${WEBHOOK_PROVIDER}:${topic}:resource:${input.resourceId}:${action}`;
}
