import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Validação da assinatura do webhook do Mercado Pago.
 *
 * O provedor envia `x-signature: ts=<segundos>,v1=<hmac>` e `x-request-id`.
 * O HMAC-SHA256 é calculado sobre o manifesto abaixo usando a chave secreta
 * do painel de webhooks. Sem essa conferência, qualquer pessoa poderia postar
 * "pagamento aprovado" e ganhar acesso grátis.
 */
/**
 * Monta o manifesto exatamente como o Mercado Pago assina.
 *
 * - `data.id` é minusculizado (Orders devolve `ORD...` em maiúsculas);
 * - pares ausentes são **omitidos**, como manda a documentação;
 * - `ts` é usado como veio no header (segundos ou milissegundos).
 */
export function buildManifest(input: {
  dataId?: string | null;
  requestId?: string | null;
  ts: string;
}): string {
  const parts: string[] = [];
  if (input.dataId) parts.push(`id:${input.dataId.toLowerCase()}`);
  if (input.requestId) parts.push(`request-id:${input.requestId}`);
  parts.push(`ts:${input.ts}`);
  return `${parts.join(";")};`;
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
  const tsSeconds = normalizeTimestampToSeconds(ts);
  if (tsSeconds === null) {
    return { ok: false, reason: "malformed" };
  }
  if (tolerance > 0 && Math.abs(nowSeconds - tsSeconds) > tolerance) {
    return { ok: false, reason: "expired" };
  }

  const expected = signManifest(
    input.secret,
    buildManifest({ dataId: input.dataId, requestId: input.requestId, ts }),
  );

  return safeEqual(expected.toLowerCase(), v1.toLowerCase()) ? { ok: true } : { ok: false, reason: "mismatch" };
}

/**
 * Tolerância ampla para o webhook novo.
 *
 * O Mercado Pago reenvia a mesma notificação a cada ~15 minutos. Uma janela
 * curta rejeitaria retentativas legítimas, então a defesa contra replay é a
 * deduplicação (`WebhookEvent`), não o relógio. 24h serve apenas como sanidade.
 */
export const WEBHOOK_TOLERANCE_SECONDS = 86_400;

/** `ts` pode vir em segundos (10 dígitos) ou milissegundos (13 dígitos). */
export function normalizeTimestampToSeconds(ts: string): number | null {
  if (!/^\d+$/.test(ts)) return null;
  const value = Number(ts);
  if (!Number.isFinite(value)) return null;
  return ts.length >= 13 ? Math.floor(value / 1000) : value;
}

/**
 * Verificação usada pelo webhook unificado (Orders + Assinaturas).
 *
 * Diferenças em relação à versão antiga:
 * - aceita `ts` em segundos ou milissegundos;
 * - não exige `x-request-id` (o par é omitido do manifesto quando ausente);
 * - `data.id` é minusculizado no manifesto;
 * - tolerância maior, compatível com as retentativas do provedor.
 */
export function verifyMercadoPagoWebhookSignature(input: {
  signatureHeader: string | null;
  requestId: string | null;
  dataId: string | null;
  secret: string | null;
  now?: Date;
  toleranceSeconds?: number;
}): SignatureCheck {
  if (!input.signatureHeader || !input.dataId || !input.secret) {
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
  if (!ts || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) {
    return { ok: false, reason: "malformed" };
  }

  const tsSeconds = normalizeTimestampToSeconds(ts);
  if (tsSeconds === null) {
    return { ok: false, reason: "malformed" };
  }

  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (tolerance > 0 && Math.abs(nowSeconds - tsSeconds) > tolerance) {
    return { ok: false, reason: "expired" };
  }

  const expected = signManifest(
    input.secret,
    buildManifest({ dataId: input.dataId, requestId: input.requestId, ts }),
  );

  return safeEqual(expected.toLowerCase(), v1.toLowerCase()) ? { ok: true } : { ok: false, reason: "mismatch" };
}
