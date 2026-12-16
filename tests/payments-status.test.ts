import { describe, expect, it } from "vitest";
import {
  decideOrderActivation,
  decideRecurringActivation,
  mapOrderStatus,
  mapPreapprovalStatus,
  type PaymentStateLike,
} from "@/lib/payments/status";

const pendente: PaymentStateLike = { status: "PENDENTE", amountCents: 4990 };

const base = {
  externalReference: "pay_1",
  paidAmountCents: 4990,
  currencyId: "BRL",
  payment: pendente,
};

describe("mapOrderStatus", () => {
  it("trata processed como pago", () => {
    expect(mapOrderStatus("processed")).toBe("paid");
    expect(mapOrderStatus("PROCESSED")).toBe("paid");
  });

  it("mantém pendente o que ainda exige ação ou análise", () => {
    for (const status of ["action_required", "processing", "created"]) {
      expect(mapOrderStatus(status)).toBe("pending");
    }
  });

  it("recusa failed e canceled", () => {
    expect(mapOrderStatus("failed")).toBe("rejected");
    expect(mapOrderStatus("canceled")).toBe("rejected");
  });

  it("manda estorno e chargeback para análise", () => {
    expect(mapOrderStatus("refunded")).toBe("review");
    expect(mapOrderStatus("charged_back")).toBe("review");
  });

  it("não inventa estado para valor desconhecido ou vazio", () => {
    expect(mapOrderStatus("approved")).toBe("unknown");
    expect(mapOrderStatus(null)).toBe("unknown");
    expect(mapOrderStatus("")).toBe("unknown");
  });
});

describe("mapPreapprovalStatus", () => {
  it("traduz os quatro estados da assinatura", () => {
    expect(mapPreapprovalStatus("pending")).toBe("pending");
    expect(mapPreapprovalStatus("authorized")).toBe("active");
    expect(mapPreapprovalStatus("paused")).toBe("paused");
    expect(mapPreapprovalStatus("cancelled")).toBe("cancelled");
  });

  it("não confunde estado desconhecido com ativo", () => {
    expect(mapPreapprovalStatus("in_process")).toBe("unknown");
    expect(mapPreapprovalStatus(undefined)).toBe("unknown");
  });
});

describe("decideOrderActivation", () => {
  it("libera apenas order paga, conhecida, em BRL e com valor exato", () => {
    expect(decideOrderActivation({ ...base, orderStatus: "processed" })).toEqual({ action: "activate" });
  });

  it("não libera order pendente, recusada ou estornada", () => {
    for (const orderStatus of ["action_required", "processing", "created", "failed", "canceled", "refunded"]) {
      expect(decideOrderActivation({ ...base, orderStatus })).toEqual({
        action: "ignore",
        reason: "not_paid",
      });
    }
  });

  it("ignora quando falta a referência da cobrança", () => {
    expect(
      decideOrderActivation({ ...base, orderStatus: "processed", externalReference: null }),
    ).toEqual({ action: "ignore", reason: "missing_reference" });
  });

  it("ignora cobrança desconhecida", () => {
    expect(decideOrderActivation({ ...base, orderStatus: "processed", payment: null })).toEqual({
      action: "ignore",
      reason: "unknown_payment",
    });
  });

  it("não estende duas vezes o mesmo pagamento", () => {
    expect(
      decideOrderActivation({
        ...base,
        orderStatus: "processed",
        payment: { status: "CONFIRMADO", amountCents: 4990 },
      }),
    ).toEqual({ action: "ignore", reason: "already_confirmed" });
  });

  it("reconhece pagamento aprovado mesmo com recusa/expiração local", () => {
    // A recusa local é só um marcador de cobrança (expiração/substituição).
    // Se o provedor confirma o pagamento, o acesso precisa ser liberado.
    expect(
      decideOrderActivation({
        ...base,
        orderStatus: "processed",
        payment: { status: "RECUSADO", amountCents: 4990 },
      }),
    ).toEqual({ action: "activate" });
  });

  it("rejeita valor divergente para cima e para baixo", () => {
    for (const paidAmountCents of [4890, 5090, null]) {
      expect(decideOrderActivation({ ...base, orderStatus: "processed", paidAmountCents })).toEqual({
        action: "ignore",
        reason: "amount_mismatch",
      });
    }
  });

  it("rejeita moeda diferente de BRL", () => {
    expect(
      decideOrderActivation({ ...base, orderStatus: "processed", currencyId: "USD" }),
    ).toEqual({ action: "ignore", reason: "currency_mismatch" });
  });

  it("recusa parcelamento (o produto é sempre à vista)", () => {
    expect(
      decideOrderActivation({ ...base, orderStatus: "processed", installments: 2 }),
    ).toEqual({ action: "ignore", reason: "invalid_installments" });
    expect(
      decideOrderActivation({ ...base, orderStatus: "processed", installments: 1 }),
    ).toEqual({ action: "activate" });
  });
});

describe("decideRecurringActivation", () => {
  const recorrente = {
    ...base,
    preapprovalStatus: "authorized",
    paymentStatus: "approved",
  };

  it("libera com assinatura autorizada e pagamento subjacente aprovado", () => {
    expect(decideRecurringActivation(recorrente)).toEqual({ action: "activate" });
  });

  it("não libera se a assinatura está pausada, pendente ou sem estado conhecido", () => {
    for (const preapprovalStatus of ["paused", "pending", null]) {
      expect(decideRecurringActivation({ ...recorrente, preapprovalStatus })).toEqual({
        action: "ignore",
        reason: "preapproval_inactive",
      });
    }
  });

  it("honra pagamento aprovado antes do cancelamento registrado localmente", () => {
    expect(decideRecurringActivation({
      ...recorrente,
      preapprovalStatus: "cancelled",
      paymentApprovedAt: "2026-12-14T10:00:00.000Z",
      cancelledAt: new Date("2026-12-15T10:00:00.000Z"),
    })).toEqual({ action: "activate" });
  });

  it("honra pagamento aprovado no mesmo instante do cancelamento", () => {
    const at = new Date("2026-12-15T10:00:00.000Z");
    expect(decideRecurringActivation({
      ...recorrente,
      preapprovalStatus: "cancelled",
      paymentApprovedAt: at,
      cancelledAt: at,
    })).toEqual({ action: "activate" });
  });

  it("não libera pagamento aprovado depois do cancelamento", () => {
    expect(decideRecurringActivation({
      ...recorrente,
      preapprovalStatus: "cancelled",
      paymentApprovedAt: "2026-12-15T10:00:01.000Z",
      cancelledAt: new Date("2026-12-15T10:00:00.000Z"),
    })).toEqual({ action: "ignore", reason: "preapproval_inactive" });
  });

  it("falha de forma segura quando falta timestamp confiável", () => {
    expect(decideRecurringActivation({
      ...recorrente,
      preapprovalStatus: "cancelled",
      paymentApprovedAt: null,
      cancelledAt: new Date("2026-12-15T10:00:00.000Z"),
    })).toEqual({ action: "ignore", reason: "preapproval_inactive" });
    expect(decideRecurringActivation({
      ...recorrente,
      preapprovalStatus: "cancelled",
      paymentApprovedAt: "2026-12-14T10:00:00.000Z",
      cancelledAt: null,
    })).toEqual({ action: "ignore", reason: "preapproval_inactive" });
  });

  it("não confunde cobrança processada com pagamento aprovado", () => {
    for (const paymentStatus of ["pending", "in_process", "rejected", null]) {
      expect(decideRecurringActivation({ ...recorrente, paymentStatus })).toEqual({
        action: "ignore",
        reason: "not_paid",
      });
    }
  });

  it("aplica as mesmas checagens de valor e moeda", () => {
    expect(decideRecurringActivation({ ...recorrente, paidAmountCents: 5090 })).toEqual({
      action: "ignore",
      reason: "amount_mismatch",
    });
    expect(decideRecurringActivation({ ...recorrente, currencyId: "ARS" })).toEqual({
      action: "ignore",
      reason: "currency_mismatch",
    });
  });
});
