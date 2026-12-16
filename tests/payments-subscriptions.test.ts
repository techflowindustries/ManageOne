import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Ciclo de vida da assinatura recorrente, com o provedor e o banco simulados.
 *
 * O foco é o que **não** pode acontecer: liberar acesso sem pagamento
 * aprovado, cobrar duas vezes a mesma mensalidade, cancelar apagando um
 * período já pago ou confiar em `authorized_payment = processed`.
 */

const mocks = vi.hoisted(() => ({
  config: {
    APP_URL: "https://app.example",
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_BILLING_READY: true,
    MERCADOPAGO_WEBHOOK_URL: "https://app.example/api/webhooks/mercadopago",
    MP_PREAPPROVAL_NOTIFICATION_URL_ENABLED: false,
    PLAN_NAME: "ManageOne Completo",
    MERCADOPAGO_ACCESS_TOKEN: "APP_USR-test-token",
    MERCADOPAGO_API_BASE: "https://api.mercadopago.test",
    MERCADOPAGO_TIMEOUT_MS: 5000,
  },
  subscriptionFindUnique: vi.fn(),
  subscriptionUpdate: vi.fn(),
  subscriptionUpdateMany: vi.fn(),
  paymentFindUnique: vi.fn(),
  paymentCreate: vi.fn(),
  paymentUpdateMany: vi.fn(),
  auditCreate: vi.fn(),
  createPreapproval: vi.fn(),
  getPreapproval: vi.fn(),
  updatePreapprovalStatus: vi.fn(),
  getAuthorizedPayment: vi.fn(),
  searchAuthorizedPayments: vi.fn(),
  searchPreapprovals: vi.fn(),
  getPayment: vi.fn(),
  activatePayment: vi.fn(),
  updatePaymentProviderState: vi.fn(),
}));

vi.mock("@/lib/config", () => mocks.config);

vi.mock("@/lib/db", () => ({
  db: {
    subscription: {
      findUnique: mocks.subscriptionFindUnique,
      update: mocks.subscriptionUpdate,
      updateMany: mocks.subscriptionUpdateMany,
    },
    payment: {
      findUnique: mocks.paymentFindUnique,
      create: mocks.paymentCreate,
      updateMany: mocks.paymentUpdateMany,
    },
    auditLog: { create: mocks.auditCreate },
  },
}));

vi.mock("@/lib/payments/mercadopago/preapprovals", () => ({
  createPreapproval: mocks.createPreapproval,
  getPreapproval: mocks.getPreapproval,
  updatePreapprovalStatus: mocks.updatePreapprovalStatus,
  getAuthorizedPayment: mocks.getAuthorizedPayment,
  searchAuthorizedPayments: mocks.searchAuthorizedPayments,
  searchPreapprovals: mocks.searchPreapprovals,
}));

vi.mock("@/lib/payments/mercadopago/payments", () => ({
  getPayment: mocks.getPayment,
}));

vi.mock("@/lib/payments/activate", () => ({
  activatePayment: mocks.activatePayment,
  updatePaymentProviderState: mocks.updatePaymentProviderState,
}));

const {
  applyAuthorizedPayment,
  cancelNonRecurringSubscription,
  cancelRecurringSubscription,
  reconcileRecurringSubscription,
  startRecurringSubscription,
  syncPreapproval,
} = await import("@/lib/payments/subscriptions");

const NOW = new Date("2026-12-13T12:00:00.000Z");
const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

function subscriptionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    companyId: "company_1",
    amountCents: 4990,
    status: "ATIVA",
    billingMode: "PIX_MANUAL",
    providerPreapprovalId: null,
    providerStatus: null,
    cardBrand: null,
    cardLast4: null,
    nextChargeAt: null,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: inDays(20),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(mocks.config, {
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_BILLING_READY: true,
  });
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.auditCreate.mockResolvedValue({});
  mocks.subscriptionUpdate.mockResolvedValue({});
  mocks.subscriptionUpdateMany.mockResolvedValue({ count: 1 });
  mocks.searchPreapprovals.mockResolvedValue([]);
  mocks.updatePreapprovalStatus.mockResolvedValue({ id: "pre_1", status: "cancelled" });
});

describe("startRecurringSubscription", () => {
  it("bloqueia uma segunda recorrência enquanto a primeira está autorizada", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-123456",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(false);
    expect(mocks.createPreapproval).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
  });

  it("cria a assinatura no provedor e guarda apenas bandeira e últimos 4 dígitos", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.createPreapproval.mockResolvedValue({
      id: "pre_new",
      status: "authorized",
      nextPaymentDate: "2026-12-20T00:00:00.000Z",
      paymentMethodId: "visa",
    });

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-123456",
      cardBrand: "visa",
      cardLast4: "•••• 4242",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.createPreapproval).toHaveBeenCalledWith(
      expect.objectContaining({
        externalReference: "company_1",
        payerEmail: "cliente@exemplo.com",
        cardTokenId: "token-123456",
        amountCents: 4990,
      }),
    );

    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.data).toMatchObject({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_new",
      providerStatus: "authorized",
      cardLast4: "4242",
      cancelAtPeriodEnd: false,
    });
    // Nada de PAN, CVV ou token de cartão é persistido.
    expect(JSON.stringify(update.data)).not.toContain("token-123456");
  });

  it("adota uma assinatura autorizada órfã em vez de criar uma segunda", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.searchPreapprovals.mockResolvedValue([
      {
        id: "pre_orphan",
        status: "authorized",
        nextPaymentDate: "2026-12-20T00:00:00.000Z",
        paymentMethodId: "visa",
      },
    ]);

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-novo",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.createPreapproval).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ providerPreapprovalId: "pre_orphan", billingMode: "CARD_RECURRING" }),
      }),
    );
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "subscription.card_recurring_recovered" }),
      }),
    );
  });

  it("encerra assinaturas vivas duplicadas e mantém apenas uma", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.searchPreapprovals.mockResolvedValue([
      { id: "pre_a", status: "authorized", nextPaymentDate: null },
      { id: "pre_b", status: "authorized", nextPaymentDate: null },
      { id: "pre_c", status: "pending", nextPaymentDate: null },
    ]);

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-novo",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.createPreapproval).not.toHaveBeenCalled();
    expect(mocks.updatePreapprovalStatus).toHaveBeenCalledWith("pre_b", "cancelled");
    expect(mocks.updatePreapprovalStatus).toHaveBeenCalledWith("pre_c", "cancelled");
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalledWith("pre_a", "cancelled");
  });

  it("cancela no provedor a preapproval que perdeu a reivindicação local", async () => {
    mocks.subscriptionFindUnique
      .mockResolvedValueOnce(subscriptionRow())
      .mockResolvedValueOnce({ providerPreapprovalId: "pre_other" });
    mocks.subscriptionUpdateMany.mockResolvedValue({ count: 0 });
    mocks.createPreapproval.mockResolvedValue({
      id: "pre_new",
      status: "authorized",
      nextPaymentDate: null,
    });

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-novo",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(false);
    expect(mocks.updatePreapprovalStatus).toHaveBeenCalledWith("pre_new", "cancelled");
  });

  it("não cria nada quando não consegue verificar o provedor", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.searchPreapprovals.mockRejectedValue(new Error("timeout"));

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-novo",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(false);
    expect(mocks.createPreapproval).not.toHaveBeenCalled();
  });
});

describe("cancelRecurringSubscription", () => {
  it("preserva o acesso até o fim do período pago", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
        currentPeriodEnd: inDays(15),
      }),
    );

    const result = await cancelRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.updatePreapprovalStatus).toHaveBeenCalledWith("pre_1", "cancelled");

    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.where).toMatchObject({
      id: "sub_1",
      companyId: "company_1",
      providerPreapprovalId: "pre_1",
      currentPeriodEnd: inDays(15),
    });
    expect(update.data).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
      nextChargeAt: null,
    });
    expect(update.data.status).toBeUndefined();
    expect(update.data.cancelledAt).toEqual(NOW);
  });

  it("não marca CANCELADA quando um pagamento renova o período durante o cancelamento", async () => {
    const stale = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
      currentPeriodEnd: inDays(-3),
    });
    const renewed = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
      currentPeriodEnd: inDays(30),
    });
    mocks.subscriptionFindUnique
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(renewed);
    mocks.subscriptionUpdateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    const result = await cancelRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.updatePreapprovalStatus).toHaveBeenCalledWith("pre_1", "cancelled");
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledTimes(2);
    const retry = mocks.subscriptionUpdateMany.mock.calls[1][0];
    expect(retry.where).toMatchObject({
      id: "sub_1",
      providerPreapprovalId: "pre_1",
      currentPeriodEnd: inDays(30),
    });
    expect(retry.data).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
    });
    expect(retry.data.status).toBeUndefined();
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "subscription.card_recurring_cancelled",
          metadata: expect.objectContaining({ keepAccessUntil: inDays(30).toISOString() }),
        }),
      }),
    );
  });

  it("não sobrescreve alteração concorrente que persiste após a releitura", async () => {
    const row = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
      currentPeriodEnd: inDays(15),
    });
    mocks.subscriptionFindUnique.mockResolvedValue(row);
    mocks.subscriptionUpdateMany.mockResolvedValue({ count: 0 });

    const result = await cancelRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result).toEqual({
      ok: false,
      reason: "A assinatura foi alterada por outra operação. Atualize a página.",
    });
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });

  it("encerra a assinatura na hora quando o período já venceu", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
        currentPeriodEnd: inDays(-3),
      }),
    );

    await cancelRecurringSubscription({ companyId: "company_1", actorUserId: "user_1" });

    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.data).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: false,
      status: "CANCELADA",
    });
    expect(update.data.cancelledAt).toBeInstanceOf(Date);
  });

  it("não chama o provedor de novo quando já está cancelada", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "cancelled",
        cancelAtPeriodEnd: true,
      }),
    );

    const result = await cancelRecurringSubscription({ companyId: "company_1", actorUserId: null });

    expect(result.ok).toBe(true);
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalled();
  });

  it("recusa cancelar quem nunca teve recorrência", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());

    const result = await cancelRecurringSubscription({ companyId: "company_1", actorUserId: null });

    expect(result.ok).toBe(false);
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalled();
  });

  it("não chama o provedor nem altera o banco quando o ambiente não está apto (R5)", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );

    const result = await cancelRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(false);
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
  });

  it("cancela localmente assinatura simulada do Preview sem chamar o provedor (R7)", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "preview_sim_sub_1",
        providerStatus: "authorized",
        currentPeriodEnd: inDays(15),
      }),
    );

    const result = await cancelRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(true);
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "subscription.preview_simulation_cancelled",
        }),
      }),
    );
  });
});

describe("cancelNonRecurringSubscription (Pix/legado)", () => {
  it("cancela a assinatura Pix mantendo o acesso até o fim do período pago", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "PIX_MANUAL",
        providerPreapprovalId: null,
        status: "ATIVA",
        currentPeriodEnd: inDays(15),
        cancelAtPeriodEnd: false,
      }),
    );

    const result = await cancelNonRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result).toMatchObject({
      ok: true,
      alreadyCancelled: false,
      status: "ATIVA",
      cancelAtPeriodEnd: true,
      keepAccessUntil: inDays(15),
    });
    // Não existe preapproval: nada é chamado no provedor.
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalled();

    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledTimes(1);
    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.where).toMatchObject({
      id: "sub_1",
      companyId: "company_1",
      providerPreapprovalId: null,
      cancelAtPeriodEnd: false,
      status: { not: "CANCELADA" },
    });
    expect(update.data).toMatchObject({
      cancelAtPeriodEnd: true,
      nextChargeAt: null,
      cancelledAt: NOW,
    });
    expect(update.data.status).toBeUndefined();

    // Histórico financeiro preservado: nenhuma operação em Payment.
    expect(mocks.paymentFindUnique).not.toHaveBeenCalled();
    expect(mocks.paymentCreate).not.toHaveBeenCalled();
    expect(mocks.paymentUpdateMany).not.toHaveBeenCalled();

    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: "company_1",
          actorUserId: "user_1",
          action: "subscription.pix_cancelled",
          entity: "Subscription",
          entityId: "sub_1",
        }),
      }),
    );
  });

  it("encerra na hora quando o período já venceu", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "PIX_MANUAL",
        providerPreapprovalId: null,
        status: "VENCIDA",
        currentPeriodEnd: inDays(-3),
        cancelAtPeriodEnd: false,
      }),
    );

    const result = await cancelNonRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result).toMatchObject({
      ok: true,
      alreadyCancelled: false,
      status: "CANCELADA",
      cancelAtPeriodEnd: false,
      keepAccessUntil: null,
    });
    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.data).toMatchObject({
      status: "CANCELADA",
      cancelAtPeriodEnd: false,
      cancelledAt: NOW,
    });
  });

  it("é idempotente quando a assinatura já está cancelada", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        providerPreapprovalId: null,
        status: "ATIVA",
        currentPeriodEnd: inDays(10),
        cancelAtPeriodEnd: true,
        cancelledAt: inDays(-1),
      }),
    );

    const result = await cancelNonRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result).toMatchObject({
      ok: true,
      alreadyCancelled: true,
      cancelAtPeriodEnd: true,
      keepAccessUntil: inDays(10),
    });
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });

  it("recusa uma assinatura recorrente no fluxo legado", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );

    const result = await cancelNonRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    expect(result).toEqual({
      ok: false,
      reason: "Esta empresa possui cobrança recorrente; use o cancelamento da recorrência.",
    });
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
    expect(mocks.updatePreapprovalStatus).not.toHaveBeenCalled();
  });

  it("registra auditoria administrativa e não sobrescreve alteração concorrente", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ providerPreapprovalId: null, currentPeriodEnd: inDays(10) }),
    );

    await cancelNonRecurringSubscription({
      companyId: "company_1",
      actorUserId: "admin_1",
      byAdmin: true,
    });
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorUserId: "admin_1",
          action: "subscription.pix_cancelled_by_admin",
        }),
      }),
    );

    vi.clearAllMocks();
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ providerPreapprovalId: null, currentPeriodEnd: inDays(10) }),
    );
    mocks.subscriptionUpdateMany.mockResolvedValue({ count: 0 });

    const raced = await cancelNonRecurringSubscription({
      companyId: "company_1",
      actorUserId: "user_1",
    });
    expect(raced).toEqual({
      ok: false,
      reason: "A assinatura foi alterada por outra operação. Atualize a página.",
    });
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });
});

describe("applyAuthorizedPayment", () => {
  const recurring = subscriptionRow({
    billingMode: "CARD_RECURRING",
    providerPreapprovalId: "pre_1",
    providerStatus: "authorized",
  }) as never;

  it("ignora cobrança de outra assinatura", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "outra_pre",
      paymentId: "999",
      status: "processed",
    });

    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result).toEqual({ applied: false, reason: "assinatura_divergente" });
    expect(mocks.getPayment).not.toHaveBeenCalled();
  });

  it("não libera sem pagamento associado à cobrança", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: null,
      status: "processed",
    });

    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result).toEqual({ applied: false, reason: "sem_pagamento" });
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("`authorized_payment.processed` não basta: cobrança não aplicada fica de fora", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: "999",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "999",
      status: "approved",
      statusDetail: "accredited",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: "2026-12-13T11:00:00.000Z",
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });
    mocks.paymentCreate.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });

    // A assinatura não está mais autorizada: nada de reativar por um aviso antigo.
    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "cancelled",
    });

    expect(result).toEqual({ applied: false, reason: "preapproval_inactive" });
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("cobra recusada marca o pagamento sem liberar acesso", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: "999",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "999",
      status: "rejected",
      statusDetail: "cc_rejected_insufficient_amount",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: null,
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });

    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result.applied).toBe(false);
    expect(mocks.activatePayment).not.toHaveBeenCalled();
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: "pay_1",
        providerStatus: "rejected",
        markRejected: true,
      }),
    );
  });

  it("estorno de cobrança confirmada é registrado sem apagar o pagamento", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: "999",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "999",
      status: "refunded",
      statusDetail: "refunded",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: "2026-12-13T11:00:00.000Z",
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "CONFIRMADO",
    });

    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result.applied).toBe(false);
    expect(mocks.activatePayment).not.toHaveBeenCalled();
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: "pay_1",
        providerStatus: "refunded",
        markRejected: false,
      }),
    );
  });

  it("ativa apenas com pagamento aprovado, valor exato e moeda BRL", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: "999",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "999",
      status: "approved",
      statusDetail: "accredited",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: "2026-12-13T11:00:00.000Z",
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });
    mocks.activatePayment.mockResolvedValue({ activated: true, periodEnd: inDays(30) });

    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result).toEqual({ applied: true, activated: true, reason: "ativado" });
    expect(mocks.activatePayment).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: "company_1",
        paymentId: "pay_1",
        amountCents: 4990,
        method: "CARTAO",
        providerPaymentId: "999",
        providerStatus: "approved",
        source: "webhook",
        reviveRejected: true,
        preserveCancellationAt: true,
      }),
    );
  });

  it("preserva o horário de cancelamento ao honrar pagamento aprovado antes dele", async () => {
    const cancelledSubscription = {
      ...subscriptionRow({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "cancelled",
        cancelledAt: new Date("2026-12-13T12:00:00.000Z"),
      }),
    } as never;
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_old",
      preapprovalId: "pre_1",
      paymentId: "998",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "998",
      status: "approved",
      statusDetail: "accredited",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: "2026-12-13T11:00:00.000Z",
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_old",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });
    mocks.activatePayment.mockResolvedValue({ activated: true, periodEnd: inDays(30) });

    const result = await applyAuthorizedPayment({
      subscription: cancelledSubscription,
      authorizedPaymentId: "ap_old",
      preapprovalStatus: "cancelled",
    });

    expect(result).toEqual({ applied: true, activated: true, reason: "ativado" });
    expect(mocks.activatePayment).toHaveBeenCalledWith(
      expect.objectContaining({ preserveCancellationAt: true }),
    );
  });

  it("valor diferente do plano não libera acesso", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: "999",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "999",
      status: "approved",
      statusDetail: "accredited",
      externalReference: "company_1",
      amountCents: 1,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: "2026-12-13T11:00:00.000Z",
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });

    const result = await applyAuthorizedPayment({
      subscription: recurring,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result.applied).toBe(false);
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });
});

describe("reconcileRecurringSubscription", () => {
  it("não consulta o provedor para quem está no Pix manual", async () => {
    const result = await reconcileRecurringSubscription(subscriptionRow() as never);

    expect(result).toEqual({ checked: 0, activated: 0, status: null });
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
  });

  it("recupera uma cobrança que o webhook perdeu", async () => {
    const recurring = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
    });

    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "authorized",
      nextPaymentDate: "2027-01-13T00:00:00.000Z",
    });
    mocks.subscriptionFindUnique.mockResolvedValue({ ...recurring });
    mocks.searchAuthorizedPayments.mockResolvedValue([
      { id: "ap_1", status: "processed", preapprovalId: "pre_1", paymentId: "999" },
    ]);
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      preapprovalId: "pre_1",
      paymentId: "999",
      status: "processed",
    });
    mocks.getPayment.mockResolvedValue({
      id: "999",
      status: "approved",
      statusDetail: "accredited",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      paymentMethodId: "visa",
      dateApproved: "2026-12-13T11:00:00.000Z",
      installments: 1,
    });
    mocks.paymentFindUnique.mockResolvedValue({
      id: "pay_1",
      companyId: "company_1",
      subscriptionId: "sub_1",
      amountCents: 4990,
      status: "PENDENTE",
    });
    mocks.activatePayment.mockResolvedValue({ activated: true, periodEnd: inDays(30) });

    const result = await reconcileRecurringSubscription(recurring as never);

    expect(result.checked).toBe(1);
    expect(result.activated).toBe(1);
    expect(result.status).toBe("authorized");
  });

  it("não consulta o provedor quando o ambiente não está apto (R5)", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    const recurring = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
    });

    const result = await reconcileRecurringSubscription(recurring as never);

    expect(result).toEqual({ checked: 0, activated: 0, status: null });
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.searchAuthorizedPayments).not.toHaveBeenCalled();
  });

  it("ignora assinatura simulada do Preview sem chamar o provedor (R7)", async () => {
    const simulated = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "preview_sim_sub_1",
      providerStatus: "authorized",
    });

    const result = await reconcileRecurringSubscription(simulated as never);

    expect(result).toEqual({ checked: 0, activated: 0, status: "authorized" });
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.searchAuthorizedPayments).not.toHaveBeenCalled();
  });
});

describe("R5/R7: start, sync e apply não tocam no provedor indevidamente", () => {
  it("start não busca nem cria preapproval quando o ambiente não está apto", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());

    const result = await startRecurringSubscription({
      companyId: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "token-123456",
      actorUserId: "user_1",
    });

    expect(result.ok).toBe(false);
    expect(mocks.searchPreapprovals).not.toHaveBeenCalled();
    expect(mocks.createPreapproval).not.toHaveBeenCalled();
  });

  it("sync de assinatura simulada devolve o espelho local sem chamar o provedor", async () => {
    const nextChargeAt = inDays(30);
    const simulated = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "preview_sim_sub_1",
      providerStatus: "authorized",
      nextChargeAt,
    });

    const result = await syncPreapproval(simulated as never);

    expect(result).toEqual({ status: "authorized", nextChargeAt, simulated: true });
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
  });

  it("sync não marca CANCELADA se o período foi renovado durante a consulta ao provedor", async () => {
    const stale = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
      currentPeriodEnd: inDays(-3),
    });
    const renewed = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
      currentPeriodEnd: inDays(30),
    });
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "cancelled",
      nextPaymentDate: null,
    });
    mocks.subscriptionFindUnique.mockResolvedValue(renewed);
    mocks.subscriptionUpdateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    const result = await syncPreapproval(stale as never);

    expect(result).toEqual({ status: "cancelled", nextChargeAt: null });
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledTimes(2);
    const retry = mocks.subscriptionUpdateMany.mock.calls[1][0];
    expect(retry.where).toMatchObject({
      id: "sub_1",
      providerPreapprovalId: "pre_1",
      currentPeriodEnd: inDays(30),
    });
    expect(retry.data).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
    });
    expect(retry.data.status).toBeUndefined();
  });

  it("sync de recorrência real é bloqueado quando o ambiente não está apto", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    const recurring = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "pre_1",
      providerStatus: "authorized",
    });

    await expect(syncPreapproval(recurring as never)).rejects.toMatchObject({
      code: "not_configured",
    });
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
  });

  it("applyAuthorizedPayment ignora vínculo simulado antes de consultar o provedor", async () => {
    const simulated = subscriptionRow({
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: "preview_sim_sub_1",
      providerStatus: "authorized",
    });

    const result = await applyAuthorizedPayment({
      subscription: simulated as never,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });

    expect(result).toEqual({ applied: false, reason: "preview_simulation" });
    expect(mocks.getAuthorizedPayment).not.toHaveBeenCalled();
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });
});
