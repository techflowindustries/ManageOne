import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAiRuntimeConfig } from "@/lib/ai/core/config";
import {
  buildProviderCacheKey,
  clearAiProviderOverrides,
  computeProviderCacheFingerprint,
  getAiProvider,
  GroqProviderAdapter,
} from "@/lib/ai/core/provider";

const TEST_KEY = "gsk_resilience_test_key_never_leak_123456";
const OTHER_TEST_KEY = "gsk_resilience_other_key_never_leak_987654";

function makeConfig(overrides: Record<string, string> = {}) {
  return resolveAiRuntimeConfig({
    AI_API_KEY: TEST_KEY,
    AI_BASE_URL: "https://api.groq.com/openai/v1",
    AI_MODEL: "llama-3.3-70b-versatile",
    AI_TIMEOUT_MS: "5000",
    AI_MAX_RETRIES: "2",
    AI_RETRY_BASE_DELAY_MS: "10",
    AI_RETRY_MAX_DELAY_MS: "100",
    AI_CIRCUIT_FAILURE_THRESHOLD: "2",
    AI_CIRCUIT_COOLDOWN_MS: "1000",
    AI_MAX_CONCURRENT: "4",
    ...overrides,
  } as unknown as NodeJS.ProcessEnv);
}

function okResponse(content = "Resposta ok") {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const msg = { messages: [{ role: "user" as const, content: "Resumo" }] };

afterEach(() => {
  clearAiProviderOverrides();
});

describe("Etapa 4 — Resiliência do provedor Groq", () => {
  it("faz retry com backoff em 429 e retorna sucesso quando o provedor se recupera", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(okResponse("Recuperado"));
    const sleeps: number[] = [];

    const adapter = new GroqProviderAdapter(makeConfig(), fetchMock, {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
    });

    const result = await adapter.complete(msg);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toBe("Recuperado");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).toBeGreaterThan(0);
  });

  it("respeita Retry-After dentro do teto configurado (retryMaxDelayMs)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("rate limited", { status: 429, headers: { "retry-after": "30" } }),
      )
      .mockResolvedValueOnce(okResponse());
    const sleeps: number[] = [];

    const adapter = new GroqProviderAdapter(makeConfig(), fetchMock, {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
    });

    const result = await adapter.complete(msg);
    expect(result.ok).toBe(true);
    expect(sleeps[0]).toBeLessThanOrEqual(100);
    expect(sleeps[0]).toBeGreaterThan(0);
  });

  it("não faz retry em erro 4xx definitivo e retorna mensagem controlada", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("bad request", { status: 400 }));

    const adapter = new GroqProviderAdapter(makeConfig(), fetchMock, {
      sleep: async () => {},
    });
    const result = await adapter.complete(msg);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PROVIDER_ERROR");
    expect(result.statusCode).toBe(400);
    expect(result.message).not.toContain(TEST_KEY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("abre o circuit breaker após falhas consecutivas, bloqueia sem chamar o provedor e recupera após cooldown", async () => {
    let now = 1_000_000;
    const config = { ...makeConfig({ AI_MAX_RETRIES: "0", AI_CIRCUIT_FAILURE_THRESHOLD: "2" }) };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(okResponse("Voltou"));

    const adapter = new GroqProviderAdapter(config, fetchMock, {
      sleep: async () => {},
      now: () => now,
    });

    const first = await adapter.complete(msg);
    const second = await adapter.complete(msg);
    expect(first.ok).toBe(false);
    expect(second.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const snapshotOpen = adapter.getResilienceSnapshot();
    expect(snapshotOpen.circuits[0]?.state).toBe("open");
    expect(snapshotOpen.circuits[0]?.retryAfterSeconds).toBeGreaterThan(0);

    // Circuito aberto: não chama o provedor.
    const blocked = await adapter.complete(msg);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("PROVIDER_UNAVAILABLE");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Após o cooldown, permite sondagem half-open e fecha com sucesso.
    now += 1_001;
    const recovered = await adapter.complete(msg);
    expect(recovered.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(adapter.getResilienceSnapshot().circuits[0]?.state).toBe("closed");
  });

  it("em half-open permite apenas uma sondagem concorrente e rejeita as demais sem chamar o provedor", async () => {
    let now = 1_000_000;
    const config = makeConfig({
      AI_MAX_RETRIES: "0",
      AI_CIRCUIT_FAILURE_THRESHOLD: "2",
      AI_MAX_CONCURRENT: "4",
    });

    const holder: { resolveProbe?: (r: Response) => void } = {};
    const probeStarted = { resolve: () => {} };
    const probeStartedPromise = new Promise<void>((resolve) => {
      probeStarted.resolve = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockImplementationOnce(() => {
        probeStarted.resolve();
        return new Promise<Response>((resolve) => {
          holder.resolveProbe = resolve;
        });
      });

    const adapter = new GroqProviderAdapter(config, fetchMock, {
      sleep: async () => {},
      now: () => now,
    });

    // Abre o circuito.
    await adapter.complete(msg);
    await adapter.complete(msg);
    expect(adapter.getResilienceSnapshot().circuits[0]?.state).toBe("open");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Cooldown expirou: a primeira chamada inicia a sondagem half-open (fetch pendente).
    now += 1_001;
    const probePromise = adapter.complete(msg);
    await probeStartedPromise;

    // Chamadas concorrentes durante a sondagem são rejeitadas sem tocar no provedor.
    const [r2, r3] = await Promise.all([adapter.complete(msg), adapter.complete(msg)]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const result of [r2, r3]) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("PROVIDER_UNAVAILABLE");
        expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      }
    }

    // Conclui a sondagem com sucesso: circuito fecha e novas chamadas passam.
    holder.resolveProbe?.(okResponse("Sondagem ok"));
    const probe = await probePromise;
    expect(probe.ok).toBe(true);
    expect(adapter.getResilienceSnapshot().circuits[0]?.state).toBe("closed");

    fetchMock.mockResolvedValueOnce(okResponse("Depois"));
    const after = await adapter.complete(msg);
    expect(after.ok).toBe(true);
  });

  it("sondagem half-open que termina em erro definitivo/truncado/vazio não deixa o circuito preso", async () => {
    let now = 1_000_000;
    const config = makeConfig({ AI_MAX_RETRIES: "0", AI_CIRCUIT_FAILURE_THRESHOLD: "2" });

    for (const terminalResponse of [
      () => new Response("bad request", { status: 400 }),
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "cortado" }, finish_reason: "length" }],
          }),
          { status: 200 },
        ),
      () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "  " } }] }), {
          status: 200,
        }),
    ]) {
      now = 1_000_000;
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
        .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
        .mockImplementationOnce(async () => terminalResponse())
        .mockResolvedValueOnce(okResponse("Próxima sondagem ok"));

      const adapter = new GroqProviderAdapter(config, fetchMock, {
        sleep: async () => {},
        now: () => now,
      });

      await adapter.complete(msg);
      await adapter.complete(msg);
      now += 1_001;

      const terminal = await adapter.complete(msg);
      expect(terminal.ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      // Circuito continua em half-open, mas a sondagem foi liberada.
      expect(adapter.getResilienceSnapshot().circuits[0]?.state).toBe("half-open");

      const recovered = await adapter.complete(msg);
      expect(recovered.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    }
  });

  it("limita a concorrência simultânea com semáforo e fila", async () => {
    let active = 0;
    let maxActive = 0;
    const fetchMock = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return okResponse();
    });

    const adapter = new GroqProviderAdapter(
      { ...makeConfig(), maxConcurrentRequests: 1 },
      fetchMock,
      { sleep: async () => {} },
    );

    const [r1, r2, r3] = await Promise.all([
      adapter.complete(msg),
      adapter.complete(msg),
      adapter.complete(msg),
    ]);

    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    expect(maxActive).toBe(1);
    expect(adapter.getResilienceSnapshot().inFlight).toBe(0);
    expect(adapter.getResilienceSnapshot().queued).toBe(0);
  });

  it("trata JSON inválido e resposta vazia com códigos controlados e sem retry quando configurado", async () => {
    const config = makeConfig({ AI_MAX_RETRIES: "0" });

    const invalidJsonAdapter = new GroqProviderAdapter(
      config,
      vi.fn().mockResolvedValue(new Response("not-json", { status: 200 })),
      { sleep: async () => {} },
    );
    const invalid = await invalidJsonAdapter.complete(msg);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.code).toBe("PROVIDER_ERROR");
      expect(invalid.message).toMatch(/inválida/i);
    }

    const emptyAdapter = new GroqProviderAdapter(
      config,
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "  " } }] }), { status: 200 })),
      { sleep: async () => {} },
    );
    const empty = await emptyAdapter.complete(msg);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("EMPTY_RESPONSE");
  });

  it("trata resposta incompleta (finish_reason=length) como erro controlado", async () => {
    const config = makeConfig({ AI_MAX_RETRIES: "0" });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Texto cortado no meio" }, finish_reason: "length" }],
        }),
        { status: 200 },
      ),
    );
    const adapter = new GroqProviderAdapter(config, fetchMock, { sleep: async () => {} });
    const result = await adapter.complete(msg);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PROVIDER_ERROR");
    expect(result.message).toMatch(/limite de tamanho/i);
  });

  it("snapshot de resiliência não contém chave de API nem segredos", () => {
    const adapter = new GroqProviderAdapter(makeConfig(), vi.fn(), { sleep: async () => {} });
    const snapshot = adapter.getResilienceSnapshot();
    const serialized = JSON.stringify(snapshot);

    expect(serialized).not.toContain(TEST_KEY);
    expect(serialized).not.toContain("apiKey");
    expect(snapshot.provider).toBe("groq");
    expect(snapshot.configured).toBe(true);
    expect(snapshot.maxRetries).toBe(2);
    expect(snapshot.maxConcurrentRequests).toBe(4);
  });

  it("cacheia a instância do provedor por configuração para preservar circuit breaker entre requisições", () => {
    const configA = makeConfig();
    const configB = makeConfig({ AI_MODEL: "llama-3.1-8b-instant" });

    const first = getAiProvider(configA);
    const second = getAiProvider(configA);
    const other = getAiProvider(configB);
    expect(first).toBe(second);
    expect(other).not.toBe(first);

    clearAiProviderOverrides();
    const fresh = getAiProvider(configA);
    expect(fresh).not.toBe(first);
  });

  it("troca de API key produz instância diferente do provedor (diferenciação de cache)", () => {
    const configKeyA = makeConfig();
    const configKeyB = makeConfig({ AI_API_KEY: OTHER_TEST_KEY });

    const providerA = getAiProvider(configKeyA);
    const providerB = getAiProvider(configKeyB);
    const providerAAgain = getAiProvider(makeConfig());

    expect(providerA).toBe(providerAAgain);
    expect(providerB).not.toBe(providerA);
  });

  it("chave de cache e fingerprint não contêm a API key original em texto puro", () => {
    const config = makeConfig();
    const cacheKey = buildProviderCacheKey(config);
    const fingerprint = computeProviderCacheFingerprint(TEST_KEY);

    expect(cacheKey).not.toContain(TEST_KEY);
    expect(fingerprint).not.toContain(TEST_KEY);
    // Fingerprint HMAC-SHA-256 completo (64 hex), nunca a API key.
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint).not.toContain(TEST_KEY);
    expect(cacheKey).toContain(fingerprint);

    // A mesma chave gera o mesmo fingerprint no processo; chave diferente gera outro.
    expect(computeProviderCacheFingerprint(TEST_KEY)).toBe(fingerprint);
    expect(computeProviderCacheFingerprint(OTHER_TEST_KEY)).not.toBe(fingerprint);
    expect(buildProviderCacheKey(makeConfig({ AI_API_KEY: OTHER_TEST_KEY }))).not.toBe(cacheKey);
  });

  it("getAiResilienceSnapshot não expõe a API key nem o fingerprint", () => {
    const config = makeConfig();
    const snapshot = getAiProvider(config).getResilienceSnapshot?.();
    const serialized = JSON.stringify(snapshot);
    const fingerprint = computeProviderCacheFingerprint(TEST_KEY);

    expect(snapshot).toBeDefined();
    expect(serialized).not.toContain(TEST_KEY);
    expect(serialized).not.toContain(fingerprint);
  });
});
