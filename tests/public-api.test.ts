import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Etapa 8 — API pública v1 (somente leitura).
 * A sessão não existe aqui: a empresa vem sempre da chave autenticada pelo hash.
 * Rate limit é simulado; o banco é estrito e verifica o companyId da chave.
 */

const mocks = vi.hoisted(() => ({
  db: {
    apiKey: { findMany: vi.fn(), updateMany: vi.fn() },
    customer: { findMany: vi.fn() },
    appointment: { findMany: vi.fn() },
    quote: { findMany: vi.fn() },
    workOrder: { findMany: vi.fn() },
    product: { findMany: vi.fn() },
  },
  consumeRateLimit: vi.fn(),
  getOperationalReport: vi.fn(),
  resolveRange: vi.fn(),
  analyzeCompany: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/security/rate-limit", () => ({
  consumeRateLimit: (...args: unknown[]) => mocks.consumeRateLimit(...args),
}));
vi.mock("@/lib/services/reports", () => ({
  getOperationalReport: (...args: unknown[]) => mocks.getOperationalReport(...args),
  resolveRange: (...args: unknown[]) => mocks.resolveRange(...args),
}));
vi.mock("@/lib/services/insights", () => ({
  analyzeCompany: (...args: unknown[]) => mocks.analyzeCompany(...args),
}));

import { GET } from "@/app/api/public/v1/[resource]/route";
import {
  PUBLIC_API_DEFAULT_LIMIT,
  PUBLIC_API_RATE_LIMIT,
  PUBLIC_API_RATE_WINDOW_SECONDS,
  authenticatePublicApiRequest,
  fetchPublicApiResource,
  isPublicApiResource,
  parsePublicApiLimit,
} from "@/lib/services/public-api";
import {
  LEGACY_API_KEY_PREFIX_LENGTH,
  generateApiKeyToken,
} from "@/lib/security/api-keys";

const COMPANY_A = "company_a";
const COMPANY_B = "company_b";
const KEY_ID = "key_1";
const ALL_SCOPES = [
  "CUSTOMERS_READ",
  "APPOINTMENTS_READ",
  "QUOTES_READ",
  "ORDERS_READ",
  "PRODUCTS_READ",
  "REPORTS_READ",
] as const;

let generated: Awaited<ReturnType<typeof generateApiKeyToken>>;
let auth = "";

function context(resource: string) {
  return { params: Promise.resolve({ resource }) };
}

function request(resource: string, options: { auth?: string; query?: string } = {}) {
  const headers: Record<string, string> = {};
  if (options.auth !== undefined) headers.authorization = options.auth;
  return new Request(`https://app.example.test/api/public/v1/${resource}${options.query ?? ""}`, { headers });
}

function keyRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: KEY_ID,
    companyId: COMPANY_A,
    name: "ERP",
    scopes: [...ALL_SCOPES],
    active: true,
    revokedAt: null,
    keyHash: generated.hash,
    ...overrides,
  };
}

beforeAll(async () => {
  generated = await generateApiKeyToken();
  auth = `Bearer ${generated.token}`;
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.apiKey.findMany.mockResolvedValue([keyRecord()]);
  mocks.db.apiKey.updateMany.mockResolvedValue({ count: 1 });
  mocks.consumeRateLimit.mockResolvedValue({ ok: true, count: 1, limit: PUBLIC_API_RATE_LIMIT });
  mocks.db.customer.findMany.mockResolvedValue([]);
  mocks.db.appointment.findMany.mockResolvedValue([]);
  mocks.db.quote.findMany.mockResolvedValue([]);
  mocks.db.workOrder.findMany.mockResolvedValue([]);
  mocks.db.product.findMany.mockResolvedValue([]);
  mocks.resolveRange.mockReturnValue({
    preset: "mes",
    label: "Este mês",
    from: new Date("2026-12-01T03:00:00.000Z"),
    to: new Date("2026-12-31T23:59:59.999Z"),
  });
  mocks.getOperationalReport.mockResolvedValue({
    completedCount: 4,
    revenueCents: 100000,
    noShow: 0,
    noShowRate: 0,
    ticketCents: 25000,
    approvedQuotesCount: 1,
    approvedQuotesCents: 50000,
    newCustomers: 2,
  });
  mocks.analyzeCompany.mockResolvedValue({ metrics: { lowStock: 1, openOrders: 2 } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("autenticação da API pública", () => {
  it("recusa sem cabeçalho, esquema inválido ou token fora do prefixo sem consultar o banco", async () => {
    for (const auth of [undefined, "", "Bearer", "Basic abc", "Bearer token-qualquer", "Bearer moc_live_curto"]) {
      const response = await GET(request("customers", { auth }), context("customers"));
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    expect(mocks.db.apiKey.findMany).not.toHaveBeenCalled();
    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("procura a chave pelo prefixo e valida com scrypt, nunca pelo token em claro", async () => {
    mocks.db.apiKey.findMany.mockResolvedValueOnce([]);
    const response = await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(response.status).toBe(401);
    expect(mocks.db.apiKey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          keyPrefix: {
            in: [generated.prefix, generated.token.slice(0, LEGACY_API_KEY_PREFIX_LENGTH)],
          },
        },
        take: 10,
      }),
    );
    const call = JSON.stringify(mocks.db.apiKey.findMany.mock.calls[0][0]);
    expect(call).not.toContain(generated.token);

    // Candidato com mesmo prefixo mas hash diferente do token não autentica.
    mocks.db.apiKey.findMany.mockResolvedValueOnce([
      keyRecord({ keyHash: "scrypt$32768$8$1$c2FsdA==$aGFzaA==" }),
    ]);
    const wrong = await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(wrong.status).toBe(401);
  });

  it("continua autenticando chaves legadas cujo prefixo salvo tem 16 caracteres", async () => {
    mocks.db.apiKey.findMany.mockResolvedValueOnce([
      keyRecord({ keyPrefix: generated.token.slice(0, LEGACY_API_KEY_PREFIX_LENGTH) }),
    ]);
    const response = await GET(request("customers", { auth }), context("customers"));
    expect(response.status).toBe(200);
    expect(mocks.db.apiKey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          keyPrefix: { in: expect.arrayContaining([generated.token.slice(0, LEGACY_API_KEY_PREFIX_LENGTH)]) },
        },
      }),
    );
  });

  it("recusa chave inativa ou revogada com 401 genérico", async () => {
    mocks.db.apiKey.findMany.mockResolvedValueOnce([keyRecord({ active: false })]);
    const inactive = await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(inactive.status).toBe(401);
    expect(await inactive.json()).toEqual({ error: "unauthorized" });

    mocks.db.apiKey.findMany.mockResolvedValueOnce([keyRecord({ revokedAt: new Date() })]);
    const revoked = await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(revoked.status).toBe(401);
    expect(
      mocks.consumeRateLimit.mock.calls.some(([key]) => String(key).startsWith("public-api:key:")),
    ).toBe(false);
  });

  it("aplica rate limit por IP antes de autenticar e responde 429", async () => {
    mocks.consumeRateLimit.mockImplementationOnce(async (key: unknown) => {
      expect(String(key)).toMatch(/^public-api-ip:/);
      return { ok: false, count: 601, limit: 600 };
    });
    const response = await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe(String(PUBLIC_API_RATE_WINDOW_SECONDS));
    expect(mocks.db.apiKey.findMany).not.toHaveBeenCalled();
  });

  it("aplica rate limit por chave e responde 429 com Retry-After", async () => {
    mocks.consumeRateLimit.mockImplementation(async (key: unknown) => {
      if (String(key).startsWith("public-api-ip:")) return { ok: true, count: 1, limit: 600 };
      return { ok: false, count: 121, limit: 120 };
    });
    const response = await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe(String(PUBLIC_API_RATE_WINDOW_SECONDS));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "rate_limited" });
    expect(mocks.consumeRateLimit).toHaveBeenCalledWith(
      `public-api:${KEY_ID}`,
      PUBLIC_API_RATE_LIMIT,
      PUBLIC_API_RATE_WINDOW_SECONDS,
    );
    expect(mocks.db.customer.findMany).not.toHaveBeenCalled();
    expect(mocks.db.apiKey.updateMany).not.toHaveBeenCalled();
    mocks.consumeRateLimit.mockResolvedValue({ ok: true, count: 1, limit: PUBLIC_API_RATE_LIMIT });
  });

  it("responde ao preflight OPTIONS sem liberar CORS para terceiros", async () => {
    const { OPTIONS } = await import("@/app/api/public/v1/[resource]/route");
    const response = await OPTIONS();
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("registra lastUsedAt somente na chave e empresa autenticadas", async () => {
    await GET(request("customers", { auth: `Bearer ${generated.token}` }), context("customers"));
    expect(mocks.db.apiKey.updateMany).toHaveBeenCalledWith({
      where: { id: KEY_ID, companyId: COMPANY_A, active: true },
      data: { lastUsedAt: expect.any(Date) },
    });
  });
});

describe("autorização, recurso e limite", () => {
  it("recusa recurso desconhecido com 404", async () => {
    const response = await GET(request("invoices", { auth }), context("invoices"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(mocks.consumeRateLimit).toHaveBeenCalled();
  });

  it("exige o escopo do recurso e responde 403 com o escopo exigido", async () => {
    mocks.db.apiKey.findMany.mockResolvedValue([keyRecord({ scopes: ["CUSTOMERS_READ"] })]);

    const forbidden = await GET(request("orders", { auth }), context("orders"));
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "insufficient_scope", requiredScope: "ORDERS_READ" });
    expect(mocks.db.workOrder.findMany).not.toHaveBeenCalled();

    const summary = await GET(request("summary", { auth }), context("summary"));
    expect(summary.status).toBe(403);
    expect(await summary.json()).toEqual({ error: "insufficient_scope", requiredScope: "REPORTS_READ" });

    for (const [resource, scope] of [
      ["customers", "CUSTOMERS_READ"],
      ["appointments", "APPOINTMENTS_READ"],
      ["quotes", "QUOTES_READ"],
      ["orders", "ORDERS_READ"],
      ["products", "PRODUCTS_READ"],
      ["summary", "REPORTS_READ"],
    ] as const) {
      mocks.db.apiKey.findMany.mockResolvedValueOnce([keyRecord({ scopes: [scope] })]);
      const ok = await GET(request(resource, { auth }), context(resource));
      expect(ok.status).toBe(200);
    }
  });

  it("valida limit entre 1 e 100", async () => {
    for (const query of ["?limit=0", "?limit=101", "?limit=abc", "?limit=-1", "?limit=1.5", "?limit=1000"]) {
      const response = await GET(request("customers", { auth, query }), context("customers"));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_limit", maxLimit: 100 });
    }
    expect(mocks.db.customer.findMany).not.toHaveBeenCalled();
  });

  it("devolve dados da empresa da chave com no-store, ignorando companyId da URL", async () => {
    mocks.db.customer.findMany.mockResolvedValueOnce([
      { id: "c1", name: "Ana", phone: null, email: null, marketingOptIn: false, createdAt: new Date(), updatedAt: new Date() },
    ]);

    const response = await GET(
      request("customers", { auth, query: `?limit=5&companyId=${COMPANY_B}` }),
      context("customers"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.db.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: COMPANY_A }, take: 5 }),
    );
    const where = mocks.db.customer.findMany.mock.calls[0][0].where;
    expect(where).toEqual({ companyId: COMPANY_A });
    expect(where.companyId).not.toBe(COMPANY_B);

    const body = await response.json();
    expect(body.meta).toEqual({ resource: "customers", limit: 5 });
    expect(body.data).toHaveLength(1);
  });

  it("usa limite padrão de 50 quando limit não é informado", async () => {
    await GET(request("products", { auth }), context("products"));
    expect(mocks.db.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: PUBLIC_API_DEFAULT_LIMIT }));
  });

  it("responde 500 sem vazar detalhes internos quando a consulta falha", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.db.customer.findMany.mockRejectedValueOnce(new Error("connection string secret"));
    const response = await GET(request("customers", { auth }), context("customers"));
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({ error: "internal_error" });
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(consoleError).toHaveBeenCalled();
  });
});

describe("serviço da API pública", () => {
  it("reconhece somente os recursos permitidos", () => {
    for (const resource of ["customers", "appointments", "quotes", "orders", "products", "summary"]) {
      expect(isPublicApiResource(resource)).toBe(true);
    }
    expect(isPublicApiResource("admin")).toBe(false);
    expect(isPublicApiResource("__proto__")).toBe(false);
    expect(isPublicApiResource("toString")).toBe(false);
  });

  it("parsePublicApiLimit aceita limites válidos e usa 50 por padrão", () => {
    expect(parsePublicApiLimit(null)).toBe(50);
    expect(parsePublicApiLimit("1")).toBe(1);
    expect(parsePublicApiLimit("100")).toBe(100);
    expect(parsePublicApiLimit("0")).toBeNull();
    expect(parsePublicApiLimit("101")).toBeNull();
    expect(parsePublicApiLimit("050")).toBe(50);
    expect(parsePublicApiLimit("")).toBeNull();
    expect(parsePublicApiLimit(" 10 ")).toBeNull();
  });

  it("authenticatePublicApiRequest devolve a chave com empresa e escopos", async () => {
    const result = await authenticatePublicApiRequest(
      new Request("https://app.example.test/", { headers: { authorization: `Bearer ${generated.token}` } }),
    );
    expect(result).toEqual({
      ok: true,
      key: { id: KEY_ID, companyId: COMPANY_A, name: "ERP", scopes: [...ALL_SCOPES] },
    });
  });

  it("busca cada recurso sempre filtrando pelo companyId recebido e mapeando campos", async () => {
    mocks.db.appointment.findMany.mockResolvedValueOnce([
      {
        id: "a1",
        title: "Corte",
        startsAt: new Date("2026-12-17T12:00:00.000Z"),
        endsAt: new Date("2026-12-17T12:30:00.000Z"),
        status: "CONFIRMADO",
        priceCents: 5000,
        customer: { name: "Ana" },
        service: null,
      },
    ]);
    const appointments = await fetchPublicApiResource("appointments", COMPANY_A, 10);
    expect(mocks.db.appointment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: COMPANY_A }, take: 10 }));
    expect(appointments).toEqual([
      {
        id: "a1",
        title: "Corte",
        startsAt: new Date("2026-12-17T12:00:00.000Z"),
        endsAt: new Date("2026-12-17T12:30:00.000Z"),
        status: "CONFIRMADO",
        priceCents: 5000,
        customerName: "Ana",
        serviceName: "Corte",
      },
    ]);

    mocks.db.quote.findMany.mockResolvedValueOnce([
      {
        id: "q1",
        number: 7,
        status: "ENVIADO",
        totalCents: 15000,
        validUntil: null,
        createdAt: new Date("2026-12-16T12:00:00.000Z"),
        customer: { name: "Bruno" },
      },
    ]);
    const quotes = await fetchPublicApiResource("quotes", COMPANY_A, 10);
    expect(mocks.db.quote.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: COMPANY_A }, take: 10 }));
    expect(quotes).toEqual([
      expect.objectContaining({ id: "q1", number: 7, customerName: "Bruno" }),
    ]);

    mocks.db.workOrder.findMany.mockResolvedValueOnce([
      {
        id: "o1",
        number: 9,
        description: "Revisão",
        status: "ABERTA",
        priority: "MEDIA",
        valueCents: 20000,
        openedAt: new Date("2026-12-15T12:00:00.000Z"),
        dueAt: null,
        customer: { name: "Carlos" },
      },
    ]);
    const orders = await fetchPublicApiResource("orders", COMPANY_A, 10);
    expect(mocks.db.workOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: COMPANY_A }, take: 10 }));
    expect(orders).toEqual([expect.objectContaining({ id: "o1", customerName: "Carlos" })]);

    await fetchPublicApiResource("products", COMPANY_A, 10);
    expect(mocks.db.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: COMPANY_A }, take: 10 }));

    const summary = await fetchPublicApiResource("summary", COMPANY_B, 10);
    expect(mocks.getOperationalReport).toHaveBeenCalledWith(
      COMPANY_B,
      expect.objectContaining({ preset: "mes" }),
      {},
    );
    expect(mocks.analyzeCompany).toHaveBeenCalledWith(COMPANY_B);
    expect(summary).toEqual(
      expect.objectContaining({
        range: expect.objectContaining({ preset: "mes", label: "Este mês" }),
        report: expect.objectContaining({ completedCount: 4, revenueCents: 100000 }),
        alerts: { lowStock: 1, openOrders: 2 },
      }),
    );
  });
});
