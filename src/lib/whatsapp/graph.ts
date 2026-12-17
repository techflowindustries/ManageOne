import "server-only";
import { WHATSAPP_GRAPH_DEFAULT_VERSION } from "./config";

export type WhatsAppSendResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type WhatsAppFetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<WhatsAppSendResponse>;

export type SendWhatsAppResult =
  | { ok: true; waMessageId: string | null }
  | { ok: false; errorCode: string };

function safeCode(value: unknown): string | null {
  const raw = typeof value === "number" || typeof value === "string" ? String(value) : "";
  const cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40);
  return cleaned || null;
}

function extractErrorCode(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const error = (payload as { error?: unknown }).error;
  if (!error || typeof error !== "object") return null;
  return safeCode((error as { code?: unknown }).code);
}

function extractMessageId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const messages = (payload as { messages?: unknown }).messages;
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const id = (messages[0] as { id?: unknown }).id;
  return typeof id === "string" && id.trim() ? id.trim().slice(0, 200) : null;
}

/**
 * Envio de texto pela Graph API da Meta. O access token só aparece no header
 * Authorization e nunca é incluído em erros ou logs. Sem credenciais ou com
 * resposta inválida o envio falha explicitamente (nada é simulado).
 */
export async function sendWhatsAppTextMessage(params: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  text: string;
  graphVersion?: string;
  fetchImpl?: WhatsAppFetchLike;
  timeoutMs?: number;
}): Promise<SendWhatsAppResult> {
  const { phoneNumberId, accessToken, to, text } = params;
  if (!phoneNumberId || !accessToken || !to || !text.trim()) {
    return { ok: false, errorCode: "invalid_request" };
  }

  const version =
    params.graphVersion && /^v\d+\.\d{1,2}$/.test(params.graphVersion)
      ? params.graphVersion
      : WHATSAPP_GRAPH_DEFAULT_VERSION;
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 10_000);

  try {
    const fetchImpl: WhatsAppFetchLike =
      params.fetchImpl ?? (globalThis.fetch as unknown as WhatsAppFetchLike);
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body: text },
      }),
      signal: controller.signal,
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const code = extractErrorCode(payload) ?? `http_${safeCode(response.status) ?? "error"}`;
      return { ok: false, errorCode: code };
    }

    return { ok: true, waMessageId: extractMessageId(payload) };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return { ok: false, errorCode: aborted ? "timeout" : "network_error" };
  } finally {
    clearTimeout(timeout);
  }
}
