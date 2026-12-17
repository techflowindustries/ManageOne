import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resolveClientIp } from "@/lib/security/client-ip";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { isWhatsAppEncryptionConfigured, resolveWhatsAppRuntimeConfig } from "@/lib/whatsapp/config";
import { hashWhatsAppVerifyToken, legacyHashWhatsAppVerifyToken } from "@/lib/whatsapp/crypto";
import { processWhatsAppWebhook } from "@/lib/whatsapp/service";
import { verifyWhatsAppSignature } from "@/lib/whatsapp/webhook";

/**
 * Webhook da WhatsApp Cloud API (Meta).
 *
 * GET  = verificação do endpoint: devolve `hub.challenge` somente quando o
 *        `hub.verify_token` corresponde ao hash cadastrado por uma empresa ativa.
 * POST = eventos de mensagens/status: exige `x-hub-signature-256` (HMAC-SHA256
 *        do corpo bruto com WHATSAPP_APP_SECRET). Sem segredo configurado a
 *        rota fica desligada (503). Corpo é deduplicado por `waMessageId` no
 *        serviço; a Meta reenvia em caso de 5xx.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" } as const;
const MAX_WEBHOOK_BYTES = 1_000_000;
const CHALLENGE_PATTERN = /^[A-Za-z0-9._-]{1,256}$/;
// Proteção contra flood: a Meta pode reenviar lotes, então o limite é generoso por IP.
const WEBHOOK_RATE_LIMIT = 300;
const WEBHOOK_RATE_WINDOW_SECONDS = 60;

function json(payload: Record<string, unknown>, status = 200) {
  return NextResponse.json(payload, { status, headers: NO_STORE });
}

function resolveRequestIp(request: NextRequest): string {
  return resolveClientIp({
    vercel: process.env.VERCEL === "1",
    trustProxy: process.env.TRUST_PROXY === "1",
    realIp: request.headers.get("x-real-ip"),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");

  if (mode !== "subscribe") return json({ ok: false, reason: "modo_invalido" }, 400);
  if (!token || token.length > 200) return json({ ok: false, reason: "verify_token_ausente" }, 400);
  if (!challenge || !CHALLENGE_PATTERN.test(challenge)) {
    return json({ ok: false, reason: "challenge_invalido" }, 400);
  }

  // O hash HMAC depende da chave de ambiente; sem chave válida a verificação
  // fica desligada (fail-closed) em vez de aceitar hash sem pepper.
  if (!isWhatsAppEncryptionConfigured()) {
    return json({ ok: false, reason: "webhook_nao_configurado" }, 503);
  }

  const verifyTokenHash = hashWhatsAppVerifyToken(token);
  const account = await db.whatsAppAccount.findFirst({
    where: { verifyTokenHash, active: true },
    select: { id: true },
  });
  if (!account) {
    // Compatibilidade com contas cadastradas antes do HMAC (SHA-256 sem
    // pepper). O primeiro GET válido com o token em claro atualiza o hash.
    const legacyHash = legacyHashWhatsAppVerifyToken(token);
    const legacyAccount = await db.whatsAppAccount.findFirst({
      where: { verifyTokenHash: legacyHash, active: true },
      select: { id: true },
    });
    if (!legacyAccount) return json({ ok: false, reason: "verify_token_invalido" }, 403);
    try {
      await db.whatsAppAccount.update({
        where: { id: legacyAccount.id },
        data: { verifyTokenHash },
      });
    } catch (error) {
      // Corrida/unique: o acesso continua válido pelo hash legado.
      console.error("[whatsapp] falha ao atualizar hash do verify token", {
        accountId: legacyAccount.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  return new NextResponse(challenge, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE },
  });
}

export async function POST(request: NextRequest) {
  const { appSecret } = resolveWhatsAppRuntimeConfig();
  if (!appSecret) {
    return json({ ok: false, reason: "webhook_nao_configurado" }, 503);
  }

  const limit = await consumeRateLimit(
    `whatsapp-webhook:${resolveRequestIp(request)}`,
    WEBHOOK_RATE_LIMIT,
    WEBHOOK_RATE_WINDOW_SECONDS,
  );
  if (!limit.ok) {
    return NextResponse.json(
      { ok: false, reason: "rate_limited" },
      {
        status: 429,
        headers: { ...NO_STORE, "retry-after": String(WEBHOOK_RATE_WINDOW_SECONDS) },
      },
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return json({ ok: false, reason: "corpo_invalido" }, 400);
  }
  // Limite em bytes reais do corpo (UTF-8), não em unidades UTF-16 da string.
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
    return json({ ok: false, reason: "payload_muito_grande" }, 413);
  }

  const signature = request.headers.get("x-hub-signature-256");
  if (!verifyWhatsAppSignature(rawBody, signature, appSecret)) {
    return json({ ok: false, reason: "assinatura_invalida" }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ ok: false, reason: "json_invalido" }, 400);
  }

  try {
    const result = await processWhatsAppWebhook(payload);
    return json({ received: true, messages: result.messages, statuses: result.statuses });
  } catch (error) {
    console.error("[whatsapp] webhook falhou", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return json({ ok: false, reason: "processamento_falhou" }, 500);
  }
}
