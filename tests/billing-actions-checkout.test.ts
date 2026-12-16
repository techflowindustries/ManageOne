import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: {
    MERCADOPAGO_ENV_ISSUE_CODE: null as string | null,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: false,
    MP_PIX_ORDERS_ENABLED: false,
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_ENV: "production" as string | null,
    PLAN_NAME: "ManageOne Completo",
    PLAN_PRICE_CENTS: 4990,
    PIX_PROVIDER: "mercadopago",
    PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: false,
  },
  requireMembership: vi.fn(),
  consumeRateLimit: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  subscriptionFindUnique: vi.fn(),
  paymentFindFirst: vi.fn(),
  paymentFindUnique: vi.fn(),
  paymentCreate: vi.fn(),
  paymentUpdate: vi.fn(),
  paymentDelete: vi.fn(),
  createPixOrder: vi.fn(),
  getOrder: vi.fn(),
  collectMercadoPagoAccountDiagnostics: vi.fn(),
  startRecurringSubscription: vi.fn(),
  reconcileRecurringSubscription: vi.fn(),
  cancelRecurringSubscription: vi.fn(),
  cancelNonRecurringSubscription: vi.fn(),
  syncPreapproval: vi.fn(),
  processWebhook: vi.fn(),
  activatePayment: vi.fn(),
}));

vi.mock("@/lib/config", () => mocks.config);
vi.mock("@/lib/db", () => ({
  db: {
    subscription: { findUnique: mocks.subscriptionFindUnique },
    payment: {
      findFirst: mocks.paymentFindFirst,
      findUnique: mocks.paymentFindUnique,
      create: mocks.paymentCreate,
      update: mocks.paymentUpdate,
      delete: mocks.paymentDelete,
    },
  },
}));
vi.mock("@/lib/auth/session", () => ({ requireMembership: mocks.requireMembership }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/payments/mercadopago/client", () => ({
  MercadoPagoError: class MercadoPagoError extends Error {
    status: number | null;
    code: string | null;
    requestId: string | null;
    responseBody: unknown;
    constructor(
      message: string,
      status: number | null = null,
      code: string | null = null,
      requestId: string | null = null,
      responseBody: unknown = null,
    ) {
      super(message);
      this.name = "MercadoPagoError";
      this.status = status;
      this.code = code;
      this.requestId = requestId;
      this.responseBody = responseBody;
    }
  },
}));
vi.mock("@/lib/payments/mercadopago/orders", () => ({
  createPixOrder: mocks.createPixOrder,
  getOrder: mocks.getOrder,
  PIX_ORDER_EXPIRY_MINUTES: 60,
  PIX_TEST_ORDER_AMOUNT_CENTS: 5000,
}));
vi.mock("@/lib/payments/mercadopago/account-diagnostics", () => ({
  collectMercadoPagoAccountDiagnostics: mocks.collectMercadoPagoAccountDiagnostics,
}));
vi.mock("@/lib/payments/subscriptions", () => ({
  cancelNonRecurringSubscription: mocks.cancelNonRecurringSubscription,
  cancelRecurringSubscription: mocks.cancelRecurringSubscription,
  reconcileRecurringSubscription: mocks.reconcileRecurringSubscription,
  startRecurringSubscription: mocks.startRecurringSubscription,
  syncPreapproval: mocks.syncPreapproval,
}));
vi.mock("@/lib/payments/webhook-processor", () => ({ processWebhook: mocks.processWebhook }));
vi.mock("@/lib/payments/activate", () => ({ activatePayment: mocks.activatePayment }));

const { MercadoPagoError } = await import("@/lib/payments/mercadopago/client");

const {
  cancelNonRecurringAction,
  cancelRecurringAction,
  createPixOrderAction,
  refreshPixOrderAction,
  subscribeWithCardAction,
  syncRecurringStatusAction,
} = await import("@/app/(app)/assinatura/billing-actions");

function baseSubscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    companyId: "company_1",
    amountCents: 4990,
    status: "AGUARDANDO_PAGAMENTO",
    billingMode: "PIX_MANUAL",
    providerPreapprovalId: null,
    providerStatus: null,
    currentPeriodEnd: null,
    ...overrides,
  };
}

function pixOrderResponse() {
  return {
    id: "ord_123",
    status: "action_required",
    statusDetail: "waiting_transfer",
    externalReference: "pay_1",
    totalAmountCents: 4990,
    currencyId: "BRL",
    payments: [
      {
        id: "pay_mp_1",
        status: "action_required",
        statusDetail: "waiting_transfer",
        amountCents: 4990,
        paymentMethodId: "pix",
        installments: null,
        qrCode: "000201010212-pix-copia-e-cola",
        qrCodeBase64: "base64-do-qr",
        ticketUrl: "https://mercadopago.example/ticket",
        expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      },
    ],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(mocks.config, {
    MERCADOPAGO_ENV_ISSUE_CODE: null,
    MERCADOPAGO_BILLING_READY: true,
    MP_CARD_RECURRING_ENABLED: false,
    MP_PIX_ORDERS_ENABLED: false,
    IS_PREVIEW_DEPLOYMENT: false,
    MERCADOPAGO_ENV: "production",
    PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: false,
  });
  mocks.requireMembership.mockResolvedValue({
    sessionId: "session_1",
    user: { id: "user_1", email: "dono@example.com", name: "Dono" },
    membership: { companyId: "company_1", role: "PROPRIETARIO" },
    subscription: null,
  });
  mocks.consumeRateLimit.mockResolvedValue({ ok: true });
  mocks.audit.mockResolvedValue(undefined);
  mocks.revalidatePath.mockReturnValue(undefined);
  mocks.subscriptionFindUnique.mockResolvedValue(baseSubscription());
  mocks.paymentFindFirst.mockResolvedValue(null);
  mocks.paymentFindUnique.mockResolvedValue({ status: "PENDENTE" });
  mocks.paymentCreate.mockResolvedValue({ id: "pay_1" });
  mocks.paymentUpdate.mockResolvedValue({});
  mocks.paymentDelete.mockResolvedValue({});
  mocks.createPixOrder.mockResolvedValue(pixOrderResponse());
  mocks.getOrder.mockResolvedValue({
    id: "ord_failed",
    status: "failed",
    statusDetail: "processing_error",
    externalReference: "pay_1",
    totalAmountCents: 4990,
    currencyId: "BRL",
    payments: [{ id: "pay_failed", status: "failed", statusDetail: "processing_error" }],
  });
  mocks.collectMercadoPagoAccountDiagnostics.mockResolvedValue({
    userId: 123,
    siteId: "MLB",
    countryId: "BR",
    userType: "normal",
    tags: [],
    siteStatus: "active",
    pixListed: true,
    payerEmailMatchesSeller: true,
    error: null,
  });
  mocks.startRecurringSubscription.mockResolvedValue({ ok: true });
  mocks.reconcileRecurringSubscription.mockResolvedValue({});
});

describe("checkout Pix (Orders API)", () => {
  it("cria a cobrança com o valor da assinatura e salva QR, código e validade do provedor", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = true;

    // Campos adulterados no formulário não influenciam empresa nem valor.
    const form = new FormData();
    form.set("companyId", "empresa_atacada");
    form.set("amountCents", "1");

    const result = await createPixOrderAction({}, form);

    expect(result).toEqual({
      success: "Cobrança Pix gerada. O acesso é liberado automaticamente assim que o Mercado Pago confirmar o pagamento.",
    });
    expect(mocks.paymentCreate).toHaveBeenCalledTimes(1);
    expect(mocks.paymentCreate).toHaveBeenCalledWith({
      data: {
        companyId: "company_1",
        subscriptionId: "sub_1",
        amountCents: 4990,
        method: "PIX",
        status: "PENDENTE",
        provider: "mercadopago",
        notes: "Cobrança Pix via Orders API.",
      },
    });
    expect(mocks.createPixOrder).toHaveBeenCalledWith({
      paymentId: "pay_1",
      amountCents: 4990,
      payerEmail: "dono@example.com",
      description: "ManageOne Completo - mensalidade",
    });
    expect(mocks.paymentUpdate).toHaveBeenCalledWith({
      where: { id: "pay_1" },
      data: expect.objectContaining({
        providerOrderId: "ord_123",
        providerPaymentId: "pay_mp_1",
        providerStatus: "action_required",
        providerStatusDetail: "waiting_transfer",
        pixCode: "000201010212-pix-copia-e-cola",
        pixQrBase64: "base64-do-qr",
        pixTicketUrl: "https://mercadopago.example/ticket",
        pixExpiresAt: expect.any(Date),
      }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: "company_1",
        actorUserId: "user_1",
        action: "payment.pix_order_created",
        entity: "Payment",
        entityId: "pay_1",
      }),
    );
  });

  it("repassa o Device ID válido do formulário e ignora valor inválido", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = true;

    const withDevice = new FormData();
    withDevice.set("deviceId", "device_abc123456789");
    await createPixOrderAction({}, withDevice);
    expect(mocks.createPixOrder.mock.calls[0][0]).toEqual(
      expect.objectContaining({ deviceId: "device_abc123456789" }),
    );

    const withInvalid = new FormData();
    withInvalid.set("deviceId", "valor com espaço");
    await createPixOrderAction({}, withInvalid);
    expect(mocks.createPixOrder.mock.calls[1][0]).not.toHaveProperty("deviceId");
  });

  it("preserva order e transação retornadas junto de HTTP 402 para conciliação", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.createPixOrder.mockRejectedValue(
        new MercadoPagoError(
          "The following transactions failed",
          402,
          "provider_error",
          "mp-request-123",
          {
            errors: [
              {
                code: "failed",
                message: "The following transactions failed",
                details: ["PAY01M9ZWHPWZWHBJAZ5K002GKQXB: processing_error"],
              },
            ],
            data: { id: "ORD01M9ZWHPWPX1XJE9CM0SH7GQBV" },
          },
        ),
      );

      const withDevice = new FormData();
      withDevice.set("deviceId", "device_secret123456");
      const result = await createPixOrderAction({}, withDevice);

      expect(result.error).toContain("mp-request-123");
      expect(result.error).not.toContain("processing_error");
      expect(result.error).not.toContain("failed");
      expect(mocks.paymentUpdate).toHaveBeenCalledWith({
        where: { id: "pay_1" },
        data: expect.objectContaining({
          status: "RECUSADO",
          providerOrderId: "ORD01M9ZWHPWPX1XJE9CM0SH7GQBV",
          providerPaymentId: "PAY01M9ZWHPWZWHBJAZ5K002GKQXB",
          providerStatus: "failed",
          providerStatusDetail: "processing_error",
          notes: expect.stringContaining("failed | The following transactions failed"),
        }),
      });
      expect(mocks.paymentDelete).not.toHaveBeenCalled();

      const logged = errorSpy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(logged).toContain("mp-request-123");
      expect(logged).toContain("The following transactions failed");
      expect(logged).toContain('"deviceIdSent":true');
      expect(logged).not.toContain("device_secret123456");
      // Diagnóstico da conta: sem e-mail nem token, apenas indicadores.
      expect(mocks.collectMercadoPagoAccountDiagnostics).toHaveBeenCalledWith({
        payerEmail: "dono@example.com",
      });
      expect(mocks.getOrder).toHaveBeenCalledWith("ORD01M9ZWHPWPX1XJE9CM0SH7GQBV");
      expect(logged).toContain('"pixListed":true');
      expect(logged).toContain('"payerEmailMatchesSeller":true');
      expect(logged).not.toContain("dono@example.com");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("recusa gerar Pix quando a empresa está no cartão recorrente ativo", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = true;
    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );

    const result = await createPixOrderAction({}, new FormData());

    expect(result.error).toMatch(/cartão recorrente/i);
    expect(mocks.paymentCreate).not.toHaveBeenCalled();
    expect(mocks.createPixOrder).not.toHaveBeenCalled();
  });

  it("informa indisponibilidade quando a flag do Pix está desligada, sem tocar no provedor", async () => {
    const result = await createPixOrderAction({}, new FormData());

    expect(result.error).toMatch(/não está habilitado/i);
    expect(mocks.subscriptionFindUnique).not.toHaveBeenCalled();
    expect(mocks.createPixOrder).not.toHaveBeenCalled();
  });

  it("reaproveita cobrança Pix pendente ainda válida sem criar outra order", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = true;
    mocks.paymentFindFirst.mockResolvedValueOnce({ id: "pay_antigo" });

    const result = await createPixOrderAction({}, new FormData());

    expect(result.info).toMatch(/continua válida/i);
    expect(mocks.paymentCreate).not.toHaveBeenCalled();
    expect(mocks.createPixOrder).not.toHaveBeenCalled();
  });

  it("só libera quando o provedor confirma e trata recusa corretamente", async () => {
    mocks.config.MP_PIX_ORDERS_ENABLED = true;
    mocks.paymentFindFirst.mockResolvedValue({
      id: "pay_1",
      providerOrderId: "ord_123",
      status: "PENDENTE",
    });
    mocks.processWebhook.mockResolvedValue("ativado");

    const confirmed = await refreshPixOrderAction({}, new FormData());
    expect(confirmed.success).toMatch(/Pagamento confirmado/);
    expect(mocks.processWebhook).toHaveBeenCalledWith({ topic: "order", resourceId: "ord_123" });

    mocks.processWebhook.mockResolvedValue("pedido_rejected");
    const rejected = await refreshPixOrderAction({}, new FormData());
    expect(rejected.error).toMatch(/recusada ou cancelada/i);
  });
});

describe("checkout cartão recorrente (Assinaturas)", () => {
  function cardForm(extra: Record<string, string> = {}) {
    const form = new FormData();
    form.set("cardToken", "tok_test_12345678");
    form.set("paymentMethodId", "visa");
    form.set("cardBrand", "visa");
    form.set("cardLast4", "4242");
    for (const [key, value] of Object.entries(extra)) form.set(key, value);
    return form;
  }

  it("envia ao provedor apenas token, bandeira e últimos 4 dígitos — nunca PAN/CVV", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = true;
    const form = cardForm({ cardNumber: "4111111111111111", cvv: "987", expiry: "12/30" });

    const result = await subscribeWithCardAction({}, form);

    expect(result.success).toMatch(/Cartão cadastrado/);
    expect(mocks.startRecurringSubscription).toHaveBeenCalledTimes(1);
    const input = mocks.startRecurringSubscription.mock.calls[0][0];
    expect(input).toEqual({
      companyId: "company_1",
      payerEmail: "dono@example.com",
      cardTokenId: "tok_test_12345678",
      cardBrand: "visa",
      cardLast4: "4242",
      actorUserId: "user_1",
    });
    expect(JSON.stringify(input)).not.toContain("4111111111111111");
    expect(JSON.stringify(input)).not.toContain("987");
    expect(mocks.reconcileRecurringSubscription).toHaveBeenCalledWith(expect.objectContaining({ id: "sub_1" }));
  });

  it("recusa token inválido e quando já existe recorrência ativa, sem chamar o provedor", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = true;
    const invalid = new FormData();
    invalid.set("cardToken", "curto");
    invalid.set("paymentMethodId", "visa");
    const invalidResult = await subscribeWithCardAction({}, invalid);
    expect(invalidResult.error).toMatch(/tokenizado/);
    expect(mocks.startRecurringSubscription).not.toHaveBeenCalled();

    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );
    const activeResult = await subscribeWithCardAction({}, cardForm());
    expect(activeResult.error).toMatch(/já existe uma assinatura recorrente ativa/i);
    expect(mocks.startRecurringSubscription).not.toHaveBeenCalled();
  });

  it("informa indisponibilidade quando a flag do cartão está desligada", async () => {
    const result = await subscribeWithCardAction({}, cardForm());

    expect(result.error).toMatch(/não está habilitada/i);
    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
    expect(mocks.startRecurringSubscription).not.toHaveBeenCalled();
  });

  it("repassa os identificadores de dispositivo válidos e descarta valores inválidos", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = true;

    await subscribeWithCardAction(
      {},
      cardForm({ deviceId: "device_abc123456789", deviceSessionId: "session_xyz987654321" }),
    );
    expect(mocks.startRecurringSubscription.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        deviceId: "device_abc123456789",
        deviceSessionId: "session_xyz987654321",
      }),
    );

    await subscribeWithCardAction(
      {},
      cardForm({ deviceId: "curto", deviceSessionId: "tem espaço e inválido" }),
    );
    const input = mocks.startRecurringSubscription.mock.calls[1][0];
    expect(input).not.toHaveProperty("deviceId");
    expect(input).not.toHaveProperty("deviceSessionId");
  });

  it("traduz CC_VAL_433 em orientação clara e registra diagnóstico sem expor token ou Device ID", async () => {
    mocks.config.MP_CARD_RECURRING_ENABLED = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.startRecurringSubscription.mockRejectedValueOnce(
        new MercadoPagoError(
          "CC_VAL_433 Credit card validation has failed",
          400,
          "provider_error",
          "mp-req-card-1",
          { message: "CC_VAL_433 Credit card validation has failed", code: "rejected", status: 400 },
        ),
      );

      const result = await subscribeWithCardAction(
        {},
        cardForm({ deviceId: "device_secret123456", deviceSessionId: "session_secret123456" }),
      );

      expect(result.error).toMatch(/não aprovou a validação do cartão/i);
      expect(result.error).toMatch(/outro cartão/i);
      expect(result.error).not.toMatch(/CC_VAL_433/);
      const logged = errorSpy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
      expect(logged).toContain("mp-req-card-1");
      expect(logged).toContain("CC_VAL_433");
      expect(logged).not.toContain("device_secret123456");
      expect(logged).not.toContain("session_secret123456");
      expect(logged).not.toContain("tok_test_12345678");
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("cancelamento de assinatura sem recorrência (Pix/legado)", () => {
  it("cancela usando a empresa da sessão e informa até quando o acesso continua", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({ status: "ATIVA", currentPeriodEnd: new Date("2027-01-12T12:00:00.000Z") }),
    );
    mocks.cancelNonRecurringSubscription.mockResolvedValue({
      ok: true,
      alreadyCancelled: false,
      status: "ATIVA",
      cancelAtPeriodEnd: true,
      keepAccessUntil: new Date("2027-01-12T12:00:00.000Z"),
    });

    const form = new FormData();
    form.set("companyId", "empresa_atacada");
    const result = await cancelNonRecurringAction({}, form);

    expect(mocks.cancelNonRecurringSubscription).toHaveBeenCalledWith({
      companyId: "company_1",
      actorUserId: "user_1",
    });
    expect(result.success).toMatch(/Assinatura cancelada/);
    expect(result.success).toMatch(/12\/01\/2027/);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/assinatura");
  });

  it("bloqueia funcionário e não chama o serviço", async () => {
    mocks.requireMembership.mockResolvedValue({
      sessionId: "session_1",
      user: { id: "user_2", email: "func@example.com", name: "Func" },
      membership: { companyId: "company_1", role: "FUNCIONARIO" },
      subscription: null,
    });

    const result = await cancelNonRecurringAction({}, new FormData());

    expect(result.error).toMatch(/Apenas o proprietário/i);
    expect(mocks.cancelNonRecurringSubscription).not.toHaveBeenCalled();
  });

  it("bloqueia cancelar/sincronizar recorrência real quando o ambiente não está apto (R5)", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );

    const cancel = await cancelRecurringAction({}, new FormData());
    expect(cancel.error).toMatch(/não está habilitada/i);
    expect(mocks.cancelRecurringSubscription).not.toHaveBeenCalled();

    const sync = await syncRecurringStatusAction({}, new FormData());
    expect(sync.error).toMatch(/não está habilitada/i);
    expect(mocks.syncPreapproval).not.toHaveBeenCalled();
  });

  it("cancela e sincroniza assinatura simulada do Preview localmente, sem provedor (R7)", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = false;
    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "preview_sim_sub_1",
        providerStatus: "authorized",
      }),
    );
    mocks.cancelRecurringSubscription.mockResolvedValue({ ok: true, status: "cancelled" });
    mocks.syncPreapproval.mockResolvedValue({
      status: "authorized",
      nextChargeAt: null,
      simulated: true,
    });

    const cancel = await cancelRecurringAction({}, new FormData());
    expect(cancel.success).toMatch(/Simulação local cancelada/);
    expect(mocks.cancelRecurringSubscription).toHaveBeenCalledWith({
      companyId: "company_1",
      actorUserId: "user_1",
    });

    const sync = await syncRecurringStatusAction({}, new FormData());
    expect(sync.info).toMatch(/Simulação local \(sem provedor\)/);
    expect(mocks.syncPreapproval).toHaveBeenCalledTimes(1);
  });

  it("sincroniza recorrência real quando o ambiente está apto", async () => {
    mocks.config.MERCADOPAGO_BILLING_READY = true;
    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );
    mocks.syncPreapproval.mockResolvedValue({ status: "authorized", nextChargeAt: null });

    const result = await syncRecurringStatusAction({}, new FormData());

    expect(result.info).toBe("Estado atualizado no provedor: authorized.");
  });

  it("não usa o fluxo legado para assinatura recorrente no cartão", async () => {
    mocks.subscriptionFindUnique.mockResolvedValue(
      baseSubscription({
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: "pre_1",
        providerStatus: "authorized",
      }),
    );

    const result = await cancelNonRecurringAction({}, new FormData());

    expect(result.error).toMatch(/recorrente no cartão/i);
    expect(mocks.cancelNonRecurringSubscription).not.toHaveBeenCalled();
  });

  it("repassa a mensagem do serviço e trata cancelamento já registrado", async () => {
    mocks.cancelNonRecurringSubscription.mockResolvedValueOnce({
      ok: false,
      reason: "A assinatura foi alterada por outra operação. Atualize a página.",
    });
    const failed = await cancelNonRecurringAction({}, new FormData());
    expect(failed.error).toMatch(/alterada por outra operação/);

    mocks.cancelNonRecurringSubscription.mockResolvedValueOnce({
      ok: true,
      alreadyCancelled: true,
      status: "ATIVA",
      cancelAtPeriodEnd: true,
      keepAccessUntil: new Date("2027-01-12T12:00:00.000Z"),
    });
    const already = await cancelNonRecurringAction({}, new FormData());
    expect(already.info).toMatch(/já está cancelada/i);
  });
});
