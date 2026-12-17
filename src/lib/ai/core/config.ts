/**
 * Configuração central do Manage One Intelligence Core.
 *
 * Preserva 100% da configuração atual (`AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`,
 * `AI_TIMEOUT_MS`) e adiciona suporte compatível às variáveis `GROQ_*` e de
 * controle operacional (`AI_MAX_TOKENS`, `AI_TEMPERATURE`, `AI_RATE_LIMIT`,
 * `AI_CONTEXT_LIMIT`).
 *
 * Valida rigorosamente a URL do endpoint de IA (HTTPS obrigatório, sem
 * credenciais embutidas, bloqueio de localhost/IPs privados/metadata) para
 * evitar SSRF e compara o hostname exato para identificação do provedor Groq.
 *
 * Nunca loga nem retorna a chave de API em métodos públicos.
 */
import type { AiProviderId } from "@/lib/ai/core/types";

export const GROQ_ALLOWED_HOSTNAME = "api.groq.com";
export const GROQ_DEFAULT_BASE_URL = `https://${GROQ_ALLOWED_HOSTNAME}/openai/v1`;
export const GROQ_DEFAULT_MODEL = "llama-3.3-70b-versatile";

export type AiRuntimeConfig = {
  configured: boolean;
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
  contextLimit: number;
  contextMaxChars: number;
  rateLimitUserPerWindow: number;
  rateLimitCompanyPerWindow: number;
  rateLimitWindowSeconds: number;
  /** Resiliência do provedor (Etapa 4): retries limitados, backoff+jitter, circuit breaker e concorrência. */
  maxRetries: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  maxConcurrentRequests: number;
};

export type AiPublicConfig = Omit<AiRuntimeConfig, "apiKey">;

export type BaseUrlValidationResult =
  | { ok: true; url: URL; normalizedBaseUrl: string }
  | { ok: false; reason: string };

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "host.docker.internal",
  "0.0.0.0",
]);

function isPrivateOrReservedIpv4(hostname: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;

  const octets = match.slice(1).map(Number);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return true;

  const [a, b, c] = octets as [number, number, number, number];
  // 0.0.0.0/8 (this network), 10.0.0.0/8 (RFC1918), 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127) return true;
  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata IMDS)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments) & 192.168.0.0/16 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  if (a >= 224) return true;

  return false;
}

function isPrivateOrReservedIpv6(hostname: string): boolean {
  if (!hostname.includes(":")) return false;
  const normalized = hostname.toLowerCase();

  // Unspecified (::) ou loopback (::1)
  if (normalized === "::" || normalized === "::1") return true;
  if (/^(0{1,4}:){7}0{0,3}[01]$/.test(normalized)) return true;
  // IPv4-mapped IPv6 (ex.: ::ffff:127.0.0.1 / ::ffff:7f00:1)
  if (normalized.includes("ffff:")) return true;
  // Unique Local Addresses (fc00::/7)
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  // Link-Local (fe80::/10)
  if (/^fe[89ab]/.test(normalized)) return true;
  // Multicast (ff00::/8)
  if (normalized.startsWith("ff")) return true;

  return false;
}

function isBlockedHost(rawHostname: string): boolean {
  const hostname = rawHostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname.endsWith(".")) return true;
  if (BLOCKED_HOSTNAMES.has(hostname)) return true;
  if (
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return true;
  }
  if (isPrivateOrReservedIpv4(hostname)) return true;
  if (isPrivateOrReservedIpv6(hostname)) return true;
  return false;
}

/**
 * Valida a URL base do provedor de IA de forma estrita (anti-SSRF).
 *
 * Regras:
 * - URL válida via API `URL`.
 * - Protocolo obrigatoriamente `https:`.
 * - Proíbe credenciais embutidas (`user:pass@host`).
 * - Proíbe query string e hash fragment.
 * - Bloqueia localhost, IPs privados/loopback/link-local e endpoints de metadata.
 */
export function validateAiBaseUrl(rawUrl: string): BaseUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "empty" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "credentials_forbidden" };
  }

  if (parsed.search || parsed.hash) {
    return { ok: false, reason: "query_or_hash_forbidden" };
  }

  if (isBlockedHost(parsed.hostname)) {
    return { ok: false, reason: "blocked_host" };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return {
    ok: true,
    url: parsed,
    normalizedBaseUrl: `${parsed.origin}${normalizedPath}`,
  };
}

/** Verifica por igualdade exata de hostname se a URL pertence ao endpoint oficial do Groq. */
export function isOfficialGroqUrl(url: URL): boolean {
  return url.protocol === "https:" && url.hostname.toLowerCase() === GROQ_ALLOWED_HOSTNAME;
}

function parseClampedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function parseClampedFloat(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function inferProvider(parsedUrl: URL | null, env: NodeJS.ProcessEnv): AiProviderId {
  const explicit = env.AI_PROVIDER?.trim().toLowerCase();
  if (explicit === "groq") return "groq";
  if (explicit === "openai-compatible") return "openai-compatible";
  if (parsedUrl && isOfficialGroqUrl(parsedUrl)) return "groq";
  return "openai-compatible";
}

/**
 * Resolve a configuração efetiva a partir do objeto `env` fornecido.
 * Prioriza `AI_*` já existentes no Manage One para manter compatibilidade total,
 * e aceita `GROQ_*` como fallback/alias oficial.
 */
export function resolveAiRuntimeConfig(env: NodeJS.ProcessEnv = process.env): AiRuntimeConfig {
  const legacyKey = env.AI_API_KEY?.trim() || "";
  const groqKey = env.GROQ_API_KEY?.trim() || "";
  const apiKey = legacyKey || groqKey;
  const usingGroqKey = !legacyKey && Boolean(groqKey);

  const explicitBaseUrl = env.AI_BASE_URL?.trim() || env.GROQ_BASE_URL?.trim() || "";
  const candidateBaseUrl = explicitBaseUrl || (usingGroqKey ? GROQ_DEFAULT_BASE_URL : "");
  const validatedUrl = candidateBaseUrl ? validateAiBaseUrl(candidateBaseUrl) : null;

  const baseUrl = validatedUrl?.ok ? validatedUrl.normalizedBaseUrl : "";
  const parsedUrl = validatedUrl?.ok ? validatedUrl.url : null;

  const explicitModel = env.AI_MODEL?.trim() || env.GROQ_MODEL?.trim() || "";
  const model = explicitModel || (usingGroqKey ? GROQ_DEFAULT_MODEL : "");

  const provider = inferProvider(parsedUrl, env);
  const configured = Boolean(apiKey && baseUrl && model);

  const timeoutRaw = env.AI_TIMEOUT_MS?.trim() || env.GROQ_TIMEOUT_MS?.trim();
  const timeoutMs = parseClampedInt(timeoutRaw, 45_000, 5_000, 120_000);
  const maxTokens = parseClampedInt(env.AI_MAX_TOKENS, 700, 64, 4096);
  const temperature = parseClampedFloat(env.AI_TEMPERATURE, 0.2, 0, 1.5);
  const contextLimit = parseClampedInt(env.AI_CONTEXT_LIMIT, 8, 1, 30);
  const contextMaxChars = parseClampedInt(env.AI_CONTEXT_MAX_CHARS, 12_000, 1_000, 48_000);

  const baseRateLimit = parseClampedInt(env.AI_RATE_LIMIT, 20, 1, 600);
  const rateLimitUserPerWindow = parseClampedInt(env.AI_RATE_LIMIT_USER, baseRateLimit, 1, 600);
  const rateLimitCompanyPerWindow = parseClampedInt(
    env.AI_RATE_LIMIT_COMPANY,
    Math.max(baseRateLimit * 3, 60),
    1,
    3000,
  );
  const rateLimitWindowSeconds = parseClampedInt(env.AI_RATE_LIMIT_WINDOW_SECONDS, 60, 10, 3600);

  const maxRetries = parseClampedInt(env.AI_MAX_RETRIES, 2, 0, 5);
  const retryBaseDelayMs = parseClampedInt(env.AI_RETRY_BASE_DELAY_MS, 150, 10, 5_000);
  const retryMaxDelayMs = parseClampedInt(
    env.AI_RETRY_MAX_DELAY_MS,
    Math.max(1_000, retryBaseDelayMs),
    retryBaseDelayMs,
    30_000,
  );
  const circuitFailureThreshold = parseClampedInt(env.AI_CIRCUIT_FAILURE_THRESHOLD, 5, 1, 20);
  const circuitCooldownMs = parseClampedInt(env.AI_CIRCUIT_COOLDOWN_MS, 30_000, 1_000, 300_000);
  const maxConcurrentRequests = parseClampedInt(env.AI_MAX_CONCURRENT, 4, 1, 20);

  return {
    configured,
    provider,
    baseUrl,
    apiKey,
    model,
    timeoutMs,
    maxTokens,
    temperature,
    contextLimit,
    contextMaxChars,
    rateLimitUserPerWindow,
    rateLimitCompanyPerWindow,
    rateLimitWindowSeconds,
    maxRetries,
    retryBaseDelayMs,
    retryMaxDelayMs,
    circuitFailureThreshold,
    circuitCooldownMs,
    maxConcurrentRequests,
  };
}

/** Versão segura para diagnósticos internos ou respostas autenticadas (sem apiKey). */
export function getAiPublicConfig(env: NodeJS.ProcessEnv = process.env): AiPublicConfig {
  const { apiKey: _redacted, ...pub } = resolveAiRuntimeConfig(env);
  void _redacted;
  return pub;
}
