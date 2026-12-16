import { describe, expect, it } from "vitest";
import {
  buildManifest,
  signManifest,
  verifyMercadoPagoWebhookSignature,
  WEBHOOK_TOLERANCE_SECONDS,
} from "@/lib/payments/mercadopago-signature";
import {
  buildWebhookDedupeKey,
  isSupportedTopic,
  normalizeTopic,
} from "@/lib/payments/webhook-events";

const SECRET = "chave-secreta-do-webhook";
const NOW = new Date("2026-12-13T12:00:00.000Z");
const nowSeconds = Math.floor(NOW.getTime() / 1000);

function signedHeader(ts: string, dataId: string, requestId: string | null) {
  return `ts=${ts},v1=${signManifest(SECRET, buildManifest({ dataId, requestId, ts }))}`;
}

describe("buildManifest (Orders)", () => {
  it("minusculiza data.id e mantém o formato do provedor", () => {
    expect(buildManifest({ dataId: "ORD01ABC", requestId: "req-1", ts: "1700000000" })).toBe(
      "id:ord01abc;request-id:req-1;ts:1700000000;",
    );
  });

  it("omite pares ausentes em vez de assinar vazio", () => {
    expect(buildManifest({ dataId: "ORD01ABC", requestId: null, ts: "1700000000" })).toBe(
      "id:ord01abc;ts:1700000000;",
    );
    expect(buildManifest({ dataId: null, requestId: "req-1", ts: "1700000000" })).toBe(
      "request-id:req-1;ts:1700000000;",
    );
  });
});

describe("verifyMercadoPagoWebhookSignature", () => {
  it("aceita assinatura com ts em segundos", () => {
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: signedHeader(String(nowSeconds), "ORD01ABC", "req-1"),
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("aceita assinatura com ts em milissegundos", () => {
    const tsMs = String(NOW.getTime());
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: signedHeader(tsMs, "ORD01ABC", "req-1"),
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("assina com data.id minúsculo mesmo quando o header vem maiúsculo", () => {
    const header = signedHeader(String(nowSeconds), "ORD01ABC", "req-1");
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: header,
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("aceita notificação sem x-request-id (par omitido)", () => {
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: signedHeader(String(nowSeconds), "ORD01ABC", null),
        requestId: null,
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("aceita retentativa de uma hora atrás (o provedor reenvia por muito tempo)", () => {
    const old = String(nowSeconds - 3600);
    expect(nowSeconds - Number(old)).toBeLessThanOrEqual(WEBHOOK_TOLERANCE_SECONDS);
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: signedHeader(old, "ORD01ABC", "req-1"),
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("rejeita aviso antigo além da tolerância de sanidade", () => {
    const tooOld = String(nowSeconds - 48 * 3600);
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: signedHeader(tooOld, "ORD01ABC", "req-1"),
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("rejeita assinatura calculada com outro segredo", () => {
    const forged = signManifest("segredo-do-atacante", buildManifest({ dataId: "ORD01ABC", requestId: "req-1", ts: String(nowSeconds) }));
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: `ts=${nowSeconds},v1=${forged}`,
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "mismatch" });
  });

  it("rejeita quando falta assinatura, data.id ou segredo", () => {
    const header = signedHeader(String(nowSeconds), "ORD01ABC", "req-1");
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: null,
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: header,
        requestId: "req-1",
        dataId: null,
        secret: SECRET,
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      verifyMercadoPagoWebhookSignature({
        signatureHeader: header,
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: "",
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "missing" });
  });

  it("rejeita header malformado ou ts não numérico", () => {
    for (const header of ["", "ts=,v1=abc", `v1=${"a".repeat(64)}`, `ts=${nowSeconds}`]) {
      const result = verifyMercadoPagoWebhookSignature({
        signatureHeader: header,
        requestId: "req-1",
        dataId: "ORD01ABC",
        secret: SECRET,
        now: NOW,
      });
      expect(result.ok).toBe(false);
    }
  });
});

describe("normalizeTopic", () => {
  it("trata order e orders como o mesmo tópico", () => {
    expect(normalizeTopic("order")).toBe("order");
    expect(normalizeTopic("ORDERS")).toBe("order");
  });

  it("normaliza pagamentos e assinaturas", () => {
    expect(normalizeTopic("payment")).toBe("payment");
    expect(normalizeTopic("payments")).toBe("payment");
    expect(normalizeTopic("subscription_preapproval")).toBe("subscription_preapproval");
    expect(normalizeTopic("subscription_authorized_payment")).toBe("subscription_authorized_payment");
  });

  it("marca tópico desconhecido sem lançar erro", () => {
    expect(normalizeTopic("merchant_order")).toBe("unknown");
    expect(normalizeTopic(null)).toBe("unknown");
    expect(isSupportedTopic("order")).toBe(true);
    expect(isSupportedTopic("desconhecido")).toBe(false);
  });
});

describe("buildWebhookDedupeKey", () => {
  it("usa o id da notificação e ignora diferenças de ts/ação nas retentativas", () => {
    const first = buildWebhookDedupeKey({
      topic: "order",
      resourceId: "ORD01ABC",
      eventId: "notif-1",
      action: "order.created",
      eventCreatedAt: "2026-12-15T10:00:00Z",
    });
    const retry = buildWebhookDedupeKey({
      topic: "orders",
      resourceId: "ORD01ABC",
      eventId: "notif-1",
      action: "order.updated",
      eventCreatedAt: "2026-12-15T10:00:00Z",
    });
    expect(first).toBe(retry);
    expect(first).toBe("mercadopago:order:event:notif-1");
  });

  it("sem eventId, usa a data original do evento e ignora o ts variável da assinatura", () => {
    const first = buildWebhookDedupeKey({
      topic: "payment",
      resourceId: "123",
      action: "payment.updated",
      eventCreatedAt: "2026-12-15T10:00:00Z",
    });
    const retry = buildWebhookDedupeKey({
      topic: "payment",
      resourceId: "123",
      action: "payment.updated",
      eventCreatedAt: "2026-12-15T10:00:00Z",
    });
    expect(first).toBe(retry);
    expect(first).toBe("mercadopago:payment:resource:123:payment.updated:created:2026-12-15T10:00:00Z");
  });

  it("sem ID nem data do evento, usa fallback sem relógio da tentativa", () => {
    expect(
      buildWebhookDedupeKey({
        topic: "payment",
        resourceId: "123",
        action: "payment.updated",
      }),
    ).toBe("mercadopago:payment:resource:123:payment.updated");
  });

  it("eventos distintos do mesmo recurso permanecem distintos pela data original", () => {
    const first = buildWebhookDedupeKey({
      topic: "payment",
      resourceId: "123",
      action: "payment.updated",
      eventCreatedAt: "2026-12-15T10:00:00Z",
    });
    const later = buildWebhookDedupeKey({
      topic: "payment",
      resourceId: "123",
      action: "payment.updated",
      eventCreatedAt: "2026-12-15T10:05:00Z",
    });
    expect(first).not.toBe(later);
  });

  it("nunca inclui dados pessoais na chave", () => {
    const key = buildWebhookDedupeKey({
      topic: "subscription_preapproval",
      resourceId: "2c938084",
      eventId: "notif-2",
    });
    expect(key).not.toContain("@");
    expect(key).not.toContain("cpf");
  });
});
