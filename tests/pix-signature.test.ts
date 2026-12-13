import { describe, expect, it } from "vitest";
import {
  buildManifest,
  signManifest,
  verifyMercadoPagoSignature,
} from "@/lib/payments/mercadopago-signature";

const SECRET = "chave-de-teste-do-webhook";
const NOW = new Date("2026-12-13T12:00:00.000Z");
const ts = String(Math.floor(NOW.getTime() / 1000));

function signatureFor(dataId: string, requestId: string) {
  return signManifest(SECRET, buildManifest({ dataId, requestId, ts }));
}

describe("buildManifest", () => {
  it("segue exatamente o formato do Mercado Pago", () => {
    expect(buildManifest({ dataId: "123", requestId: "req-1", ts: "1700000000" })).toBe(
      "id:123;request-id:req-1;ts:1700000000;",
    );
  });
});

describe("verifyMercadoPagoSignature", () => {
  it("aceita assinatura legítima dentro da tolerância", () => {
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: `ts=${ts},v1=${signatureFor("123", "req-1")}`,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("aceita HMAC em maiúsculas", () => {
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: `ts=${ts},v1=${signatureFor("123", "req-1").toUpperCase()}`,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("rejeita quando falta header, request id, data id ou segredo", () => {
    const valid = `ts=${ts},v1=${signatureFor("123", "req-1")}`;
    expect(
      verifyMercadoPagoSignature({ signatureHeader: null, requestId: "req-1", dataId: "123", secret: SECRET, now: NOW }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      verifyMercadoPagoSignature({ signatureHeader: valid, requestId: null, dataId: "123", secret: SECRET, now: NOW }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      verifyMercadoPagoSignature({ signatureHeader: valid, requestId: "req-1", dataId: null, secret: SECRET, now: NOW }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      verifyMercadoPagoSignature({ signatureHeader: valid, requestId: "req-1", dataId: "123", secret: "", now: NOW }),
    ).toEqual({ ok: false, reason: "missing" });
  });

  it("rejeita header malformado", () => {
    for (const header of ["", "ts=abc,v1=zzz", `v1=${signatureFor("123", "req-1")}`, `ts=${ts}`]) {
      const result = verifyMercadoPagoSignature({
        signatureHeader: header,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      });
      expect(result.ok).toBe(false);
    }
  });

  it("rejeita assinatura calculada com outro segredo", () => {
    const forged = signManifest("segredo-do-atacante", buildManifest({ dataId: "123", requestId: "req-1", ts }));
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: `ts=${ts},v1=${forged}`,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejeita assinatura válida para outro pagamento", () => {
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: `ts=${ts},v1=${signatureFor("999", "req-1")}`,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejeita aviso antigo (replay fora da tolerância)", () => {
    const old = String(Math.floor(NOW.getTime() / 1000) - 3600);
    const oldSignature = signManifest(SECRET, buildManifest({ dataId: "123", requestId: "req-1", ts: old }));
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: `ts=${old},v1=${oldSignature}`,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("rejeita aviso no futuro além da tolerância", () => {
    const future = String(Math.floor(NOW.getTime() / 1000) + 3600);
    const futureSignature = signManifest(SECRET, buildManifest({ dataId: "123", requestId: "req-1", ts: future }));
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: `ts=${future},v1=${futureSignature}`,
        requestId: "req-1",
        dataId: "123",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });
});
