import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * Assinatura do webhook da Meta (`x-hub-signature-256`): HMAC-SHA256 do corpo
 * bruto com o App Secret. Sem assinatura válida nada é processado.
 */
export function verifyWhatsAppSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!rawBody || !signatureHeader || !appSecret) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
  const left = Buffer.from(signatureHeader.trim().toLowerCase(), "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function normalizeWhatsAppPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 20) return null;
  return digits;
}

export function truncatePreview(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const MAX_BODY_LENGTH = 4096;

export type WhatsAppInboundMessage = {
  waMessageId: string;
  from: string;
  profileName: string | null;
  type: string;
  body: string;
  timestamp: Date | null;
};

export type WhatsAppStatusUpdate = {
  waMessageId: string;
  status: "ENTREGUE" | "LIDA" | "FALHA";
  errorCode: string | null;
};

export type ParsedWhatsAppWebhook = {
  phoneNumberId: string;
  messages: WhatsAppInboundMessage[];
  statuses: WhatsAppStatusUpdate[];
};

const webhookSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string().optional(),
              value: z
                .object({
                  metadata: z
                    .object({
                      phone_number_id: z.union([z.string(), z.number()]).optional(),
                    })
                    .passthrough()
                    .optional(),
                  contacts: z
                    .array(
                      z
                        .object({
                          wa_id: z.union([z.string(), z.number()]).optional(),
                          profile: z.object({ name: z.string().optional() }).passthrough().optional(),
                        })
                        .passthrough(),
                    )
                    .optional(),
                  messages: z.array(z.record(z.string(), z.unknown())).optional(),
                  statuses: z.array(z.record(z.string(), z.unknown())).optional(),
                })
                .passthrough()
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function extractMessageBody(message: Record<string, unknown>, type: string): string {
  const text = asRecord(message.text);
  const textBody = text ? asString(text.body) : null;
  if (type === "text" || (!type && textBody)) return (textBody ?? "").slice(0, MAX_BODY_LENGTH);

  const button = asRecord(message.button);
  const buttonText = button ? asString(button.text) : null;
  if (buttonText) return buttonText.slice(0, MAX_BODY_LENGTH);

  const interactive = asRecord(message.interactive);
  if (interactive) {
    const buttonReply = asRecord(interactive.button_reply);
    const listReply = asRecord(interactive.list_reply);
    const title = asString(buttonReply?.title) ?? asString(listReply?.title);
    if (title) return title.slice(0, MAX_BODY_LENGTH);
  }

  const media = asRecord(message[type]);
  const caption = media ? asString(media.caption) : null;
  if (caption) return caption.slice(0, MAX_BODY_LENGTH);

  const labels: Record<string, string> = {
    image: "[imagem recebida]",
    audio: "[áudio recebido]",
    video: "[vídeo recebido]",
    document: "[documento recebido]",
    sticker: "[figurinha recebida]",
    location: "[localização recebida]",
    contacts: "[contato recebido]",
  };
  return labels[type] ?? `[mensagem do tipo ${type.slice(0, 24) || "desconhecido"}]`;
}

const STATUS_MAP: Record<string, WhatsAppStatusUpdate["status"]> = {
  delivered: "ENTREGUE",
  read: "LIDA",
  failed: "FALHA",
};

/**
 * Extrai apenas o necessário do payload da Meta. Estruturas desconhecidas são
 * ignoradas (webhooks da Meta incluem eventos que não tratamos); nunca lança
 * exceção por conteúdo malformado.
 */
export function parseWhatsAppWebhook(payload: unknown): ParsedWhatsAppWebhook[] {
  const parsed = webhookSchema.safeParse(payload);
  if (!parsed.success || !parsed.data.entry) return [];

  const events: ParsedWhatsAppWebhook[] = [];

  for (const entry of parsed.data.entry) {
    for (const change of entry.changes ?? []) {
      if (change.field && change.field !== "messages") continue;
      const value = change.value;
      const rawPhoneId = value?.metadata?.phone_number_id;
      const phoneNumberId = typeof rawPhoneId === "number" ? String(rawPhoneId) : asString(rawPhoneId);
      if (!phoneNumberId) continue;

      const names = new Map<string, string>();
      for (const contact of value?.contacts ?? []) {
        const waId = normalizeWhatsAppPhone(String(contact.wa_id ?? ""));
        const name = contact.profile?.name?.trim();
        if (waId && name) names.set(waId, name.slice(0, 120));
      }

      const messages: WhatsAppInboundMessage[] = [];
      for (const raw of value?.messages ?? []) {
        const waMessageId = asString(raw.id);
        const from = normalizeWhatsAppPhone(String(raw.from ?? ""));
        if (!waMessageId || !from || waMessageId.length > 200) continue;
        const type = (asString(raw.type) ?? "text").slice(0, 40);
        const timestampRaw = raw.timestamp;
        const timestampSeconds =
          typeof timestampRaw === "number"
            ? timestampRaw
            : typeof timestampRaw === "string" && /^\d{9,12}$/.test(timestampRaw)
              ? Number(timestampRaw)
              : null;
        const timestamp =
          timestampSeconds && Number.isFinite(timestampSeconds) ? new Date(timestampSeconds * 1000) : null;
        const body = extractMessageBody(raw, type) || "[mensagem sem texto]";
        messages.push({
          waMessageId,
          from,
          profileName: names.get(from) ?? null,
          type,
          body,
          timestamp: timestamp && !Number.isNaN(timestamp.getTime()) ? timestamp : null,
        });
      }

      const statuses: WhatsAppStatusUpdate[] = [];
      for (const raw of value?.statuses ?? []) {
        const waMessageId = asString(raw.id);
        const mapped = STATUS_MAP[asString(raw.status) ?? ""];
        if (!waMessageId || !mapped) continue;
        const errors = Array.isArray(raw.errors) ? raw.errors : [];
        const firstError = asRecord(errors[0]);
        const errorCodeRaw = firstError ? firstError.code : null;
        const errorCode =
          typeof errorCodeRaw === "number" || typeof errorCodeRaw === "string"
            ? String(errorCodeRaw).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40) || null
            : null;
        statuses.push({ waMessageId, status: mapped, errorCode });
      }

      if (messages.length > 0 || statuses.length > 0) {
        events.push({ phoneNumberId, messages, statuses });
      }
    }
  }

  return events;
}

export type AutomationCandidate = {
  id: string;
  trigger: "PRIMEIRA_MENSAGEM" | "PALAVRA_CHAVE";
  keywords: string[];
  replyText: string;
  active: boolean;
};

function normalizeForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Escolhe a automação comercial aplicável: palavra-chave tem prioridade sobre
 * a resposta de primeira mensagem. Empate de palavra-chave fica com a mais
 * antiga (a ordem recebida do banco).
 */
export function matchWhatsAppAutomation<T extends AutomationCandidate>(
  automations: readonly T[],
  messageText: string,
  isFirstMessage: boolean,
): T | null {
  const active = automations.filter((automation) => automation.active);
  const text = normalizeForMatch(messageText);

  for (const automation of active) {
    if (automation.trigger !== "PALAVRA_CHAVE") continue;
    const matched = automation.keywords.some((keyword) => {
      const normalized = normalizeForMatch(keyword);
      return normalized.length > 0 && text.includes(normalized);
    });
    if (matched) return automation;
  }

  if (isFirstMessage) {
    return active.find((automation) => automation.trigger === "PRIMEIRA_MENSAGEM") ?? null;
  }

  return null;
}
