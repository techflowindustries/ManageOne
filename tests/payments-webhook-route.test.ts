import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Handler HTTP do webhook do Mercado Pago.
 *
 * Cobre o contrato de defesa: segredo obrigatório, HMAC, tópicos suportados,
 * idempotência (dedupe), integração desativada (sem gravar WebhookEvent),
 * falhas transitórias x definitivas e mapeamento dos tópicos habilitados no
 * painel (Order, Pagamentos e Planos e assinaturas).
 */

const mocks = vi.hoisted(() => ({
  config: {
    MERCADOPAGO_WEBHOOK_SECRET: "segredo-webhook-teste",
    MP_CARD_ONEOFF_ENABLED: false,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
  },
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  registerWebhookEvent: vi.fn(),
  markWebhookEventProcessed: vi.fn(),
  processWebhook: vi.fn(),
  MercadoPagoError: class MercadoPagoError extends Error {
    status: number | null;
    code: string | null;
    constructor(message: string, status: number | null = null, code: string | null = null) {
      super(message);
      this.name = "MercadoPagoError";
      this.status = status;
      this.code = code;
    }
  },
}));

vi.mock("@/lib/config", () => mocks.config);
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/payments/webhook-events-store", () => ({
  registerWebhookEvent: mocks.registerWebhookEvent,
  markWebhookEventProcessed: mocks.markWebhookEventProcessed,
}));
vi.mock("@/lib/payments/webhook-processor", () => ({ processWebhook: mocks.processWebhook }));
vi.mock("@/lib/payments/mercadopago/client", () => ({
  MercadoPagoError: mocks.MercadoPagoError,
}));

const { NextRequest } = await import("next/server");
const { buildManifest, signManifest } = await import("@/lib/payments/mercadopago-signature");
const { GET, HEAD, POST } = await import("@/app/api/webhooks/mercadopago/route");

const SECRET = "segredo-webhook-teste";

function signedRequest(options: {
  type?: string;
  dataId?: string | null;
  eventId?: string;
  body?: Record<string, unknown>;
  signWith?: string;
  signed?: boolean;
  requestId?: string;
} = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const dataId = options.dataId === undefined ? "ORD01ABC" : options.dataId;
  const requestId = options.requestId ?? "req-1";
  const secret = options.signWith ?? SECRET;
  const headers = new Headers({ "content-type": "application/json" });
  if (options.signed !== false) {
    const v1 = signManifest(secret, buildManifest({ dataId, requestId, ts }));
    headers.set("x-signature", `ts=${ts},v1=${v1}`);
    headers.set("x-request-id", requestId);
  }
  const body =
    options.body ??
    {
      id: options.eventId ?? "notif-1",
      type: options.type ?? "order",
      action: "order.updated",
      data: dataId ? { id: dataId } : {},
    };
  return new NextRequest("https://app.example/api/webhooks/mercadopago", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.assign(mocks.config, {
    MERCADOPAGO_WEBHOOK_SECRET: SECRET,
    MP_CARD_ONEOFF_ENABLED: false,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
  });
  mocks.audit.mockResolvedValue(undefined);
  mocks.markWebhookEventProcessed.mockResolvedValue(undefined);
  mocks.registerWebhookEvent.mockResolvedValue({ status: "new", id: "evt_1" });
  mocks.processWebhook.mockResolvedValue("ativado");
});

describe("webhook: diagnóstico e segredo", () => {
  it("GET e HEAD são públicos e mínimos, sem configuração", async () => {
    const getResponse = await GET();
    expect(getResponse.status).toBe(200);
    expect(await getResponse.json()).toEqual({ ok: true });

    const headResponse = await HEAD();
    expect(headResponse.status).toBe(200);
    expect(headResponse.headers.get("cache-control")).toBe("no-store");
  });

  it("sem MERCADOPAGO_WEBHOOK_SECRET responde 503 e não processa", async () => {
    mocks.config.MERCADOPAGO_WEBHOOK_SECRET = "";

    const response = await POST(signedRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, reason: "webhook_nao_configurado" });
    expect(mocks.registerWebhookEvent).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
  });

  it("assinatura inválida responde 401 sem tocar no banco nem no processador", async () => {
    const response = await POST(signedRequest({ signWith: "segredo-do-atacante" }));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, reason: "assinatura_invalida" });
    expect(mocks.registerWebhookEvent).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
  });

  it("tópico fora do escopo é confirmado com 200 ignored sem gravar evento", async () => {
    const response = await POST(signedRequest({ type: "merchant_order", signed: false }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ignored: "topico", type: "merchant_order" });
    expect(mocks.registerWebhookEvent).not.toHaveBeenCalled();
  });

  it("tópico suportado sem data.id responde 400", async () => {
    const response = await POST(
      signedRequest({ body: { id: "notif-1", type: "payment", data: {} }, signed: false }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, reason: "sem_data_id" });
  });
});

describe("webhook: integração desativada e idempotência", () => {
  it("com todas as flags efetivas desligadas confirma 200 mas não grava WebhookEvent", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = false;
    mocks.config.MP_CARD_RECURRING_ENABLED = false;
    mocks.config.MP_CARD_ONEOFF_ENABLED = false;

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ignored: "integracao_desativada" });
    expect(mocks.registerWebhookEvent).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[mp/webhook] notificação ignorada: integração desativada",
      "order",
    );
  });

  it("evento repetido retorna duplicate sem processar de novo", async () => {
    mocks.registerWebhookEvent.mockResolvedValue({ status: "duplicate", id: "evt_1" });

    const response = await POST(signedRequest({ eventId: "notif-repetida" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, duplicate: true });
    expect(mocks.processWebhook).not.toHaveBeenCalled();
  });

  it("evento novo registra, processa, marca como processado e revalida telas", async () => {
    const response = await POST(signedRequest({ dataId: "ORD01ABC", eventId: "notif-1" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, result: "ativado" });
    expect(mocks.registerWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        topic: "order",
        resourceId: "ORD01ABC",
        eventId: "notif-1",
        action: "order.updated",
        dedupeKey: "mercadopago:order:event:notif-1",
      }),
    );
    expect(mocks.processWebhook).toHaveBeenCalledWith({ topic: "order", resourceId: "ORD01ABC" });
    expect(mocks.markWebhookEventProcessed).toHaveBeenCalledWith("evt_1", "ativado");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/assinatura");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/painel");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("webhook: eventos habilitados no painel", () => {
  it.each([
    ["orders", "order"],
    ["order", "order"],
    ["payment", "payment"],
    ["subscription_preapproval", "subscription_preapproval"],
    ["subscription_authorized_payment", "subscription_authorized_payment"],
  ])("tipo %s é normalizado para %s e encaminhado ao processador", async (type, expectedTopic) => {
    const response = await POST(signedRequest({ type, dataId: `RES-${type}` }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, result: "ativado" });
    expect(mocks.processWebhook).toHaveBeenCalledWith({
      topic: expectedTopic,
      resourceId: `RES-${type}`,
    });
    expect(mocks.registerWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({ topic: expectedTopic, resourceId: `RES-${type}` }),
    );
  });
});

describe("webhook: tratamento de falhas", () => {
  it("recurso inexistente (404) é definitivo: marca e responde 200", async () => {
    mocks.processWebhook.mockRejectedValue(
      new mocks.MercadoPagoError("não encontrado", 404, "provider_error"),
    );

    const response = await POST(signedRequest({ type: "payment", dataId: "999" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ignored: "recurso_nao_encontrado" });
    expect(mocks.markWebhookEventProcessed).toHaveBeenCalledWith("evt_1", "recurso_nao_encontrado");
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("falha transitória (5xx ou rede) responde 502, deixa pendente para retry e audita", async () => {
    mocks.processWebhook.mockRejectedValue(
      new mocks.MercadoPagoError("provedor fora do ar", 503, "provider_error"),
    );

    const response = await POST(signedRequest({ type: "payment", dataId: "999" }));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false, reason: "provedor_indisponivel" });
    expect(mocks.markWebhookEventProcessed).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment.webhook_failed",
        entity: "WebhookEvent",
        entityId: "evt_1",
        metadata: expect.objectContaining({ topic: "payment", resourceId: "999", transient: true, status: 503 }),
      }),
    );
  });

  it("falha permanente (4xx do provedor) responde 500 e audita como não transitória", async () => {
    mocks.processWebhook.mockRejectedValue(
      new mocks.MercadoPagoError("requisição inválida", 400, "provider_error"),
    );

    const response = await POST(signedRequest({ type: "payment", dataId: "999" }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, reason: "falha_processamento" });
    expect(mocks.markWebhookEventProcessed).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payment.webhook_failed",
        metadata: expect.objectContaining({ transient: false, status: 400 }),
      }),
    );
  });

  it("falha ao registrar evento responde 500 sem chamar o processador", async () => {
    mocks.registerWebhookEvent.mockRejectedValue(new Error("banco indisponível"));

    const response = await POST(signedRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, reason: "falha_registro" });
    expect(mocks.processWebhook).not.toHaveBeenCalled();
  });
});
