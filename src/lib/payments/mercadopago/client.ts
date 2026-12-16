import "server-only";
import {
  MERCADOPAGO_ACCESS_TOKEN,
  MERCADOPAGO_API_BASE,
  MERCADOPAGO_TIMEOUT_MS,
} from "@/lib/config";

/**
 * Cliente HTTP único do Mercado Pago (Orders API + Assinaturas).
 *
 * Regras de segurança:
 * - o Access Token só existe aqui, no servidor, e nunca é incluído em mensagem
 *   de erro, log ou resposta;
 * - toda chamada tem timeout curto (o webhook precisa responder em 22s);
 * - erros do provedor são normalizados em `MercadoPagoError`, com status e
 *   código, para que o chamador decida sem depender do formato cru.
 */

export type MercadoPagoMethod = "GET" | "POST" | "PUT";

export type MercadoPagoRequest = {
  method?: MercadoPagoMethod;
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** Obrigatório na criação de order; reutilizar a mesma chave evita duplicidade. */
  idempotencyKey?: string;
  timeoutMs?: number;
  /** Device ID do security.js (vai como `X-Meli-Session-Id`). Nunca logar. */
  deviceId?: string;
  /** Session ID do security.js (vai como `X-Device-Session-Id`). Nunca logar. */
  deviceSessionId?: string;
};

export class MercadoPagoError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null = null,
    readonly requestId: string | null = null,
    readonly responseBody: unknown = null,
  ) {
    super(message);
    this.name = "MercadoPagoError";
  }
}

/** true quando existe Access Token; sem ele nenhuma chamada é tentada. */
export function isMercadoPagoConfigured(): boolean {
  return Boolean(MERCADOPAGO_ACCESS_TOKEN);
}

function buildUrl(path: string, query?: MercadoPagoRequest["query"]): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${MERCADOPAGO_API_BASE}${normalized}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** Aceita apenas identificadores simples (letras, números, `.`, `_`, `:`, `-`). */
function safeHeaderIdentifier(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(trimmed)) return null;
  return trimmed;
}

/** Mensagem curta e sem credenciais, a partir do corpo de erro do provedor. */
function describeErrorBody(raw: string): string {
  const text = raw.trim();
  if (!text) return "O provedor recusou a solicitação.";
  try {
    const parsed = JSON.parse(text) as { message?: unknown; error?: unknown };
    const message = typeof parsed.message === "string" ? parsed.message : null;
    const code = typeof parsed.error === "string" ? parsed.error : null;
    const summary = [code, message].filter(Boolean).join(": ");
    if (summary) return summary.slice(0, 300);
  } catch {
    // Corpo não-JSON: usa o texto cru truncado.
  }
  return text.slice(0, 300);
}

export async function mercadopagoRequest<T = unknown>(request: MercadoPagoRequest): Promise<T> {
  if (!MERCADOPAGO_ACCESS_TOKEN) {
    throw new MercadoPagoError(
      "Mercado Pago não configurado neste ambiente.",
      null,
      "not_configured",
    );
  }

  const method = request.method ?? "GET";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${MERCADOPAGO_ACCESS_TOKEN}`,
    Accept: "application/json",
  };
  if (request.body !== undefined) headers["Content-Type"] = "application/json";
  if (request.idempotencyKey) headers["X-Idempotency-Key"] = request.idempotencyKey.slice(0, 128);
  // Identificadores de dispositivo (telemetria antifraude do provedor).
  // Só entram valores em formato seguro, para nunca injetar cabeçalho.
  const deviceId = safeHeaderIdentifier(request.deviceId);
  const deviceSessionId = safeHeaderIdentifier(request.deviceSessionId);
  if (deviceId) headers["X-Meli-Session-Id"] = deviceId;
  if (deviceSessionId) headers["X-Device-Session-Id"] = deviceSessionId;

  let response: Response;
  try {
    response = await fetch(buildUrl(request.path, request.query), {
      method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      cache: "no-store",
      signal: AbortSignal.timeout(request.timeoutMs ?? MERCADOPAGO_TIMEOUT_MS),
    });
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    // `AbortSignal.timeout` também pode lançar TimeoutError.
    const timedOut = aborted || (error instanceof Error && error.name === "TimeoutError");
    throw new MercadoPagoError(
      timedOut
        ? "O Mercado Pago não respondeu a tempo."
        : "Não foi possível falar com o Mercado Pago.",
      null,
      timedOut ? "timeout" : "network_error",
    );
  }

  const rawBody = await response.text().catch(() => "");

  if (!response.ok) {
    let responseBody: unknown = null;
    try {
      responseBody = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      responseBody = null;
    }
    throw new MercadoPagoError(
      describeErrorBody(rawBody),
      response.status,
      response.status === 401 || response.status === 403 ? "unauthorized" : "provider_error",
      response.headers.get("x-request-id"),
      responseBody,
    );
  }

  if (!rawBody) {
    throw new MercadoPagoError("Resposta vazia do Mercado Pago.", response.status, "empty_response");
  }

  try {
    return JSON.parse(rawBody) as T;
  } catch {
    throw new MercadoPagoError("Resposta inválida do Mercado Pago.", response.status, "invalid_json");
  }
}

/** Converte centavos no formato decimal que a API espera ("49.90"). */
export function centsToAmount(cents: number): string {
  if (!Number.isFinite(cents) || cents < 0) {
    throw new RangeError("Valor inválido para cobrança.");
  }
  return (Math.round(cents) / 100).toFixed(2);
}

/** Converte um valor devolvido pelo provedor em centavos; null quando inválido. */
export function amountToCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}
