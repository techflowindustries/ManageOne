import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rota do cron de conciliação.
 *
 * Além de auth/idempotência já cobertas em outros testes, aqui o foco é o
 * gate de ambiente: Preview nunca concilia, ambiente sem `billingReady` não
 * toca no banco/provedor e cada bloco só roda com a flag efetiva ligada.
 * Assinaturas simuladas `preview_sim_*` são ignoradas.
 */

const mocks = vi.hoisted(() => ({
  config: {
    CRON_SECRET: "cron-secret-de-teste-com-mais-de-24-caracteres",
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
  },
  audit: vi.fn(),
  processWebhook: vi.fn(),
  reconcileRecurringSubscription: vi.fn(),
  subscriptionFindMany: vi.fn(),
  cursorUpsert: vi.fn(),
  cursorUpdateMany: vi.fn(),
  paymentFindMany: vi.fn(),
  paymentUpdateMany: vi.fn(),
}));

vi.mock("@/lib/config", () => mocks.config);
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/payments/webhook-processor", () => ({ processWebhook: mocks.processWebhook }));
vi.mock("@/lib/payments/subscriptions", () => ({
  reconcileRecurringSubscription: mocks.reconcileRecurringSubscription,
}));
vi.mock("@/lib/db", () => ({
  db: {
    subscription: { findMany: mocks.subscriptionFindMany },
    paymentReconciliationCursor: {
      upsert: mocks.cursorUpsert,
      updateMany: mocks.cursorUpdateMany,
    },
    payment: { findMany: mocks.paymentFindMany, updateMany: mocks.paymentUpdateMany },
  },
}));

const { NextRequest } = await import("next/server");
const { GET } = await import("@/app/api/cron/payments/route");

const SECRET = "cron-secret-de-teste-com-mais-de-24-caracteres";

function cronRequest(secret: string | null = SECRET) {
  const headers = new Headers();
  if (secret !== null) headers.set("authorization", `Bearer ${secret}`);
  return new NextRequest("https://app.example/api/cron/payments", { headers });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.assign(mocks.config, {
    CRON_SECRET: SECRET,
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
  });
  mocks.audit.mockResolvedValue(undefined);
  mocks.subscriptionFindMany.mockResolvedValue([]);
  mocks.cursorUpsert.mockResolvedValue({ id: "pix", lastCreatedAt: null, lastPaymentId: null });
  mocks.cursorUpdateMany.mockResolvedValue({ count: 1 });
  mocks.paymentFindMany.mockResolvedValue([]);
  mocks.paymentUpdateMany.mockResolvedValue({ count: 0 });
  mocks.reconcileRecurringSubscription.mockResolvedValue({
    checked: 0,
    activated: 0,
    status: null,
  });
  mocks.processWebhook.mockResolvedValue("pedido_pending");
});

describe("cron: autenticação", () => {
  it("sem CRON_SECRET configurado responde 503 e não consulta o banco", async () => {
    mocks.config.CRON_SECRET = "";

    const response = await GET(cronRequest(SECRET));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, reason: "cron_nao_configurado" });
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
  });

  it("sem segredo ou com segredo errado responde 401 sem processar", async () => {
    for (const candidate of [null, "segredo-errado"]) {
      const response = await GET(cronRequest(candidate));
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ ok: false, reason: "nao_autorizado" });
    }
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("cron: gate de Preview e ambiente (R5)", () => {
  it("Preview nunca concilia: 200 skipped preview sem tocar no banco nem no provedor", async () => {
    mocks.config.IS_PREVIEW_DEPLOYMENT = true;
    mocks.config.MERCADOPAGO_BILLING_READY = true;

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      skipped: "preview",
      checkedAt: expect.any(String),
    });
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.cursorUpsert).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
    expect(mocks.reconcileRecurringSubscription).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("Preview com credencial de produção (billingReady=false) também não concilia", async () => {
    mocks.config.IS_PREVIEW_DEPLOYMENT = true;
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.config.MP_CARD_RECURRING_ENABLED = false;
    mocks.config.MP_PIX_ORDERS_ENABLED = false;

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, skipped: "preview" });
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
  });

  it("ambiente sem billingReady (env ausente/inválido) responde 503 sem consultar dados", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;

    const response = await GET(cronRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, reason: "integracao_indisponivel" });
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("com as duas flags efetivas desligadas responde skipped sem tocar no provedor", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = false;
    mocks.config.MP_PIX_ORDERS_ENABLED = false;

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, skipped: "integracao_desativada" });
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
  });
});

describe("cron: execução em ambiente apto", () => {
  it("processa recorrência e Pix, ignora assinatura simulada e audita o resumo", async () => {
    const real = {
      id: "sub_1",
      companyId: "company_1",
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
    };
    const simulated = {
      id: "sub_sim",
      companyId: "company_2",
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "preview_sim_sub_sim",
    };
    mocks.subscriptionFindMany.mockResolvedValue([real, simulated]);
    mocks.reconcileRecurringSubscription.mockResolvedValue({
      checked: 1,
      activated: 1,
      status: "authorized",
    });
    mocks.paymentFindMany.mockResolvedValue([
      {
        id: "pay_1",
        companyId: "company_1",
        providerOrderId: "ORD01ABC",
        pixExpiresAt: new Date(Date.now() + 10 * 60_000),
        status: "PENDENTE",
        createdAt: new Date(),
      },
    ]);
    mocks.processWebhook.mockResolvedValue("ativado");

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      ok: true,
      recurring: { checked: 1, activated: 1, errors: 0 },
      pix: { checked: 1, activated: 1, expired: 0, errors: 0 },
    });
    expect(mocks.reconcileRecurringSubscription).toHaveBeenCalledTimes(1);
    expect(mocks.reconcileRecurringSubscription).toHaveBeenCalledWith(real);
    expect(mocks.subscriptionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          NOT: { providerPreapprovalId: { startsWith: "preview_sim_" } },
        }),
      }),
    );
    expect(mocks.processWebhook).toHaveBeenCalledWith({ topic: "order", resourceId: "ORD01ABC" });
    expect(mocks.cursorUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payments.reconciliation_run",
        entity: "Payment",
        metadata: expect.objectContaining({
          recurring: { checked: 1, activated: 1, errors: 0 },
          pix: { checked: 1, activated: 1, expired: 0, errors: 0 },
          at: expect.any(String),
        }),
      }),
    );
  });

  it("só roda recorrência quando a flag do cartão está ligada e o Pix está desligado", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = false;

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(mocks.subscriptionFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.cursorUpsert).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
  });

  it("só roda Pix quando a flag do Pix está ligada e a recorrência está desligada", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = false;

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.reconcileRecurringSubscription).not.toHaveBeenCalled();
    expect(mocks.cursorUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.paymentFindMany).toHaveBeenCalledTimes(1);
  });

  it("marca como RECUSADO order Pix vencida há mais de 2h sem pagamento", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = false;
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    mocks.paymentFindMany.mockResolvedValue([
      {
        id: "pay_1",
        companyId: "company_1",
        providerOrderId: "ORD01ABC",
        pixExpiresAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        status: "PENDENTE",
        createdAt: old,
      },
    ]);
    mocks.processWebhook.mockResolvedValue("pedido_pending");
    mocks.paymentUpdateMany.mockResolvedValue({ count: 1 });

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      pix: { checked: 1, activated: 0, expired: 1, errors: 0 },
    });
    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "pay_1", companyId: "company_1", status: "PENDENTE" },
        data: expect.objectContaining({ status: "RECUSADO" }),
      }),
    );
  });

  it("marca como RECUSADO order vencida quando o provedor devolve status desconhecido", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = false;
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    mocks.paymentFindMany.mockResolvedValue([
      {
        id: "pay_1",
        companyId: "company_1",
        providerOrderId: "ORD01ABC",
        pixExpiresAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        status: "PENDENTE",
        createdAt: old,
      },
    ]);
    mocks.processWebhook.mockResolvedValue("pedido_unknown");
    mocks.paymentUpdateMany.mockResolvedValue({ count: 1 });

    const response = await GET(cronRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      pix: { checked: 1, activated: 0, expired: 1, errors: 0 },
    });
    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "pay_1", companyId: "company_1", status: "PENDENTE" },
        data: expect.objectContaining({ status: "RECUSADO" }),
      }),
    );
  });

  it("não expira order vencida em análise/estorno nem com resultado que exige conferência", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = false;
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    mocks.paymentFindMany.mockResolvedValue([
      {
        id: "pay_1",
        companyId: "company_1",
        providerOrderId: "ORD01ABC",
        pixExpiresAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        status: "PENDENTE",
        createdAt: old,
      },
    ]);

    for (const result of ["pedido_review", "ignorado_amount_mismatch", "pedido_desconhecido"]) {
      mocks.processWebhook.mockResolvedValue(result);
      const response = await GET(cronRequest());
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        pix: { checked: 1, activated: 0, expired: 0, errors: 0 },
      });
    }
    expect(mocks.paymentUpdateMany).not.toHaveBeenCalled();
  });
});
