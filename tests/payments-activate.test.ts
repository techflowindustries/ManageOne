import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Idempotência e histórico do serviço central de ativação.
 *
 * O foco:
 * - um pagamento `RECUSADO` localmente só é reaberto com `reviveRejected`;
 * - dois avisos simultâneos não somam dois meses;
 * - estorno/chargeback de pagamento confirmado fica registrado, mas não apaga
 *   o período pago.
 */

const mocks = vi.hoisted(() => ({
  subscriptionFindFirst: vi.fn(),
  subscriptionLock: vi.fn(),
  subscriptionUpdate: vi.fn(),
  paymentUpdateMany: vi.fn(),
  paymentFindFirst: vi.fn(),
  auditCreate: vi.fn(),
  notifyCompany: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const tx = {
    $queryRaw: mocks.subscriptionLock,
    subscription: {
      findFirst: mocks.subscriptionFindFirst,
      update: mocks.subscriptionUpdate,
    },
    payment: { updateMany: mocks.paymentUpdateMany },
  };
  return {
    db: {
      $transaction: mocks.transaction.mockImplementation(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
      payment: {
        findFirst: mocks.paymentFindFirst,
        updateMany: mocks.paymentUpdateMany,
      },
    },
  };
});

vi.mock("@/lib/audit", () => ({ audit: mocks.auditCreate }));
vi.mock("@/lib/services/notifications", () => ({ notifyCompany: mocks.notifyCompany }));

const { activatePayment, updatePaymentProviderState } = await import("@/lib/payments/activate");

const NOW = new Date("2026-12-13T12:00:00.000Z");
const PERIOD_END = new Date("2026-12-23T12:00:00.000Z");

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.transaction.mockImplementation(async (callback: (client: unknown) => unknown) =>
    callback({
      $queryRaw: mocks.subscriptionLock,
      subscription: {
        findFirst: mocks.subscriptionFindFirst,
        update: mocks.subscriptionUpdate,
      },
      payment: { updateMany: mocks.paymentUpdateMany },
    }),
  );
  mocks.subscriptionLock.mockResolvedValue([{ id: "sub_1" }]);
  mocks.subscriptionFindFirst.mockResolvedValue({
    id: "sub_1",
    startedAt: null,
    currentPeriodEnd: PERIOD_END,
    lastPaymentAt: null,
  });
  mocks.paymentUpdateMany.mockResolvedValue({ count: 1 });
  mocks.subscriptionUpdate.mockResolvedValue({});
  mocks.auditCreate.mockResolvedValue(undefined);
  mocks.notifyCompany.mockResolvedValue(undefined);
});

function activationInput(overrides: Record<string, unknown> = {}) {
  return {
    companyId: "company_1",
    subscriptionId: "sub_1",
    paymentId: "pay_1",
    amountCents: 4990,
    paidAt: NOW,
    confirmedById: null,
    source: "webhook" as const,
    ...overrides,
  };
}

describe("activatePayment", () => {
  it("só aceita PENDENTE quando não há autorização explícita de reabrir", async () => {
    const result = await activatePayment(activationInput());

    expect(result.activated).toBe(true);
    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "PENDENTE" }),
      }),
    );
  });

  it("reabre um RECUSADO local quando o provedor comprovou o pagamento", async () => {
    const result = await activatePayment(activationInput({ reviveRejected: true }));

    expect(result.activated).toBe(true);
    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { in: ["PENDENTE", "RECUSADO"] } }),
      }),
    );
  });

  it("dois avisos simultâneos estendem o período uma única vez", async () => {
    mocks.paymentUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const first = await activatePayment(activationInput({ reviveRejected: true }));
    const second = await activatePayment(activationInput({ reviveRejected: true }));

    expect(first.activated).toBe(true);
    expect(second.activated).toBe(false);
    expect(mocks.subscriptionUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.notifyCompany).toHaveBeenCalledTimes(1);
  });

  it("calcula o novo vencimento a partir do período vigente", async () => {
    await activatePayment(activationInput());

    const update = mocks.subscriptionUpdate.mock.calls[0][0];
    // 23/12 + 1 mês = 23/01 do ano seguinte.
    expect(update.data.currentPeriodEnd.toISOString()).toBe("2027-01-23T12:00:00.000Z");
  });

  it("desfaz o cancelamento agendado quando uma nova cobrança ativa o período", async () => {
    await activatePayment(activationInput());

    const update = mocks.subscriptionUpdate.mock.calls[0][0];
    expect(update.data).toMatchObject({ cancelledAt: null, cancelAtPeriodEnd: false });
  });

  it("preserva o cancelamento em cobrança recorrente aprovada antes do cancelamento", async () => {
    await activatePayment(activationInput({ preserveCancellationAt: true }));

    const update = mocks.subscriptionUpdate.mock.calls[0][0];
    expect(update.data).not.toHaveProperty("cancelledAt");
    expect(update.data).not.toHaveProperty("cancelAtPeriodEnd");
  });

  it("não retrocede lastPaymentAt ao reprocessar evento antigo", async () => {
    const later = new Date("2026-12-12T12:00:00.000Z");
    mocks.subscriptionFindFirst.mockResolvedValue({
      id: "sub_1",
      startedAt: null,
      currentPeriodEnd: PERIOD_END,
      lastPaymentAt: later,
    });

    await activatePayment(activationInput({ paidAt: new Date("2026-11-01T12:00:00.000Z") }));

    const update = mocks.subscriptionUpdate.mock.calls[0][0];
    expect(update.data.lastPaymentAt).toBe(later);
  });
});

describe("updatePaymentProviderState", () => {
  it("registra estorno em pagamento confirmado sem rebaixar o status", async () => {
    mocks.paymentFindFirst.mockResolvedValue({
      status: "CONFIRMADO",
      providerStatus: "approved",
    });
    mocks.paymentUpdateMany.mockResolvedValue({ count: 1 });

    await updatePaymentProviderState({
      paymentId: "pay_1",
      companyId: "company_1",
      providerStatus: "refunded",
      providerStatusDetail: "refunded",
      markRejected: true,
    });

    // 1ª atualização: aceita pagamento confirmado (estorno é histórico).
    expect(mocks.paymentUpdateMany.mock.calls[0][0].where).not.toHaveProperty("status");
    // 2ª atualização: `markRejected` continua protegendo o CONFIRMADO.
    expect(mocks.paymentUpdateMany.mock.calls[1][0]).toMatchObject({
      where: expect.objectContaining({ status: { not: "CONFIRMADO" } }),
      data: { status: "RECUSADO" },
    });
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment.refunded" }),
    );
  });

  it("aviso comum não sobrescreve o estado de um pagamento confirmado", async () => {
    mocks.paymentFindFirst.mockResolvedValue({
      status: "CONFIRMADO",
      providerStatus: "approved",
    });

    await updatePaymentProviderState({
      paymentId: "pay_1",
      companyId: "company_1",
      providerStatus: "pending",
    });

    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { not: "CONFIRMADO" } }),
      }),
    );
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });

  it("não audita o mesmo estorno duas vezes", async () => {
    mocks.paymentFindFirst.mockResolvedValue({
      status: "CONFIRMADO",
      providerStatus: "refunded",
    });

    await updatePaymentProviderState({
      paymentId: "pay_1",
      companyId: "company_1",
      providerStatus: "refunded",
      markRejected: true,
    });

    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });
});
