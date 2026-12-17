import "server-only";
import {
  resolveAiRuntimeConfig,
  validateAiBaseUrl,
  type AiRuntimeConfig,
} from "@/lib/ai/core/config";
import type {
  AiCompletionParams,
  AiCompletionResult,
  AiProviderId,
} from "@/lib/ai/core/types";

export interface AiProviderAdapter {
  readonly id: AiProviderId;
  isConfigured(): boolean;
  complete(params: AiCompletionParams): Promise<AiCompletionResult>;
}

type FetchLike = typeof fetch;

type OpenAiCompatiblePayload = {
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(300, Math.ceil(seconds));
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000);
    if (diff > 0) return Math.min(300, diff);
  }
  return undefined;
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    /timeout|aborted/i.test(error.message)
  );
}

/**
 * Adaptador central para Groq (e endpoints compatíveis com OpenAI Chat Completions).
 *
 * Responsabilidades:
 * - Executar chamadas exclusivamente no backend.
 * - Aplicar timeout configurável.
 * - Tratar rate limit (429), indisponibilidade (5xx/rede) e erros do provedor.
 * - Nunca logar chave de API, headers de autorização ou conteúdo sensível.
 */
export class GroqProviderAdapter implements AiProviderAdapter {
  readonly id: AiProviderId;
  private readonly config: AiRuntimeConfig;
  private readonly fetchImpl: FetchLike;

  constructor(config?: AiRuntimeConfig, fetchImpl: FetchLike = fetch) {
    this.config = config ?? resolveAiRuntimeConfig();
    this.id = this.config.provider;
    this.fetchImpl = fetchImpl;
  }

  isConfigured(): boolean {
    return this.config.configured;
  }

  async complete(params: AiCompletionParams): Promise<AiCompletionResult> {
    const startedAt = Date.now();
    const model = params.model?.trim() || this.config.model;
    const temperature = params.temperature ?? this.config.temperature;
    const maxTokens = params.maxTokens ?? this.config.maxTokens;
    const timeoutMs = params.timeoutMs ?? this.config.timeoutMs;

    const validatedUrl = validateAiBaseUrl(this.config.baseUrl);
    if (!this.config.configured || !this.config.apiKey || !validatedUrl.ok || !model) {
      return {
        ok: false,
        provider: this.id,
        model: model || "unconfigured",
        durationMs: Date.now() - startedAt,
        code: "NOT_CONFIGURED",
        message: "A IA não está ativada neste ambiente. Configure a chave e o modelo do provedor no servidor.",
      };
    }

    const endpoint = `${validatedUrl.normalizedBaseUrl}/chat/completions`;

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: params.messages,
          temperature,
          max_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const durationMs = Date.now() - startedAt;

      if (response.status === 429) {
        const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
        return {
          ok: false,
          provider: this.id,
          model,
          durationMs,
          code: "PROVIDER_RATE_LIMITED",
          statusCode: 429,
          retryAfterSeconds,
          message: "O provedor de IA atingiu o limite temporário de requisições. Tente novamente em instantes.",
        };
      }

      if (response.status >= 500 || response.status === 408) {
        return {
          ok: false,
          provider: this.id,
          model,
          durationMs,
          code: "PROVIDER_UNAVAILABLE",
          statusCode: response.status,
          message: "O provedor de IA está temporariamente indisponível. Tente novamente em alguns instantes.",
        };
      }

      if (!response.ok) {
        // Log apenas status numérico e provider/model — nunca headers ou payload bruto.
        console.error("[intelligence:provider] erro HTTP do provedor", {
          provider: this.id,
          model,
          status: response.status,
          requestId: params.requestId,
        });
        return {
          ok: false,
          provider: this.id,
          model,
          durationMs,
          code: "PROVIDER_ERROR",
          statusCode: response.status,
          message: "O provedor de IA retornou um erro ao processar a solicitação. Tente novamente em instantes.",
        };
      }

      const payload = (await response.json()) as OpenAiCompatiblePayload;
      const content = payload.choices?.[0]?.message?.content?.trim();

      if (!content) {
        return {
          ok: false,
          provider: this.id,
          model,
          durationMs,
          code: "EMPTY_RESPONSE",
          message: "A IA não retornou uma resposta utilizável. Tente reformular a pergunta.",
        };
      }

      const inputTokens =
        typeof payload.usage?.prompt_tokens === "number" ? payload.usage.prompt_tokens : null;
      const outputTokens =
        typeof payload.usage?.completion_tokens === "number" ? payload.usage.completion_tokens : null;
      const totalTokens =
        typeof payload.usage?.total_tokens === "number"
          ? payload.usage.total_tokens
          : inputTokens !== null && outputTokens !== null
            ? inputTokens + outputTokens
            : null;

      return {
        ok: true,
        provider: this.id,
        model,
        content,
        durationMs,
        finishReason: payload.choices?.[0]?.finish_reason ?? null,
        usage: {
          inputTokens,
          outputTokens,
          totalTokens,
        },
      };
    } catch (error) {
      const durationMs = Date.now() - startedAt;

      if (isTimeoutError(error)) {
        return {
          ok: false,
          provider: this.id,
          model,
          durationMs,
          code: "PROVIDER_TIMEOUT",
          message: "A solicitação à IA demorou mais que o tempo limite configurado. Tente novamente.",
        };
      }

      console.error("[intelligence:provider] falha de comunicação", {
        provider: this.id,
        model,
        errorName: error instanceof Error ? error.name : "UnknownError",
        requestId: params.requestId,
      });

      return {
        ok: false,
        provider: this.id,
        model,
        durationMs,
        code: "PROVIDER_UNAVAILABLE",
        message: "Não foi possível conectar ao provedor de IA agora. Tente novamente em instantes.",
      };
    }
  }
}

/** Fábrica de provedores para permitir expansão futura (Groq, OpenAI, Gemini, etc.). */
const providerOverrides = new Map<AiProviderId, AiProviderAdapter>();

export function registerAiProvider(adapter: AiProviderAdapter): void {
  providerOverrides.set(adapter.id, adapter);
}

export function clearAiProviderOverrides(): void {
  providerOverrides.clear();
}

export function getAiProvider(config?: AiRuntimeConfig): AiProviderAdapter {
  const resolved = config ?? resolveAiRuntimeConfig();
  const override = providerOverrides.get(resolved.provider);
  if (override) return override;
  return new GroqProviderAdapter(resolved);
}
