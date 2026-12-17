import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Processador de notificações já autenticadas e deduplicadas.
 *
 * Cobre os tópicos habilitados no painel do Mercado Pago:
 * - Order (`order`/`orders`) — Pix e cartão avulso;
 * - Pagamentos (`payment`) — avulso, fallback por external_reference e recorrência;
 * - Planos e assinaturas (`subscription_preapproval` e
 *   `subscription_authorized_payment`).
 *
 * As decisões de status são reais (`status.ts`); só banco e provedor são
 * simulados. Assinaturas `preview_sim_*` nunca chegam ao provedor (R7).
 */

const mocks = vi.hoisted(() => ({
  paymentFindFirst: vi.fn(),
  paymentFindUnique: vi.fn(),
  subscriptionFindUnique: vi.fn(),
  subscriptionUpdateMany: vi.fn(),
  activatePayment: vi.fn(),
  updatePaymentProviderState: vi.fn(),
  applyAuthorizedPayment: vi.fn(),
  getOrder: vi.fn(),
  getPayment: vi.fn(),
  getPreapproval: vi.fn(),
  getAuthorizedPayment: vi.fn(),
  searchAuthorizedPayments: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    payment: {
      findFirst: mocks.paymentFindFirst,
      findUnique: mocks.paymentFindUnique,
    },
    subscription: {
      findUnique: mocks.subscriptionFindUnique,
      updateMany: mocks.subscriptionUpdateMany,
    },
  },
}));

vi.mock("@/lib/payments/activate", () => ({
  activatePayment: mocks.activatePayment,
  updatePaymentProviderState: mocks.updatePaymentProviderState,
}));

vi.mock("@/lib/payments/subscriptions", () => ({
  applyAuthorizedPayment: mocks.applyAuthorizedPayment,
}));

vi.mock("@/lib/payments/mercadopago/orders", () => ({
  getOrder: mocks.getOrder,
}));

vi.mock("@/lib/payments/mercadopago/payments", () => ({
  getPayment: mocks.getPayment,
}));

vi.mock("@/lib/payments/mercadopago/preapprovals", () => ({
  getPreapproval: mocks.getPreapproval,
  getAuthorizedPayment: mocks.getAuthorizedPayment,
  searchAuthorizedPayments: mocks.searchAuthorizedPayments,
}));

const { processWebhook } = await import("@/lib/payments/webhook-processor");

const NOW = new Date("2026-12-13T12:00:00.000Z");

function orderSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: "ORD01ABC",
    status: "processed",
    statusDetail: "accredited",
    externalReference: "pay_1",
    totalAmountCents: 4990,
    currencyId: "BRL",
    payments: [
      {
        id: "PAY01ABC",
        status: "processed",
        statusDetail: "accredited",
        amountCents: 4990,
        paymentMethodId: "pix",
        installments: null,
        qrCode: null,
        qrCodeBase64: null,
        ticketUrl: null,
        expiresAt: null,
      },
    ],
    ...overrides,
  };
}

function paymentSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: "PAY01ABC",
    status: "approved",
    statusDetail: "accredited",
    externalReference: "pay_1",
    amountCents: 4990,
    currencyId: "BRL",
    paymentMethodId: "pix",
    dateApproved: "2026-12-13T11:55:00.000Z",
    installments: 1,
    ...overrides,
  };
}

function localPayment(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_1",
    companyId: "company_1",
    subscriptionId: "sub_1",
    amountCents: 4990,
    status: "PENDENTE",
    method: "PIX",
    ...overrides,
  };
}

function subscriptionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    companyId: "company_1",
    providerPreapprovalId: "pre_1",
    providerStatus: "authorized",
    currentPeriodEnd: new Date("2027-01-12T12:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.paymentFindFirst.mockResolvedValue(null);
  mocks.paymentFindUnique.mockResolvedValue(null);
  mocks.subscriptionFindUnique.mockResolvedValue(null);
  mocks.subscriptionUpdateMany.mockResolvedValue({ count: 1 });
  mocks.activatePayment.mockResolvedValue({ activated: true });
  mocks.updatePaymentProviderState.mockResolvedValue(undefined);
  mocks.applyAuthorizedPayment.mockResolvedValue({
    applied: true,
    activated: true,
    reason: "ativado",
  });
  mocks.searchAuthorizedPayments.mockResolvedValue([]);
});

describe("processWebhook: tópico desconhecido", () => {
  it("não consulta provedor nem banco", async () => {
    await expect(processWebhook({ topic: "unknown", resourceId: "x" })).resolves.toBe(
      "topico_desconhecido",
    );
    expect(mocks.getOrder).not.toHaveBeenCalled();
    expect(mocks.getPayment).not.toHaveBeenCalled();
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
  });
});

describe("processWebhook: Order (Pix e cartão avulso)", () => {
  it("ativa pagamento aprovado com valor e moeda conferidos", async () => {
    mocks.getOrder.mockResolvedValue(orderSnapshot());
    mocks.paymentFindFirst.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "order", resourceId: "ORD01ABC" });

    expect(result).toBe("ativado");
    expect(mocks.getOrder).toHaveBeenCalledWith("ORD01ABC");
    expect(mocks.activatePayment).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: "company_1",
        subscriptionId: "sub_1",
        paymentId: "pay_1",
        amountCents: 4990,
        source: "webhook",
        method: "PIX",
        reference: "pay_1",
        providerOrderId: "ORD01ABC",
        providerPaymentId: "PAY01ABC",
        providerStatus: "processed",
        reviveRejected: true,
        confirmedById: null,
      }),
    );
    expect(mocks.updatePaymentProviderState).not.toHaveBeenCalled();
  });

  it("considera pago quando a transação está processed mesmo com status da order pendente", async () => {
    mocks.getOrder.mockResolvedValue(
      orderSnapshot({
        status: "action_required",
        payments: [
          {
            ...orderSnapshot().payments[0],
            status: "processed",
          },
        ],
      }),
    );
    mocks.paymentFindFirst.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "order", resourceId: "ORD01ABC" });

    expect(result).toBe("ativado");
    expect(mocks.activatePayment).toHaveBeenCalledTimes(1);
  });

  it("pedido pendente só registra o estado do provedor, sem ativar", async () => {
    mocks.getOrder.mockResolvedValue(
      orderSnapshot({
        status: "action_required",
        payments: [
          {
            ...orderSnapshot().payments[0],
            status: "pending",
            statusDetail: "pending_waiting_payment",
          },
        ],
      }),
    );
    mocks.paymentFindFirst.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "order", resourceId: "ORD01ABC" });

    expect(result).toBe("pedido_pending");
    expect(mocks.activatePayment).not.toHaveBeenCalled();
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: "pay_1",
        companyId: "company_1",
        providerOrderId: "ORD01ABC",
        providerStatus: "action_required",
        markRejected: false,
      }),
    );
  });

  it("pedido recusado marca a cobrança local como recusada", async () => {
    mocks.getOrder.mockResolvedValue(
      orderSnapshot({
        status: "failed",
        payments: [{ ...orderSnapshot().payments[0], status: "failed" }],
      }),
    );
    mocks.paymentFindFirst.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "order", resourceId: "ORD01ABC" });

    expect(result).toBe("pedido_rejected");
    expect(mocks.activatePayment).not.toHaveBeenCalled();
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({ markRejected: true }),
    );
  });

  it("ignora pedido de cobrança já confirmada sem ativar de novo", async () => {
    mocks.getOrder.mockResolvedValue(orderSnapshot());
    mocks.paymentFindFirst.mockResolvedValue(localPayment({ status: "CONFIRMADO" }));

    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("ignorado_already_confirmed");
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("ignora valor divergente e moeda diferente de BRL", async () => {
    mocks.getOrder.mockResolvedValue(orderSnapshot({ totalAmountCents: 5000 }));
    mocks.paymentFindFirst.mockResolvedValue(localPayment());

    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("ignorado_amount_mismatch");

    mocks.getOrder.mockResolvedValue(orderSnapshot({ currencyId: "USD" }));
    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("ignorado_currency_mismatch");
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("ignora cartão parcelado (o produto só vende à vista)", async () => {
    mocks.getOrder.mockResolvedValue(
      orderSnapshot({
        payments: [
          {
            ...orderSnapshot().payments[0],
            paymentMethodId: "master",
            installments: 3,
          },
        ],
      }),
    );
    mocks.paymentFindFirst.mockResolvedValue(localPayment({ method: "CARTAO" }));

    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("ignorado_invalid_installments");
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("não ativa quando a cobrança local não existe ou a referência diverge", async () => {
    mocks.getOrder.mockResolvedValue(orderSnapshot());
    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("pedido_desconhecido");

    mocks.getOrder.mockResolvedValue(orderSnapshot({ externalReference: "pay_outro" }));
    mocks.paymentFindFirst.mockResolvedValue(localPayment());
    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("referencia_divergente");
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("retorna ja_confirmado quando a ativação atômica não ativa", async () => {
    mocks.getOrder.mockResolvedValue(orderSnapshot());
    mocks.paymentFindFirst.mockResolvedValue(localPayment());
    mocks.activatePayment.mockResolvedValue({ activated: false });

    await expect(
      processWebhook({ topic: "order", resourceId: "ORD01ABC" }),
    ).resolves.toBe("ja_confirmado");
  });
});

describe("processWebhook: Pagamentos", () => {
  it("ativa cobrança avulsa encontrada pelo id do pagamento do provedor", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot());
    mocks.paymentFindUnique.mockResolvedValue(localPayment({ method: "CARTAO" }));

    const result = await processWebhook({ topic: "payment", resourceId: "PAY01ABC" });

    expect(result).toBe("ativado");
    expect(mocks.getPayment).toHaveBeenCalledWith("PAY01ABC");
    expect(mocks.activatePayment).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: "company_1",
        subscriptionId: "sub_1",
        paymentId: "pay_1",
        source: "webhook",
        method: "CARTAO",
        providerPaymentId: "PAY01ABC",
        providerStatus: "approved",
        reviveRejected: true,
      }),
    );
  });

  it("encontra a order pela referência externa quando o id do pagamento ainda não foi gravado", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot());
    mocks.paymentFindUnique.mockResolvedValue(null);
    mocks.paymentFindFirst.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "payment", resourceId: "PAY01ABC" });

    expect(result).toBe("ativado");
    expect(mocks.paymentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "pay_1",
          provider: "mercadopago",
          providerOrderId: { not: null },
        }),
      }),
    );
    expect(mocks.activatePayment).toHaveBeenCalledTimes(1);
  });

  it("pagamento pendente registra o estado sem ativar", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ status: "pending" }));
    mocks.paymentFindUnique.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "payment", resourceId: "PAY01ABC" });

    expect(result).toBe("ignorado_not_paid");
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({ markRejected: false }),
    );
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("pagamento recusado marca a cobrança pendente como recusada", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ status: "rejected" }));
    mocks.paymentFindUnique.mockResolvedValue(localPayment());

    const result = await processWebhook({ topic: "payment", resourceId: "PAY01ABC" });

    expect(result).toBe("ignorado_not_paid");
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({
        markRejected: true,
        notes: "Cobrança rejected no provedor.",
      }),
    );
  });

  it("estorno de pagamento já confirmado registra o estorno sem apagar o status", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ status: "refunded" }));
    mocks.paymentFindUnique.mockResolvedValue(localPayment({ status: "CONFIRMADO" }));

    const result = await processWebhook({ topic: "payment", resourceId: "PAY01ABC" });

    expect(result).toBe("ignorado_not_paid");
    expect(mocks.updatePaymentProviderState).toHaveBeenCalledWith(
      expect.objectContaining({
        markRejected: false,
        notes: "Cobrança refunded no provedor.",
      }),
    );
    expect(mocks.activatePayment).not.toHaveBeenCalled();
  });

  it("sem referência externa e sem cobrança local retorna pagamento_desconhecido", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ externalReference: null }));

    await expect(
      processWebhook({ topic: "payment", resourceId: "PAY01ABC" }),
    ).resolves.toBe("pagamento_desconhecido");
  });

  it("recorrência: localiza a cobrança autorizada e aplica pagamento aprovado", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ externalReference: "company_1" }));
    const subscription = subscriptionRow();
    mocks.subscriptionFindUnique.mockResolvedValue(subscription);
    mocks.searchAuthorizedPayments.mockResolvedValue([
      { id: "ap_outra", paymentId: "PAY_OUTRO" },
      { id: "ap_1", paymentId: "PAY01ABC" },
    ]);
    mocks.getPreapproval.mockResolvedValue({ id: "pre_1", status: "authorized" });
    mocks.applyAuthorizedPayment.mockResolvedValue({
      applied: true,
      activated: true,
      reason: "ativado",
    });

    const result = await processWebhook({ topic: "payment", resourceId: "PAY01ABC" });

    expect(result).toBe("recorrente_ativado");
    expect(mocks.searchAuthorizedPayments).toHaveBeenCalledWith("pre_1", 20);
    expect(mocks.getPreapproval).toHaveBeenCalledWith("pre_1");
    expect(mocks.applyAuthorizedPayment).toHaveBeenCalledWith({
      subscription,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });
  });

  it("recorrência ignorada reporta o motivo da decisão", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ externalReference: "company_1" }));
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.searchAuthorizedPayments.mockResolvedValue([{ id: "ap_1", paymentId: "PAY01ABC" }]);
    mocks.getPreapproval.mockResolvedValue({ id: "pre_1", status: "cancelled" });
    mocks.applyAuthorizedPayment.mockResolvedValue({
      applied: false,
      reason: "preapproval_inactive",
    });

    await expect(
      processWebhook({ topic: "payment", resourceId: "PAY01ABC" }),
    ).resolves.toBe("ignorado_preapproval_inactive");
  });

  it("recorrência sem cobrança correspondente não consulta a preapproval nem ativa", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ externalReference: "company_1" }));
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.searchAuthorizedPayments.mockResolvedValue([
      { id: "ap_outra", paymentId: "PAY_OUTRO" },
    ]);

    await expect(
      processWebhook({ topic: "payment", resourceId: "PAY01ABC" }),
    ).resolves.toBe("cobranca_nao_encontrada");
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.applyAuthorizedPayment).not.toHaveBeenCalled();
  });

  it("recorrência com vínculo simulado do Preview é ignorada sem chamar o provedor (R7)", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ externalReference: "company_1" }));
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ providerPreapprovalId: "preview_sim_sub_1" }),
    );

    await expect(
      processWebhook({ topic: "payment", resourceId: "PAY01ABC" }),
    ).resolves.toBe("preview_simulation_ignorada");
    expect(mocks.searchAuthorizedPayments).not.toHaveBeenCalled();
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.applyAuthorizedPayment).not.toHaveBeenCalled();
  });

  it("empresa sem assinatura recorrente retorna assinatura_desconhecida", async () => {
    mocks.getPayment.mockResolvedValue(paymentSnapshot({ externalReference: "company_1" }));
    mocks.subscriptionFindUnique.mockResolvedValue(null);

    await expect(
      processWebhook({ topic: "payment", resourceId: "PAY01ABC" }),
    ).resolves.toBe("assinatura_desconhecida");
  });
});

describe("processWebhook: Planos e assinaturas — subscription_preapproval", () => {
  it("espelha preapproval autorizada e próxima cobrança sem ativar acesso", async () => {
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "authorized",
      nextPaymentDate: "2027-01-13T00:00:00.000Z",
    });
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ cancelAtPeriodEnd: false }),
    );

    const result = await processWebhook({
      topic: "subscription_preapproval",
      resourceId: "pre_1",
    });

    expect(result).toBe("preapproval_active");
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "sub_1",
        companyId: "company_1",
        providerPreapprovalId: "pre_1",
        currentPeriodEnd: new Date("2027-01-12T12:00:00.000Z"),
        providerStatus: "authorized",
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      },
      data: {
        providerStatus: "authorized",
        nextChargeAt: new Date("2027-01-13T00:00:00.000Z"),
      },
    });
    expect(mocks.activatePayment).not.toHaveBeenCalled();
    expect(mocks.applyAuthorizedPayment).not.toHaveBeenCalled();
  });

  it("preapproval cancelada mantém o acesso até o fim do período pago", async () => {
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "cancelled",
      nextPaymentDate: null,
    });
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ currentPeriodEnd: new Date("2027-01-12T12:00:00.000Z") }),
    );

    await expect(
      processWebhook({ topic: "subscription_preapproval", resourceId: "pre_1" }),
    ).resolves.toBe("preapproval_cancelled");

    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.data).toMatchObject({
      providerStatus: "cancelled",
      nextChargeAt: null,
      cancelAtPeriodEnd: true,
    });
    expect(update.data.status).toBeUndefined();
  });

  it("não marca CANCELADA se o período foi renovado durante a sincronização", async () => {
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "cancelled",
      nextPaymentDate: null,
    });
    const stale = subscriptionRow({ currentPeriodEnd: new Date("2026-12-01T12:00:00.000Z") });
    const renewed = subscriptionRow({ currentPeriodEnd: new Date("2027-01-15T12:00:00.000Z") });
    mocks.subscriptionFindUnique
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(renewed);
    mocks.subscriptionUpdateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    await expect(
      processWebhook({ topic: "subscription_preapproval", resourceId: "pre_1" }),
    ).resolves.toBe("preapproval_cancelled");

    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledTimes(2);
    const retry = mocks.subscriptionUpdateMany.mock.calls[1][0];
    expect(retry.where).toMatchObject({
      id: "sub_1",
      providerPreapprovalId: "pre_1",
      currentPeriodEnd: new Date("2027-01-15T12:00:00.000Z"),
    });
    expect(retry.data).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
    });
    expect(retry.data.status).toBeUndefined();
  });

  it("preapproval cancelada com período vencido encerra a assinatura na hora", async () => {
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "cancelled",
      nextPaymentDate: null,
    });
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ currentPeriodEnd: new Date("2026-12-01T12:00:00.000Z") }),
    );

    await processWebhook({ topic: "subscription_preapproval", resourceId: "pre_1" });

    const update = mocks.subscriptionUpdateMany.mock.calls[0][0];
    expect(update.data).toMatchObject({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: false,
      status: "CANCELADA",
    });
  });

  it("registra conflito quando uma resposta antiga encontra cancelamento concorrente", async () => {
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "authorized",
      nextPaymentDate: "2027-01-13T00:00:00.000Z",
    });
    const stale = subscriptionRow({
      cancelAtPeriodEnd: false,
      cancelledAt: null,
    });
    const newer = subscriptionRow({
      providerStatus: "cancelled",
      cancelAtPeriodEnd: true,
      cancelledAt: new Date("2026-12-13T11:00:00.000Z"),
    });
    mocks.subscriptionFindUnique
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(newer);
    mocks.subscriptionUpdateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      processWebhook({ topic: "subscription_preapproval", resourceId: "pre_1" }),
    ).resolves.toBe("preapproval_estado_concorrente");

    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("preapproval de assinatura desconhecida não atualiza nada", async () => {
    mocks.getPreapproval.mockResolvedValue({
      id: "pre_1",
      status: "authorized",
      nextPaymentDate: null,
    });
    mocks.subscriptionFindUnique.mockResolvedValue(null);

    await expect(
      processWebhook({ topic: "subscription_preapproval", resourceId: "pre_1" }),
    ).resolves.toBe("assinatura_desconhecida");
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
  });

  it("preapproval simulada do Preview é ignorada sem chamar o provedor (R7)", async () => {
    await expect(
      processWebhook({
        topic: "subscription_preapproval",
        resourceId: "preview_sim_sub_1",
      }),
    ).resolves.toBe("preview_simulation_ignorada");
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
  });
});

describe("processWebhook: Planos e assinaturas — subscription_authorized_payment", () => {
  it("consulta a preapproval e aplica a cobrança recorrente", async () => {
    const subscription = subscriptionRow();
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      status: "processed",
      preapprovalId: "pre_1",
      paymentId: "PAY01ABC",
    });
    mocks.subscriptionFindUnique.mockResolvedValue(subscription);
    mocks.getPreapproval.mockResolvedValue({ id: "pre_1", status: "authorized" });
    mocks.applyAuthorizedPayment.mockResolvedValue({
      applied: true,
      activated: true,
      reason: "ativado",
    });

    const result = await processWebhook({
      topic: "subscription_authorized_payment",
      resourceId: "ap_1",
    });

    expect(result).toBe("recorrente_ativado");
    expect(mocks.getPreapproval).toHaveBeenCalledWith("pre_1");
    expect(mocks.applyAuthorizedPayment).toHaveBeenCalledWith({
      subscription,
      authorizedPaymentId: "ap_1",
      preapprovalStatus: "authorized",
    });
  });

  it("cobrança ignorada reporta o motivo", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      status: "processed",
      preapprovalId: "pre_1",
      paymentId: "PAY01ABC",
    });
    mocks.subscriptionFindUnique.mockResolvedValue(subscriptionRow());
    mocks.getPreapproval.mockResolvedValue({ id: "pre_1", status: "authorized" });
    mocks.applyAuthorizedPayment.mockResolvedValue({
      applied: false,
      reason: "not_paid",
    });

    await expect(
      processWebhook({ topic: "subscription_authorized_payment", resourceId: "ap_1" }),
    ).resolves.toBe("ignorado_not_paid");
  });

  it("cobrança sem preapproval ou de assinatura desconhecida não chama a API de assinaturas", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      status: "processed",
      preapprovalId: null,
      paymentId: null,
    });
    await expect(
      processWebhook({ topic: "subscription_authorized_payment", resourceId: "ap_1" }),
    ).resolves.toBe("cobranca_sem_assinatura");

    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_2",
      status: "processed",
      preapprovalId: "pre_1",
      paymentId: "PAY01ABC",
    });
    mocks.subscriptionFindUnique.mockResolvedValue(null);
    await expect(
      processWebhook({ topic: "subscription_authorized_payment", resourceId: "ap_2" }),
    ).resolves.toBe("assinatura_desconhecida");
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.applyAuthorizedPayment).not.toHaveBeenCalled();
  });

  it("cobrança vinculada a assinatura simulada do Preview é ignorada sem provedor (R7)", async () => {
    mocks.getAuthorizedPayment.mockResolvedValue({
      id: "ap_1",
      status: "processed",
      preapprovalId: "preview_sim_sub_1",
      paymentId: "PAY01ABC",
    });
    mocks.subscriptionFindUnique.mockResolvedValue(
      subscriptionRow({ providerPreapprovalId: "preview_sim_sub_1" }),
    );

    await expect(
      processWebhook({ topic: "subscription_authorized_payment", resourceId: "ap_1" }),
    ).resolves.toBe("preview_simulation_ignorada");
    expect(mocks.getPreapproval).not.toHaveBeenCalled();
    expect(mocks.applyAuthorizedPayment).not.toHaveBeenCalled();
  });
});
