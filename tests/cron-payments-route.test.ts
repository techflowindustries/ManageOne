import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  config: {
    CRON_SECRET: "segredo-cron-teste" as string,
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: true,
    MP_PIX_ORDERS_ENABLED: true,
  },
  subscriptionFindMany: vi.fn(),
  cursorUpsert: vi.fn(),
  cursorUpdateMany: vi.fn(),
  paymentFindMany: vi.fn(),
  paymentUpdateMany: vi.fn(),
  reconcileRecurringSubscription: vi.fn(),
  processWebhook: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/config", () => mocks.config);
vi.mock("@/lib/db", () => ({
  db: {
    subscription: { findMany: mocks.subscriptionFindMany },
    paymentReconciliationCursor: {
      upsert: mocks.cursorUpsert,
      updateMany: mocks.cursorUpdateMany,
    },
    payment: {
      findMany: mocks.paymentFindMany,
      updateMany: mocks.paymentUpdateMany,
    },
  },
}));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/payments/subscriptions", () => ({
  reconcileRecurringSubscription: mocks.reconcileRecurringSubscription,
}));
vi.mock("@/lib/payments/webhook-processor", () => ({
  processWebhook: mocks.processWebhook,
}));

const { GET } = await import("@/app/api/cron/payments/route");

const SECRET = "segredo-cron-teste";
const CURSOR_DATE = new Date("2026-12-15T00:00:00.000Z");

function request(headers: Record<string, string> = {}) {
  return { headers: new Headers(headers) } as unknown as NextRequest;
}

function authorized() {
  return request({ authorization: `Bearer ${SECRET}` });
}

function payment(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_1",
    companyId: "company_1",
    providerOrderId: "ORD-1",
    pixExpiresAt: null,
    status: "PENDENTE",
    createdAt: new Date("2026-12-15T12:00:00.000Z"),
    ...overrides,
  };
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.CRON_SECRET = SECRET;
  mocks.subscriptionFindMany.mockResolvedValue([]);
  mocks.cursorUpsert.mockResolvedValue({ lastCreatedAt: null, lastPaymentId: null });
  mocks.paymentFindMany.mockResolvedValue([]);
  mocks.cursorUpdateMany.mockResolvedValue({ count: 1 });
  mocks.paymentUpdateMany.mockResolvedValue({ count: 1 });
  mocks.reconcileRecurringSubscription.mockResolvedValue({
    checked: 0,
    activated: 0,
    status: "authorized",
  });
  mocks.processWebhook.mockResolvedValue("ja_confirmado");
  mocks.audit.mockResolvedValue(undefined);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe("GET /api/cron/payments — autenticação fail-closed", () => {
  it("sem CRON_SECRET responde 503 e não toca no banco, no provedor nem na auditoria", async () => {
    mocks.config.CRON_SECRET = "";
    const res = await GET(authorized());

    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    await expect(res.json()).resolves.toEqual({ ok: false, reason: "cron_nao_configurado" });

    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.cursorUpsert).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
    expect(mocks.processWebhook).not.toHaveBeenCalled();
    expect(mocks.reconcileRecurringSubscription).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each([
    ["sem credencial", {}],
    ["Bearer errado", { authorization: "Bearer errado" }],
    ["Bearer com segredo maior", { authorization: `Bearer ${SECRET}-extra` }],
    ["Bearer vazio", { authorization: "Bearer    " }],
    ["esquema diferente", { authorization: `Basic ${SECRET}` }],
    ["x-cron-secret errado", { "x-cron-secret": "errado" }],
  ])("rejeita %s com 401 sem efeitos colaterais", async (_label, headers) => {
    const res = await GET(request(headers));

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ ok: false, reason: "nao_autorizado" });

    expect(mocks.subscriptionFindMany).not.toHaveBeenCalled();
    expect(mocks.cursorUpsert).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("aceita Bearer (inclusive com esquema em minúsculas) e x-cron-secret sem imprimir o segredo", async () => {
    const viaBearer = await GET(request({ authorization: `Bearer ${SECRET}` }));
    const viaLowercase = await GET(request({ authorization: `bearer ${SECRET}` }));
    const viaDirect = await GET(request({ "x-cron-secret": SECRET }));

    for (const res of [viaBearer, viaLowercase, viaDirect]) {
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(JSON.stringify(body)).not.toContain(SECRET);
    }
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe("GET /api/cron/payments — recorrência", () => {
  it("busca até 50 assinaturas recorrentes, soma ativações e continua após falha", async () => {
    const subs = [
      { id: "sub_1", billingMode: "CARD_RECURRING" },
      { id: "sub_2", billingMode: "CARD_RECURRING" },
    ];
    mocks.subscriptionFindMany.mockResolvedValue(subs);
    mocks.reconcileRecurringSubscription
      .mockResolvedValueOnce({ checked: 4, activated: 2, status: "authorized" })
      .mockRejectedValueOnce(new Error("falha provedor"));

    const res = await GET(authorized());

    expect(res.status).toBe(200);
    expect(mocks.subscriptionFindMany).toHaveBeenCalledWith({
      where: {
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: { not: null },
        NOT: { providerPreapprovalId: { startsWith: "preview_sim_" } },
      },
      orderBy: { updatedAt: "asc" },
      take: 50,
    });
    expect(mocks.reconcileRecurringSubscription).toHaveBeenCalledTimes(2);
    expect(mocks.reconcileRecurringSubscription).toHaveBeenNthCalledWith(1, subs[0]);
    expect(mocks.reconcileRecurringSubscription).toHaveBeenNthCalledWith(2, subs[1]);

    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.recurring).toEqual({ checked: 2, activated: 2, errors: 1 });
    expect(errorSpy).toHaveBeenCalledWith(
      "[cron/payments] falha na recorrência",
      "sub_2",
      "falha provedor",
    );
    for (const args of errorSpy.mock.calls) {
      expect(args.join(" ")).not.toContain(SECRET);
    }

    expect(mocks.audit).toHaveBeenCalledTimes(1);
    const auditArg = mocks.audit.mock.calls[0][0];
    expect(auditArg).toMatchObject({
      companyId: null,
      action: "payments.reconciliation_run",
      entity: "Payment",
      entityId: null,
      metadata: { recurring: { checked: 2, activated: 2, errors: 1 } },
    });
    expect(typeof auditArg.metadata.at).toBe("string");
  });

  it("falha numa recorrência não interrompe o ciclo Pix", async () => {
    mocks.subscriptionFindMany.mockResolvedValue([{ id: "sub_1" }]);
    mocks.reconcileRecurringSubscription.mockRejectedValue(new Error("timeout"));

    const res = await GET(authorized());

    expect(res.status).toBe(200);
    expect(mocks.cursorUpsert).toHaveBeenCalledWith({
      where: { id: "pix" },
      create: { id: "pix" },
      update: {},
    });
    expect(mocks.paymentFindMany).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/cron/payments — fila Pix", () => {
  it("conta ativação, expira Pix pendente e não expira order dentro da carência de 2h", async () => {
    const expiredAt = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const recentAt = new Date(Date.now() - 1 * 60 * 60 * 1000);
    mocks.paymentFindMany.mockResolvedValue([
      payment({ id: "pay_paid", providerOrderId: "ORD-PAID", pixExpiresAt: expiredAt }),
      payment({ id: "pay_exp", providerOrderId: "ORD-EXP", pixExpiresAt: expiredAt }),
      payment({ id: "pay_recent", providerOrderId: "ORD-RECENT", pixExpiresAt: recentAt }),
    ]);
    mocks.processWebhook
      .mockResolvedValueOnce("ativado")
      .mockResolvedValueOnce("pedido_pending")
      .mockResolvedValueOnce("pedido_pending");

    const res = await GET(authorized());
    const body = await res.json();

    expect(body.pix).toEqual({ checked: 3, activated: 1, expired: 1, errors: 0 });
    expect(mocks.processWebhook).toHaveBeenNthCalledWith(1, {
      topic: "order",
      resourceId: "ORD-PAID",
    });
    expect(mocks.processWebhook).toHaveBeenCalledTimes(3);
    expect(mocks.paymentUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith({
      where: { id: "pay_exp", companyId: "company_1", status: "PENDENTE" },
      data: { status: "RECUSADO", notes: "Cobrança Pix expirada sem pagamento." },
    });
  });

  it("não conta expiração quando o compare-and-set do pagamento não atualiza linha (já processado)", async () => {
    mocks.paymentFindMany.mockResolvedValue([
      payment({ pixExpiresAt: new Date(Date.now() - 3 * 60 * 60 * 1000) }),
    ]);
    mocks.processWebhook.mockResolvedValue("pedido_pending");
    mocks.paymentUpdateMany.mockResolvedValue({ count: 0 });

    const res = await GET(authorized());
    const body = await res.json();

    expect(body.pix).toEqual({ checked: 1, activated: 0, expired: 0, errors: 0 });
    expect(mocks.paymentUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("não marca RECUSADO quando a order não tem pixExpiresAt ou o resultado não é pending", async () => {
    mocks.paymentFindMany.mockResolvedValue([
      payment({ id: "pay_no_expiry", providerOrderId: "ORD-1", pixExpiresAt: null }),
      payment({
        id: "pay_rejected",
        providerOrderId: "ORD-2",
        pixExpiresAt: new Date(Date.now() - 5 * 60 * 60 * 1000),
      }),
    ]);
    mocks.processWebhook.mockResolvedValueOnce("pedido_pending").mockResolvedValueOnce("ja_confirmado");

    const res = await GET(authorized());
    const body = await res.json();

    expect(body.pix).toEqual({ checked: 2, activated: 0, expired: 0, errors: 0 });
    expect(mocks.paymentUpdateMany).not.toHaveBeenCalled();
  });

  it("falha em uma order incrementa errors, registra log e continua processando as demais", async () => {
    mocks.paymentFindMany.mockResolvedValue([
      payment({ id: "pay_1", providerOrderId: "ORD-1" }),
      payment({ id: "pay_2", providerOrderId: "ORD-2" }),
    ]);
    mocks.processWebhook
      .mockRejectedValueOnce(new Error("provedor indisponível"))
      .mockResolvedValueOnce("ativado");

    const res = await GET(authorized());
    const body = await res.json();

    expect(body.pix).toEqual({ checked: 2, activated: 1, expired: 0, errors: 1 });
    expect(errorSpy).toHaveBeenCalledWith(
      "[cron/payments] falha na order",
      "ORD-1",
      "provedor indisponível",
    );
  });

  it("idempotência: pagamentos já confirmados não disparam update nem ativação duplicada", async () => {
    mocks.paymentFindMany.mockResolvedValue([
      payment({ id: "pay_1", providerOrderId: "ORD-1" }),
      payment({ id: "pay_2", providerOrderId: "ORD-2" }),
    ]);
    mocks.processWebhook.mockResolvedValue("ja_confirmado");

    const res = await GET(authorized());
    const body = await res.json();

    expect(body.pix).toEqual({ checked: 2, activated: 0, expired: 0, errors: 0 });
    expect(mocks.paymentUpdateMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/cron/payments — cursor persistente e concorrência", () => {
  it("usa o cursor como keyset na busca e faz compare-and-set ao avançar lote cheio", async () => {
    const cursor = { lastCreatedAt: CURSOR_DATE, lastPaymentId: "pay_0" };
    mocks.cursorUpsert.mockResolvedValue(cursor);
    const batch = Array.from({ length: 50 }, (_, index) =>
      payment({
        id: `pay_${index + 1}`,
        providerOrderId: `ORD-${index + 1}`,
        createdAt: new Date(CURSOR_DATE.getTime() + (index + 1) * 1000),
      }),
    );
    mocks.paymentFindMany.mockResolvedValue(batch);
    mocks.processWebhook.mockResolvedValue("ja_confirmado");

    const res = await GET(authorized());
    expect(res.status).toBe(200);

    const findArgs = mocks.paymentFindMany.mock.calls[0][0];
    expect(findArgs.take).toBe(50);
    expect(findArgs.orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);
    expect(findArgs.where.AND[0]).toMatchObject({
      provider: "mercadopago",
      providerOrderId: { not: null },
    });
    expect(findArgs.where.AND[0].OR[0]).toEqual({ status: "PENDENTE" });
    expect(findArgs.where.AND[0].OR[1].status).toBe("RECUSADO");
    expect(findArgs.where.AND[0].OR[1].createdAt.gte).toBeInstanceOf(Date);
    expect(findArgs.where.AND[1]).toEqual({
      OR: [
        { createdAt: { gt: CURSOR_DATE } },
        { createdAt: CURSOR_DATE, id: { gt: "pay_0" } },
      ],
    });

    const last = batch[batch.length - 1];
    expect(mocks.cursorUpdateMany).toHaveBeenCalledWith({
      where: { id: "pix", lastCreatedAt: CURSOR_DATE, lastPaymentId: "pay_0" },
      data: { lastCreatedAt: last.createdAt, lastPaymentId: "pay_50" },
    });
  });

  it("lote curto zera o cursor para revisitar falhas transitórias no próximo ciclo", async () => {
    mocks.cursorUpsert.mockResolvedValue({ lastCreatedAt: CURSOR_DATE, lastPaymentId: "pay_0" });
    mocks.paymentFindMany.mockResolvedValue([payment()]);

    const res = await GET(authorized());
    expect(res.status).toBe(200);

    expect(mocks.cursorUpdateMany).toHaveBeenCalledWith({
      where: { id: "pix", lastCreatedAt: CURSOR_DATE, lastPaymentId: "pay_0" },
      data: { lastCreatedAt: null, lastPaymentId: null },
    });
  });

  it("concorrência: se outra execução já avançou o cursor (count 0), não sobrescreve e não falha", async () => {
    mocks.cursorUpsert.mockResolvedValue({ lastCreatedAt: CURSOR_DATE, lastPaymentId: "pay_0" });
    mocks.paymentFindMany.mockResolvedValue([payment()]);
    mocks.cursorUpdateMany.mockResolvedValue({ count: 0 });

    const res = await GET(authorized());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(mocks.cursorUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.cursorUpdateMany.mock.calls[0][0].where).toEqual({
      id: "pix",
      lastCreatedAt: CURSOR_DATE,
      lastPaymentId: "pay_0",
    });
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });

  it("reexecução: cada chamada bem-sucedida grava auditoria com o resumo do ciclo", async () => {
    await GET(authorized());
    await GET(authorized());

    expect(mocks.audit).toHaveBeenCalledTimes(2);
    expect(mocks.cursorUpsert).toHaveBeenCalledTimes(2);
    expect(mocks.cursorUpdateMany).toHaveBeenCalledTimes(2);
  });
});
