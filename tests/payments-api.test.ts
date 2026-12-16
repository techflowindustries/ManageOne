import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Testa os módulos Orders/Assinaturas com `fetch` simulado.
 *
 * Nenhuma chamada real é feita: o token fictício existe só para provar que ele
 * viaja no header Authorization e nunca aparece em mensagem de erro.
 */
process.env.MERCADOPAGO_ACCESS_TOKEN = "APP_USR-test-token";
process.env.MERCADOPAGO_API_BASE = "https://api.mercadopago.test";
process.env.MERCADOPAGO_TIMEOUT_MS = "5000";

const { amountToCents, centsToAmount, MercadoPagoError } = await import(
  "@/lib/payments/mercadopago/client"
);
const { createCardOrder, createPixOrder, getOrder } = await import(
  "@/lib/payments/mercadopago/orders"
);
const { createPreapproval, getPreapproval, searchAuthorizedPayments, updatePreapprovalStatus } =
  await import("@/lib/payments/mercadopago/preapprovals");
const { getPayment } = await import("@/lib/payments/mercadopago/payments");

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type CapturedInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

function captured(index = 0): { url: string; init: CapturedInit } {
  const [url, init] = fetchMock.mock.calls[index];
  return { url: String(url), init: (init ?? {}) as CapturedInit };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const ordemPix = {
  id: "ORD01ABC",
  status: "action_required",
  status_detail: "waiting_transfer",
  external_reference: "pay_1",
  total_amount: "49.90",
  transactions: {
    payments: [
      {
        id: "PAY01XYZ",
        status: "action_required",
        status_detail: "waiting_transfer",
        amount: "49.90",
        payment_method: {
          id: "pix",
          type: "bank_transfer",
          qr_code: "00020126580014BR.GOV.BCB.PIX",
          qr_code_base64: "aW1hZ2Vt",
          ticket_url: "https://www.mercadopago.com.br/payments/123/ticket",
        },
      },
    ],
  },
};

describe("conversão de valores", () => {
  it("converte centavos para o formato decimal da API", () => {
    expect(centsToAmount(4990)).toBe("49.90");
    expect(centsToAmount(7990)).toBe("79.90");
    expect(centsToAmount(0)).toBe("0.00");
  });

  it("converte valores devolvidos pelo provedor em centavos", () => {
    expect(amountToCents("49.90")).toBe(4990);
    expect(amountToCents(49.9)).toBe(4990);
    expect(amountToCents(null)).toBeNull();
    expect(amountToCents("abc")).toBeNull();
  });

  it("recusa valor negativo ou inválido na cobrança", () => {
    expect(() => centsToAmount(-1)).toThrow(RangeError);
    expect(() => centsToAmount(Number.NaN)).toThrow(RangeError);
  });
});

describe("createPixOrder", () => {
  it("envia o corpo da Orders API com Bearer e chave de idempotência", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(ordemPix, 201));

    const order = await createPixOrder({
      paymentId: "pay_1",
      amountCents: 4990,
      payerEmail: "cliente@exemplo.com",
      description: "ManageOne - mensalidade",
    });

    const { url, init } = captured();
    expect(url).toBe("https://api.mercadopago.test/v1/orders");
    expect(init.method).toBe("POST");
    expect(init.headers?.Authorization).toBe("Bearer APP_USR-test-token");
    expect(init.headers?.["X-Idempotency-Key"]).toBe("pay_1");

    const body = JSON.parse(init.body ?? "{}");
    expect(body.type).toBe("online");
    expect(body.processing_mode).toBe("automatic");
    expect(body.external_reference).toBe("pay_1");
    expect(body.total_amount).toBe("49.90");
    expect(body.payer.email).toBe("cliente@exemplo.com");
    expect(body.transactions.payments[0].amount).toBe("49.90");
    // A validade real é pedida ao provedor (60 min, acima do mínimo de 30 min);
    // o banco não inventa 24h.
    expect(body.transactions.payments[0].expiration_time).toBe("PT60M");
    expect(body.transactions.payments[0].payment_method).toEqual({
      id: "pix",
      type: "bank_transfer",
    });
    expect("notification_url" in body).toBe(false);

    expect(order).toEqual({
      id: "ORD01ABC",
      status: "action_required",
      statusDetail: "waiting_transfer",
      externalReference: "pay_1",
      totalAmountCents: 4990,
      currencyId: null,
      payments: [
        {
          id: "PAY01XYZ",
          status: "action_required",
          statusDetail: "waiting_transfer",
          amountCents: 4990,
          paymentMethodId: "pix",
          installments: null,
          qrCode: "00020126580014BR.GOV.BCB.PIX",
          qrCodeBase64: "aW1hZ2Vt",
          ticketUrl: "https://www.mercadopago.com.br/payments/123/ticket",
          expiresAt: null,
        },
      ],
    });
  });

  it("envia o Device ID em X-Meli-Session-Id quando informado e descarta valor inválido", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(ordemPix, 201));
    await createPixOrder({
      paymentId: "pay_1",
      amountCents: 4990,
      payerEmail: "cliente@exemplo.com",
      deviceId: "device_abc123456789",
    });
    expect(captured(0).init.headers?.["X-Meli-Session-Id"]).toBe("device_abc123456789");

    fetchMock.mockResolvedValueOnce(jsonResponse(ordemPix, 201));
    await createPixOrder({
      paymentId: "pay_2",
      amountCents: 4990,
      payerEmail: "cliente@exemplo.com",
      deviceId: "valor inválido\r\nX-Injected: 1",
    });
    const headers = captured(1).init.headers ?? {};
    expect(headers["X-Meli-Session-Id"]).toBeUndefined();
    expect(headers["X-Injected"]).toBeUndefined();
  });
});

describe("createCardOrder", () => {
  it("força uma única parcela e não aceita parcelamento do cliente", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "ORD02", status: "processed", total_amount: "49.90", transactions: { payments: [] } }, 201),
    );

    await createCardOrder({
      paymentId: "pay_2",
      amountCents: 4990,
      payerEmail: "cliente@exemplo.com",
      cardToken: "token-de-uso-unico",
      paymentMethodId: "visa",
    });

    const body = JSON.parse(captured().init.body ?? "{}");
    expect(body.transactions.payments[0].payment_method).toEqual({
      id: "visa",
      type: "credit_card",
      token: "token-de-uso-unico",
      installments: 1,
    });
  });
});

describe("getOrder", () => {
  it("consulta a order autenticada e normaliza a resposta", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(ordemPix));

    const order = await getOrder("ORD01ABC");

    expect(captured().url).toBe("https://api.mercadopago.test/v1/orders/ORD01ABC");
    expect(captured().init.method).toBe("GET");
    expect(order.status).toBe("action_required");
    expect(order.payments[0].qrCodeBase64).toBe("aW1hZ2Vt");
  });
});

describe("erros do provedor", () => {
  it("normaliza 401 sem vazar o Access Token", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: "invalid access token", error: "unauthorized" }, 401),
    );

    const error = await createPixOrder({
      paymentId: "pay_1",
      amountCents: 4990,
      payerEmail: "cliente@exemplo.com",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MercadoPagoError);
    expect(error).toMatchObject({ status: 401, code: "unauthorized" });
    expect((error as Error).message).not.toContain("APP_USR-test-token");
    expect((error as Error).message).toContain("invalid access token");
  });

  it("trata timeout como erro de transporte", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("The operation was aborted.", "AbortError"));

    await expect(getOrder("ORD01ABC")).rejects.toMatchObject({ status: null, code: "timeout" });
  });
});

describe("createPreapproval", () => {
  it("envia assinatura mensal em BRL, à vista, já autorizada", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          id: "2c938084",
          status: "authorized",
          external_reference: "company_1",
          next_payment_date: "2027-01-12T00:00:00.000Z",
          payment_method_id: "visa",
          auto_recurring: { transaction_amount: 49.9, currency_id: "BRL" },
        },
        201,
      ),
    );

    const preapproval = await createPreapproval({
      externalReference: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "card-token",
      amountCents: 4990,
      reason: "ManageOne mensal",
      backUrl: "https://manageone.example/assinatura",
    });

    const body = JSON.parse(captured().init.body ?? "{}");
    expect(captured().url).toBe("https://api.mercadopago.test/preapproval");
    expect(captured().init.method).toBe("POST");
    expect(body.status).toBe("authorized");
    expect(body.external_reference).toBe("company_1");
    expect(body.card_token_id).toBe("card-token");
    // `notification_url` não é campo documentado do POST /preapproval:
    // as notificações são configuradas no painel de webhooks.
    expect(body).not.toHaveProperty("notification_url");
    expect(body.auto_recurring).toMatchObject({
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 49.9,
      currency_id: "BRL",
    });
    expect(body.auto_recurring).not.toHaveProperty("repetitions");
    expect(body.auto_recurring).not.toHaveProperty("end_date");

    expect(preapproval).toEqual({
      id: "2c938084",
      status: "authorized",
      externalReference: "company_1",
      amountCents: 4990,
      currencyId: "BRL",
      nextPaymentDate: "2027-01-12T00:00:00.000Z",
      paymentMethodId: "visa",
    });
  });

  it("envia notification_url somente quando pedido explicitamente", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "pre_notify", status: "authorized", external_reference: "company_1" }, 201),
    );

    await createPreapproval({
      externalReference: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "card-token",
      amountCents: 4990,
      reason: "ManageOne mensal",
      backUrl: "https://manageone.example/assinatura",
      notificationUrl: "https://manageone.example/api/webhooks/mercadopago",
    });

    const body = JSON.parse(captured().init.body ?? "{}");
    expect(body.notification_url).toBe("https://manageone.example/api/webhooks/mercadopago");
  });

  it("envia os identificadores de dispositivo nos headers recomendados pelo provedor", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "pre_device", status: "authorized", external_reference: "company_1" }, 201),
    );

    await createPreapproval({
      externalReference: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "card-token",
      amountCents: 4990,
      reason: "ManageOne mensal",
      backUrl: "https://manageone.example/assinatura",
      deviceId: "device_abc123456789",
      deviceSessionId: "session_xyz987654321",
    });

    const headers = captured().init.headers ?? {};
    expect(headers["X-Meli-Session-Id"]).toBe("device_abc123456789");
    expect(headers["X-Device-Session-Id"]).toBe("session_xyz987654321");
  });

  it("omite e descarta identificadores de dispositivo ausentes ou inválidos", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "pre_no_device", status: "authorized", external_reference: "company_1" }, 201),
    );
    await createPreapproval({
      externalReference: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "card-token",
      amountCents: 4990,
      reason: "ManageOne mensal",
      backUrl: "https://manageone.example/assinatura",
    });
    let headers = captured(0).init.headers ?? {};
    expect(headers["X-Meli-Session-Id"]).toBeUndefined();
    expect(headers["X-Device-Session-Id"]).toBeUndefined();

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: "pre_bad_device", status: "authorized", external_reference: "company_1" }, 201),
    );
    await createPreapproval({
      externalReference: "company_1",
      payerEmail: "cliente@exemplo.com",
      cardTokenId: "card-token",
      amountCents: 4990,
      reason: "ManageOne mensal",
      backUrl: "https://manageone.example/assinatura",
      deviceId: "inválido com espaço",
      deviceSessionId: "valor\r\nX-Injected: 1",
    });
    headers = captured(1).init.headers ?? {};
    expect(headers["X-Meli-Session-Id"]).toBeUndefined();
    expect(headers["X-Device-Session-Id"]).toBeUndefined();
    expect(headers["X-Injected"]).toBeUndefined();
  });
});

describe("getPreapproval e updatePreapprovalStatus", () => {
  it("consulta a assinatura pelo id", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "2c938084", status: "authorized" }));

    const preapproval = await getPreapproval("2c938084");

    expect(captured().url).toBe("https://api.mercadopago.test/preapproval/2c938084");
    expect(preapproval.status).toBe("authorized");
  });

  it("cancela com PUT e corpo mínimo", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "2c938084", status: "cancelled" }));

    const preapproval = await updatePreapprovalStatus("2c938084", "cancelled");

    expect(captured().url).toBe("https://api.mercadopago.test/preapproval/2c938084");
    expect(captured().init.method).toBe("PUT");
    expect(JSON.parse(captured().init.body ?? "{}")).toEqual({ status: "cancelled" });
    expect(preapproval.status).toBe("cancelled");
  });
});

describe("cobranças autorizadas", () => {
  it("busca cobranças por assinatura e normaliza os campos", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        results: [
          {
            id: 111,
            status: "processed",
            preapproval_id: "2c938084",
            payment_id: 999,
            external_reference: "company_1",
            transaction_amount: "49.90",
            currency_id: "BRL",
            debit_date: "2027-01-12",
            date_created: "2027-01-12T03:00:00.000Z",
          },
        ],
      }),
    );

    const payments = await searchAuthorizedPayments("2c938084", 5);

    const { url, init } = captured();
    expect(url).toContain("/authorized_payments/search");
    expect(url).toContain("preapproval_id=2c938084");
    expect(url).toContain("limit=5");
    expect(init.method).toBe("GET");
    expect(payments).toEqual([
      {
        id: "111",
        status: "processed",
        preapprovalId: "2c938084",
        paymentId: "999",
        externalReference: "company_1",
        amountCents: 4990,
        currencyId: "BRL",
        debitDate: "2027-01-12",
        dateCreated: "2027-01-12T03:00:00.000Z",
      },
    ]);
  });
});

describe("getPayment", () => {
  it("consulta o pagamento subjacente da recorrência", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        id: 999,
        status: "approved",
        status_detail: "accredited",
        external_reference: "company_1",
        transaction_amount: 49.9,
        currency_id: "BRL",
        payment_method_id: "visa",
        date_approved: "2027-01-12T03:05:00.000Z",
        installments: 1,
      }),
    );

    const payment = await getPayment(999);

    expect(captured().url).toBe("https://api.mercadopago.test/v1/payments/999");
    expect(payment).toMatchObject({
      id: "999",
      status: "approved",
      amountCents: 4990,
      currencyId: "BRL",
      installments: 1,
    });
  });
});

describe("diagnóstico seguro da conta Mercado Pago (402 do Pix)", () => {
  it("retorna apenas indicadores não sensíveis e nunca o e-mail ou o token", async () => {
    const { collectMercadoPagoAccountDiagnostics } = await import(
      "@/lib/payments/mercadopago/account-diagnostics"
    );
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          id: 123,
          email: "dono@example.com",
          site_id: "MLB",
          country_id: "BR",
          user_type: "normal",
          tags: ["normal"],
          status: { site_status: "active" },
        }),
      )
      .mockResolvedValueOnce(jsonResponse([{ id: "pix" }, { id: "visa" }]));

    const result = await collectMercadoPagoAccountDiagnostics({
      payerEmail: "DONO@example.com",
    });

    expect(captured(0).url).toBe("https://api.mercadopago.test/users/me");
    expect(captured(1).url).toContain("site_id=MLB");
    expect(result).toEqual({
      userId: 123,
      siteId: "MLB",
      countryId: "BR",
      userType: "normal",
      tags: ["normal"],
      siteStatus: "active",
      pixListed: true,
      payerEmailMatchesSeller: true,
      error: null,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("dono@example.com");
    expect(serialized).not.toContain("APP_USR-test-token");
  });
});
