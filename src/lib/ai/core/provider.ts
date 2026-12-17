import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import {
  resolveAiRuntimeConfig,
  validateAiBaseUrl,
  type AiRuntimeConfig,
} from "@/lib/ai/core/config";
import type {
  AiCompletionFailure,
  AiCompletionParams,
  AiCompletionResult,
  AiCompletionSuccess,
  AiProviderCircuitSnapshot,
  AiProviderCircuitState,
  AiProviderId,
  AiProviderResilienceSnapshot,
} from "@/lib/ai/core/types";

export interface AiProviderAdapter {
  readonly id: AiProviderId;
  isConfigured(): boolean;
  complete(params: AiCompletionParams): Promise<AiCompletionResult>;
  /** Snapshot operacional sem segredos (opcional para adaptadores de teste). */
  getResilienceSnapshot?(): AiProviderResilienceSnapshot;
}

type FetchLike = typeof fetch;

export type GroqProviderAdapterOptions = {
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
};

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

type CircuitEntry = {
  model: string;
  state: AiProviderCircuitState;
  consecutiveFailures: number;
  openUntil: number | null;
  /** Em half-open, garante uma única chamada de sondagem por vez. */
  probeInFlight: boolean;
};

type SlotWaiter = {
  resolve: (release: (() => void) | null) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

const DEFAULT_SLEEP = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const MESSAGES = {
  notConfigured:
    "A IA não está ativada neste ambiente. Configure a chave e o modelo do provedor no servidor.",
  rateLimited:
    "O provedor de IA atingiu o limite temporário de requisições. Tente novamente em instantes.",
  unavailable:
    "O provedor de IA está temporariamente indisponível. Tente novamente em alguns instantes.",
  circuitOpen:
    "O provedor de IA está temporariamente indisponível após falhas consecutivas. Tente novamente em instantes.",
  capacity:
    "O provedor de IA está com alta demanda no momento. Tente novamente em instantes.",
  providerError:
    "O provedor de IA retornou um erro ao processar a solicitação. Tente novamente em instantes.",
  invalidResponse:
    "O provedor de IA retornou uma resposta inválida. Tente novamente em instantes.",
  incompleteResponse:
    "A IA não concluiu a resposta por limite de tamanho. Tente reformular a pergunta de forma mais curta.",
  emptyResponse:
    "A IA não retornou uma resposta utilizável. Tente reformular a pergunta.",
  timeout:
    "A solicitação à IA demorou mais que o tempo limite configurado. Tente novamente.",
  network:
    "Não foi possível conectar ao provedor de IA agora. Tente novamente em instantes.",
} as const;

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

function toNonNegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}

/**
 * Adaptador central para Groq (e endpoints compatíveis com OpenAI Chat Completions).
 *
 * Responsabilidades (Etapa 4):
 * - Executar chamadas exclusivamente no backend, sem expor credenciais.
 * - Aplicar timeout configurável e limite de concorrência (semáforo).
 * - Retry limitado com backoff exponencial + jitter para 429/408/5xx/timeout/rede/JSON inválido,
 *   respeitando `Retry-After` dentro do teto configurado (`AI_RETRY_MAX_DELAY_MS`).
 * - Circuit breaker por modelo: após falhas consecutivas, evita hammerar o provedor.
 * - Parse seguro de respostas vazias, JSON inválido e respostas truncadas (`finish_reason: length`),
 *   sempre com mensagens controladas e sem repetir efeitos colaterais (o provedor é somente leitura).
 * - Snapshot operacional sem segredos para o painel "Saúde da IA".
 */
export class GroqProviderAdapter implements AiProviderAdapter {
  readonly id: AiProviderId;
  private readonly config: AiRuntimeConfig;
  private readonly fetchImpl: FetchLike;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly randomImpl: () => number;
  private readonly nowImpl: () => number;
  private readonly circuits = new Map<string, CircuitEntry>();
  private activeRequests = 0;
  private readonly waiters: SlotWaiter[] = [];

  constructor(
    config?: AiRuntimeConfig,
    fetchImpl: FetchLike = fetch,
    options: GroqProviderAdapterOptions = {},
  ) {
    this.config = config ?? resolveAiRuntimeConfig();
    this.id = this.config.provider;
    this.fetchImpl = fetchImpl;
    this.sleepImpl = options.sleep ?? DEFAULT_SLEEP;
    this.randomImpl = options.random ?? Math.random;
    this.nowImpl = options.now ?? Date.now;
  }

  isConfigured(): boolean {
    return this.config.configured;
  }

  getResilienceSnapshot(): AiProviderResilienceSnapshot {
    const now = this.nowImpl();
    const circuits: AiProviderCircuitSnapshot[] = Array.from(this.circuits.values())
      .sort((a, b) => a.model.localeCompare(b.model))
      .map((entry) => ({
        model: entry.model,
        state: entry.state,
        consecutiveFailures: entry.consecutiveFailures,
        retryAfterSeconds:
          entry.state === "open" && entry.openUntil
            ? Math.max(0, Math.ceil((entry.openUntil - now) / 1000))
            : 0,
      }));

    return {
      provider: this.id,
      configured: this.config.configured,
      maxRetries: this.config.maxRetries,
      retryBaseDelayMs: this.config.retryBaseDelayMs,
      retryMaxDelayMs: this.config.retryMaxDelayMs,
      circuitFailureThreshold: this.config.circuitFailureThreshold,
      circuitCooldownMs: this.config.circuitCooldownMs,
      maxConcurrentRequests: this.config.maxConcurrentRequests,
      inFlight: this.activeRequests,
      queued: this.waiters.length,
      circuits,
    };
  }

  private circuitFor(model: string): CircuitEntry {
    let entry = this.circuits.get(model);
    if (!entry) {
      entry = {
        model,
        state: "closed",
        consecutiveFailures: 0,
        openUntil: null,
        probeInFlight: false,
      };
      this.circuits.set(model, entry);
    }
    return entry;
  }

  private checkCircuit(model: string): {
    open: boolean;
    retryAfterSeconds?: number;
    probeGranted?: boolean;
  } {
    const entry = this.circuitFor(model);
    if (entry.state === "closed") return { open: false };

    const now = this.nowImpl();
    if (entry.state === "open") {
      if (entry.openUntil && now < entry.openUntil) {
        return {
          open: true,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.openUntil - now) / 1000)),
        };
      }
      // Cooldown expirou: libera o circuito em half-open para UMA sondagem.
      entry.state = "half-open";
      entry.probeInFlight = true;
      return { open: false, probeGranted: true };
    }

    // half-open: apenas uma sondagem por vez; demais chamadas são rejeitadas
    // sem tocar no provedor até a sondagem concluir.
    if (entry.probeInFlight) {
      return { open: true, retryAfterSeconds: 1 };
    }
    entry.probeInFlight = true;
    return { open: false, probeGranted: true };
  }

  /** Libera a sondagem half-open caso a chamada termine sem fechar/abrir o circuito. */
  private finishProbe(model: string, probeGranted: boolean): void {
    if (!probeGranted) return;
    const entry = this.circuitFor(model);
    if (entry.state === "half-open" && entry.probeInFlight) {
      entry.probeInFlight = false;
    }
  }

  private registerSuccess(model: string): void {
    const entry = this.circuitFor(model);
    entry.state = "closed";
    entry.consecutiveFailures = 0;
    entry.openUntil = null;
    entry.probeInFlight = false;
  }

  private registerFailure(model: string): void {
    const entry = this.circuitFor(model);
    entry.consecutiveFailures += 1;
    entry.probeInFlight = false;
    const now = this.nowImpl();
    if (
      entry.state === "half-open" ||
      entry.consecutiveFailures >= this.config.circuitFailureThreshold
    ) {
      entry.state = "open";
      entry.openUntil = now + this.config.circuitCooldownMs;
    }
  }

  private releaseSlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    while (this.waiters.length > 0 && this.activeRequests < this.config.maxConcurrentRequests) {
      const next = this.waiters.shift();
      if (!next) break;
      if (next.timer) clearTimeout(next.timer);
      this.activeRequests += 1;
      next.resolve(() => this.releaseSlot());
    }
  }

  private acquireSlot(waitTimeoutMs: number): Promise<(() => void) | null> {
    if (this.activeRequests < this.config.maxConcurrentRequests) {
      this.activeRequests += 1;
      return Promise.resolve(() => this.releaseSlot());
    }

    const maxQueue = Math.max(4, this.config.maxConcurrentRequests * 4);
    if (this.waiters.length >= maxQueue) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const waiter: SlotWaiter = { resolve, timer: null };
      waiter.timer = setTimeout(() => {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        resolve(null);
      }, Math.max(1, waitTimeoutMs));
      this.waiters.push(waiter);
    });
  }

  private computeRetryDelayMs(attemptIndex: number, retryAfterSeconds?: number): number {
    const base = this.config.retryBaseDelayMs;
    const maxDelay = this.config.retryMaxDelayMs;
    const exponential = Math.min(maxDelay, base * Math.pow(2, attemptIndex));
    const jitter = Math.floor(this.randomImpl() * Math.max(1, Math.floor(exponential * 0.25)));
    let delay = Math.min(maxDelay, exponential + jitter);
    if (retryAfterSeconds && retryAfterSeconds > 0) {
      delay = Math.min(maxDelay, Math.max(delay, retryAfterSeconds * 1000));
    }
    return Math.max(0, Math.floor(delay));
  }

  private failure(
    model: string,
    startedAt: number,
    code: AiCompletionFailure["code"],
    message: string,
    extra: { statusCode?: number; retryAfterSeconds?: number } = {},
  ): AiCompletionFailure {
    return {
      ok: false,
      provider: this.id,
      model,
      durationMs: Math.max(0, this.nowImpl() - startedAt),
      code,
      message,
      ...(extra.statusCode !== undefined ? { statusCode: extra.statusCode } : {}),
      ...(extra.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: extra.retryAfterSeconds }
        : {}),
    };
  }

  async complete(params: AiCompletionParams): Promise<AiCompletionResult> {
    const startedAt = this.nowImpl();
    const model = params.model?.trim() || this.config.model;
    const temperature = params.temperature ?? this.config.temperature;
    const maxTokens = params.maxTokens ?? this.config.maxTokens;
    const timeoutMs = params.timeoutMs ?? this.config.timeoutMs;

    const validatedUrl = validateAiBaseUrl(this.config.baseUrl);
    if (!this.config.configured || !this.config.apiKey || !validatedUrl.ok || !model) {
      return this.failure(
        model || "unconfigured",
        startedAt,
        "NOT_CONFIGURED",
        MESSAGES.notConfigured,
      );
    }

    const circuit = this.checkCircuit(model);
    if (circuit.open) {
      return this.failure(model, startedAt, "PROVIDER_UNAVAILABLE", MESSAGES.circuitOpen, {
        statusCode: 503,
        retryAfterSeconds: circuit.retryAfterSeconds,
      });
    }
    const probeGranted = circuit.probeGranted === true;

    const release = await this.acquireSlot(timeoutMs);
    if (!release) {
      this.finishProbe(model, probeGranted);
      return this.failure(model, startedAt, "PROVIDER_UNAVAILABLE", MESSAGES.capacity, {
        statusCode: 503,
      });
    }

    const endpoint = `${validatedUrl.normalizedBaseUrl}/chat/completions`;
    const maxAttempts = this.config.maxRetries + 1;

    try {
      let lastFailure: AiCompletionFailure | null = null;
      let lastWasAvailabilityFailure = false;
      let shouldRetry = false;

      for (let attemptIndex = 0; attemptIndex < maxAttempts; attemptIndex += 1) {
        shouldRetry = false;
        lastWasAvailabilityFailure = false;

        let response: Response | null = null;
        try {
          response = await this.fetchImpl(endpoint, {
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
        } catch (error) {
          if (isTimeoutError(error)) {
            lastFailure = this.failure(model, startedAt, "PROVIDER_TIMEOUT", MESSAGES.timeout);
          } else {
            console.error("[intelligence:provider] falha de comunicação", {
              provider: this.id,
              model,
              errorName: error instanceof Error ? error.name : "UnknownError",
              requestId: params.requestId,
            });
            lastFailure = this.failure(model, startedAt, "PROVIDER_UNAVAILABLE", MESSAGES.network);
          }
          lastWasAvailabilityFailure = true;
          shouldRetry = attemptIndex < maxAttempts - 1;
        }

        if (response) {
          if (response.status === 429) {
            const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
            lastFailure = this.failure(model, startedAt, "PROVIDER_RATE_LIMITED", MESSAGES.rateLimited, {
              statusCode: 429,
              retryAfterSeconds,
            });
            lastWasAvailabilityFailure = true;
            shouldRetry = attemptIndex < maxAttempts - 1;
          } else if (response.status >= 500 || response.status === 408) {
            lastFailure = this.failure(model, startedAt, "PROVIDER_UNAVAILABLE", MESSAGES.unavailable, {
              statusCode: response.status,
            });
            lastWasAvailabilityFailure = true;
            shouldRetry = attemptIndex < maxAttempts - 1;
          } else if (!response.ok) {
            // Log apenas status numérico e provider/model — nunca headers ou payload bruto.
            console.error("[intelligence:provider] erro HTTP do provedor", {
              provider: this.id,
              model,
              status: response.status,
              requestId: params.requestId,
            });
            return this.failure(model, startedAt, "PROVIDER_ERROR", MESSAGES.providerError, {
              statusCode: response.status,
            });
          } else {
            let payload: OpenAiCompatiblePayload | null = null;
            let parseFailed = false;
            try {
              const raw = typeof response.text === "function" ? await response.text() : "";
              if (!raw || !raw.trim()) {
                parseFailed = true;
              } else {
                payload = JSON.parse(raw) as OpenAiCompatiblePayload;
                if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
                  parseFailed = true;
                }
              }
            } catch {
              parseFailed = true;
            }

            if (parseFailed || !payload) {
              console.error("[intelligence:provider] resposta JSON inválida do provedor", {
                provider: this.id,
                model,
                requestId: params.requestId,
              });
              lastFailure = this.failure(model, startedAt, "PROVIDER_ERROR", MESSAGES.invalidResponse, {
                statusCode: response.status,
              });
              lastWasAvailabilityFailure = true;
              shouldRetry = attemptIndex < maxAttempts - 1;
            } else {
              const choice = payload.choices?.[0];
              const content = choice?.message?.content?.trim();
              const finishReason = choice?.finish_reason ?? null;

              if (finishReason === "length") {
                return this.failure(model, startedAt, "PROVIDER_ERROR", MESSAGES.incompleteResponse, {
                  statusCode: response.status,
                });
              }

              if (!content) {
                return this.failure(model, startedAt, "EMPTY_RESPONSE", MESSAGES.emptyResponse, {
                  statusCode: response.status,
                });
              }

              const inputTokens = toNonNegativeInt(payload.usage?.prompt_tokens);
              const outputTokens = toNonNegativeInt(payload.usage?.completion_tokens);
              const totalTokens =
                toNonNegativeInt(payload.usage?.total_tokens) ??
                (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);

              this.registerSuccess(model);
              const success: AiCompletionSuccess = {
                ok: true,
                provider: this.id,
                model,
                content,
                durationMs: Math.max(0, this.nowImpl() - startedAt),
                finishReason,
                usage: { inputTokens, outputTokens, totalTokens },
              };
              return success;
            }
          }
        }

        if (!shouldRetry) break;

        const delayMs = this.computeRetryDelayMs(attemptIndex, lastFailure?.retryAfterSeconds);
        if (delayMs > 0) await this.sleepImpl(delayMs);
      }

      if (lastFailure && lastWasAvailabilityFailure) {
        this.registerFailure(model);
      }

      return (
        lastFailure ??
        this.failure(model, startedAt, "PROVIDER_UNAVAILABLE", MESSAGES.unavailable)
      );
    } finally {
      release();
      // Garante que uma sondagem half-open seja liberada mesmo em retornos
      // antecipados (4xx, resposta truncada, vazia) para não prender o circuito.
      this.finishProbe(model, probeGranted);
    }
  }
}

/** Fábrica de provedores para permitir expansão futura (Groq, OpenAI, Gemini, etc.). */
const providerOverrides = new Map<AiProviderId, AiProviderAdapter>();
const cachedProviders = new Map<string, GroqProviderAdapter>();
const MAX_CACHED_PROVIDERS = 20;

// Impressão digital das credenciais no cache de provedores.
//
// Em vez de um hash simples da API key (suscetível a ataque de força bruta
// offline caso o cache/fingerprint vaze), usamos HMAC-SHA-256:
// - A chave HMAC é um segredo aleatório de 32 bytes gerado por processo
//   (`randomBytes`). O cache de provedores é somente em memória, então a chave
//   não precisa ser persistida entre reinícios — um novo processo recria o cache.
// - A API key entra apenas como *mensagem* (com separador de domínio e contexto),
//   nunca como chave do HMAC e nunca em texto puro na chave do cache.
// - Sem a chave HMAC do processo não é possível recalcular nem verificar
//   tentativas de chave a partir do fingerprint; e o HMAC-SHA-256 é um PRF,
//   portanto não revela a API key.
const PROVIDER_CACHE_HMAC_KEY = randomBytes(32);
const PROVIDER_CACHE_CONTEXT = "manageone:ai-provider-cache:v1";

/** Fingerprint HMAC-SHA-256 (hex) da API key, usado apenas na chave interna do cache. */
export function computeProviderCacheFingerprint(apiKey: string): string {
  return createHmac("sha256", PROVIDER_CACHE_HMAC_KEY)
    .update(PROVIDER_CACHE_CONTEXT)
    .update("\0")
    .update(apiKey || "")
    .digest("hex");
}

/**
 * Monta a chave de cache por configuração. Exportada para testes de segurança
 * que garantem que a API key nunca aparece em texto puro na chave.
 */
export function buildProviderCacheKey(config: AiRuntimeConfig): string {
  const keyFingerprint = computeProviderCacheFingerprint(config.apiKey);
  return [
    config.provider,
    config.baseUrl,
    config.model,
    config.timeoutMs,
    config.maxTokens,
    config.temperature,
    config.maxRetries,
    config.retryBaseDelayMs,
    config.retryMaxDelayMs,
    config.circuitFailureThreshold,
    config.circuitCooldownMs,
    config.maxConcurrentRequests,
    keyFingerprint,
  ].join("|");
}

export function registerAiProvider(adapter: AiProviderAdapter): void {
  providerOverrides.set(adapter.id, adapter);
}

export function clearAiProviderOverrides(): void {
  providerOverrides.clear();
  cachedProviders.clear();
}

export function getAiProvider(config?: AiRuntimeConfig): AiProviderAdapter {
  const resolved = config ?? resolveAiRuntimeConfig();
  const override = providerOverrides.get(resolved.provider);
  if (override) return override;

  const key = buildProviderCacheKey(resolved);
  const cached = cachedProviders.get(key);
  if (cached) return cached;

  const adapter = new GroqProviderAdapter(resolved);
  cachedProviders.set(key, adapter);
  if (cachedProviders.size > MAX_CACHED_PROVIDERS) {
    const oldestKey = cachedProviders.keys().next().value;
    if (oldestKey) cachedProviders.delete(oldestKey);
  }
  return adapter;
}

/** Snapshot operacional do provedor configurado, sem expor segredos. */
export function getAiResilienceSnapshot(
  config?: AiRuntimeConfig,
): AiProviderResilienceSnapshot {
  const resolved = config ?? resolveAiRuntimeConfig();
  const adapter = getAiProvider(resolved);
  if (adapter.getResilienceSnapshot) return adapter.getResilienceSnapshot();
  return {
    provider: resolved.provider,
    configured: resolved.configured,
    maxRetries: resolved.maxRetries,
    retryBaseDelayMs: resolved.retryBaseDelayMs,
    retryMaxDelayMs: resolved.retryMaxDelayMs,
    circuitFailureThreshold: resolved.circuitFailureThreshold,
    circuitCooldownMs: resolved.circuitCooldownMs,
    maxConcurrentRequests: resolved.maxConcurrentRequests,
    inFlight: 0,
    queued: 0,
    circuits: [],
  };
}
