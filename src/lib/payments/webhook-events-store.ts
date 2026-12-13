import "server-only";
import { db } from "@/lib/db";
import { WEBHOOK_PROVIDER, normalizeTopic } from "@/lib/payments/webhook-events";

/**
 * Registro e deduplicação de webhooks no banco.
 *
 * Fluxo previsto para o handler:
 * 1. validar `x-signature` (sem tocar no banco);
 * 2. `registerWebhookEvent` → "duplicate" encerra com 200, sem efeito;
 * 3. consultar o recurso no provedor e aplicar a transição idempotente;
 * 4. `markWebhookEventProcessed` (falha deixa `processedAt` nulo e permite retry).
 */

export type RegisterWebhookEventInput = {
  topic: string;
  dedupeKey: string;
  resourceId: string;
  eventId?: string | null;
  action?: string | null;
};

export type RegisterWebhookResult =
  | { status: "new"; id: string }
  | { status: "duplicate"; id: string }
  | { status: "retry"; id: string };

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

export async function registerWebhookEvent(
  input: RegisterWebhookEventInput,
): Promise<RegisterWebhookResult> {
  try {
    const created = await db.webhookEvent.create({
      data: {
        provider: WEBHOOK_PROVIDER,
        dedupeKey: input.dedupeKey,
        topic: normalizeTopic(input.topic),
        resourceId: input.resourceId,
        eventId: input.eventId ?? null,
        action: input.action ?? null,
      },
      select: { id: true },
    });
    return { status: "new", id: created.id };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;

    const existing = await db.webhookEvent.findUnique({
      where: { dedupeKey: input.dedupeKey },
      select: { id: true, processedAt: true },
    });
    if (!existing) {
      // Corrida entre create e findUnique: trata como retry; a idempotência
      // por cobrança impede período duplicado.
      return { status: "retry", id: "" };
    }
    return existing.processedAt
      ? { status: "duplicate", id: existing.id }
      : { status: "retry", id: existing.id };
  }
}

export async function markWebhookEventProcessed(
  id: string,
  result: string,
): Promise<void> {
  if (!id) return;
  await db.webhookEvent.update({
    where: { id },
    data: { processedAt: new Date(), result: result.slice(0, 200) },
  });
}
