import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Validação da assinatura do webhook do Mercado Pago.
 *
 * O provedor envia `x-signature: ts=<segundos>,v1=<hmac>` e `x-request-id`.
 * O HMAC-SHA256 é calculado sobre o manifesto abaixo usando a chave secreta
 * do painel de webhooks. Sem essa conferência, qualquer pessoa poderia postar
 * "pagamento aprovado" e ganhar acesso grátis.
 */
export function buildManifest(input: { dataId: string; requestId: string; ts: string }): string {
  return `id:${input.dataId};request-id:${input.requestId};ts:${input.ts};`;
}

export function signManifest(secret: string, manifest: string): string {
  return createHmac("sha256", secret).update(manifest).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing" | "malformed" | "expired" | "mismatch" };

/** Aceita no máximo 10 minutos de diferença de relógio. */
const DEFAULT_TOLERANCE_SECONDS = 600;

export function verifyMercadoPagoSignature(input: {
  signatureHeader: string | null;
  requestId: string | null;
  dataId: string | null;
  secret: string | null;
  now?: Date;
  toleranceSeconds?: number;
}): SignatureCheck {
  if (!input.signatureHeader || !input.requestId || !input.dataId || !input.secret) {
    return { ok: false, reason: "missing" };
  }

  const parts = new Map<string, string>();
  for (const chunk of input.signatureHeader.split(",")) {
    const [key, ...rest] = chunk.trim().split("=");
    if (!key) continue;
    parts.set(key.trim(), rest.join("=").trim());
  }

  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  if (!ts || !v1 || !/^\d+$/.test(ts) || !/^[a-f0-9]{64}$/i.test(v1)) {
    return { ok: false, reason: "malformed" };
  }

  const tolerance = input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (tolerance > 0 && Math.abs(nowSeconds - Number(ts)) > tolerance) {
    return { ok: false, reason: "expired" };
  }

  const expected = signManifest(
    input.secret,
    buildManifest({ dataId: input.dataId, requestId: input.requestId, ts }),
  );

  return safeEqual(expected.toLowerCase(), v1.toLowerCase()) ? { ok: true } : { ok: false, reason: "mismatch" };
}
