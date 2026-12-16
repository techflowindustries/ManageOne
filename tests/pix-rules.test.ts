import { describe, expect, it } from "vitest";
import { decideActivation, nextPeriodEnd, PERIOD_DAYS, toCents } from "@/lib/payments/rules";

const pending = { status: "PENDENTE" as const, amountCents: 4990 };

describe("toCents", () => {
  it("converte o valor do provedor para centavos", () => {
    expect(toCents(49.9)).toBe(4990);
    expect(toCents(49.99)).toBe(4999);
    expect(toCents(0.1 + 0.2)).toBe(30);
  });
});

describe("decideActivation", () => {
  it("libera pagamento aprovado de cobrança conhecida com o valor exato", () => {
    expect(
      decideActivation({
        providerStatus: "approved",
        externalReference: "pay_1",
        paidAmountCents: 4990,
        payment: pending,
      }),
    ).toEqual({ action: "activate" });
  });

  it("ignora qualquer status que não seja aprovado", () => {
    for (const status of ["pending", "in_process", "rejected", "cancelled", "refunded", "charged_back"]) {
      expect(
        decideActivation({
          providerStatus: status,
          externalReference: "pay_1",
          paidAmountCents: 4990,
          payment: pending,
        }),
      ).toEqual({ action: "ignore", reason: "not_approved" });
    }
  });

  it("ignora aviso sem referência à nossa cobrança", () => {
    expect(
      decideActivation({
        providerStatus: "approved",
        externalReference: null,
        paidAmountCents: 4990,
        payment: pending,
      }),
    ).toEqual({ action: "ignore", reason: "missing_reference" });
  });

  it("ignora cobrança desconhecida", () => {
    expect(
      decideActivation({
        providerStatus: "approved",
        externalReference: "pay_inexistente",
        paidAmountCents: 4990,
        payment: null,
      }),
    ).toEqual({ action: "ignore", reason: "unknown_payment" });
  });

  it("ignora replay de pagamento já confirmado", () => {
    expect(
      decideActivation({
        providerStatus: "approved",
        externalReference: "pay_1",
        paidAmountCents: 4990,
        payment: { status: "CONFIRMADO", amountCents: 4990 },
      }),
    ).toEqual({ action: "ignore", reason: "already_confirmed" });
  });

  it("reconhece pagamento aprovado depois de expiração/recusa local", () => {
    expect(
      decideActivation({
        providerStatus: "approved",
        externalReference: "pay_1",
        paidAmountCents: 4990,
        payment: { status: "RECUSADO", amountCents: 4990 },
      }),
    ).toEqual({ action: "activate" });
  });

  it("não libera quando o valor pago é diferente do cobrado", () => {
    for (const paid of [1, 4899, 4991, 9900]) {
      expect(
        decideActivation({
          providerStatus: "approved",
          externalReference: "pay_1",
          paidAmountCents: paid,
          payment: pending,
        }),
      ).toEqual({ action: "ignore", reason: "amount_mismatch" });
    }
  });
});

describe("nextPeriodEnd", () => {
  it("usa 30 dias a partir de hoje quando o período venceu", () => {
    const now = new Date("2026-12-13T12:00:00.000Z");
    const end = nextPeriodEnd(new Date("2026-11-01T12:00:00.000Z"), now);
    expect(end.toISOString()).toBe("2027-01-12T12:00:00.000Z");
  });

  it("soma ao período vigente em vez de descartá-lo", () => {
    const now = new Date("2026-12-13T12:00:00.000Z");
    const end = nextPeriodEnd(new Date("2027-01-12T12:00:00.000Z"), now);
    expect(end.toISOString()).toBe("2027-02-11T12:00:00.000Z");
  });

  it("usa 30 dias de período", () => {
    expect(PERIOD_DAYS).toBe(30);
  });
});
