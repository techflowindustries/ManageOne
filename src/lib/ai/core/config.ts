/**
 * Configuração central do Manage One Intelligence Core.
 *
 * Preserva 100% da configuração atual (`AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`,
 * `AI_TIMEOUT_MS`) e adiciona suporte compatível às variáveis `GROQ_*` e de
 * controle operacional (`AI_MAX_TOKENS`, `AI_TEMPERATURE`, `AI_RATE_LIMIT`,
 * `AI_CONTEXT_LIMIT`).
 *
 * Nunca loga nem retorna a chave de API em métodos públicos.
 */
import type { AiProviderId } from "@/lib/ai/core/types";

export const GROQ_DEFAULT_BASE_URL = "https://api.groq.com/openai/v1";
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
};

export type AiPublicConfig = Omit<AiRuntimeConfig, "apiKey">;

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

function inferProvider(baseUrl: string, usingGroqKey: boolean): AiProviderId {
  const explicit = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (explicit === "groq") return "groq";
  if (explicit === "openai-compatible") return "openai-compatible";
  if (usingGroqKey || baseUrl.toLowerCase().includes("groq.com")) return "groq";
  return "openai-compatible";
}

/**
 * Resolve a configuração efetiva a partir das variáveis de ambiente.
 * Prioriza `AI_*` já existentes no Manage One para manter compatibilidade total,
 * e aceita `GROQ_*` como fallback/alias oficial.
 */
export function resolveAiRuntimeConfig(env: NodeJS.ProcessEnv = process.env): AiRuntimeConfig {
  const legacyKey = env.AI_API_KEY?.trim() || "";
  const groqKey = env.GROQ_API_KEY?.trim() || "";
  const apiKey = legacyKey || groqKey;
  const usingGroqKey = !legacyKey && Boolean(groqKey);

  const explicitBaseUrl = env.AI_BASE_URL?.trim() || env.GROQ_BASE_URL?.trim() || "";
  const baseUrl = (explicitBaseUrl || (usingGroqKey ? GROQ_DEFAULT_BASE_URL : "")).replace(/\/$/, "");

  const explicitModel = env.AI_MODEL?.trim() || env.GROQ_MODEL?.trim() || "";
  const model = explicitModel || (usingGroqKey ? GROQ_DEFAULT_MODEL : "");

  const provider = inferProvider(baseUrl, usingGroqKey);
  const configured = Boolean(apiKey && baseUrl && model);

  const timeoutRaw = env.GROQ_TIMEOUT_MS?.trim() || env.AI_TIMEOUT_MS?.trim();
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
  };
}

/** Versão segura para diagnósticos internos ou respostas autenticadas (sem apiKey). */
export function getAiPublicConfig(env: NodeJS.ProcessEnv = process.env): AiPublicConfig {
  const { apiKey: _redacted, ...pub } = resolveAiRuntimeConfig(env);
  void _redacted;
  return pub;
}
