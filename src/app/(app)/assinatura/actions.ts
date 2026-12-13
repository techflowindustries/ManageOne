"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireMembership, getClientIp } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { MERCADOPAGO_ENV_ISSUE_CODE, PLAN_PRICE_CENTS, PIX_AUTOMATIC_ENABLED, PIX_PROVIDER, PLAN_NAME } from "@/lib/config";
import { createPixCharge, getPixPayment, PixProviderError } from "@/lib/payments/mercadopago";
import { decideActivation } from "@/lib/payments/rules";
import { activatePayment } from "@/lib/payments/activate";
import { consumeRateLimit } from "@/lib/security/rate-limit";

export type PixChargeState = { error?: string; success?: string; info?: string };

/** Uma cobrança nova a cada 10 minutos, no máximo — o QR anterior já é reaproveitado. */
const CHARGE_WINDOW_MS = 10 * 60 * 1000;
const MAX_CHARGES_PER_WINDOW = 3;

const NOT_CONFIGURED =
  "A cobrança automática ainda não está configurada neste ambiente. Use o Pix copia e cola ou fale com o suporte.";
const CONFIG_INVALID =
  "A cobrança automática está indisponível por uma inconsistência na configuração do ambiente. Fale com o suporte.";

/** Distingue "desligado" de "ambiente declarado errado" sem expor variáveis. */
function notConfiguredMessage(): string {
  const code = MERCADOPAGO_ENV_ISSUE_CODE;
  return code === "missing_environment" || code === "invalid_environment" ? CONFIG_INVALID : NOT_CONFIGURED;
}

function describeProviderError(error: unknown): string {
  if (error instanceof PixProviderError) {
    return error.status === 401 || error.status === 403
      ? "O provedor recusou a credencial do servidor. Fale com o suporte."
      : "Não foi possível falar com o Mercado Pago agora. Tente novamente em instantes.";
  }
  return "Não foi possível gerar a cobrança Pix agora. Tente novamente em instantes.";
}

/**
 * Gera (ou reaproveita) a cobrança Pix dinâmica da empresa.
 * O valor vem da assinatura — nunca do formulário, para o cliente não escolher
 * quanto quer pagar.
 */
export async function createPixChargeAction(
  _prev: PixChargeState,
  _formData: FormData,
): Promise<PixChargeState> {
  const session = await requireMembership();
  if (session.membership.role === "FUNCIONARIO") return { error: "Apenas o responsável pode gerar a cobrança." };
  if (!PIX_AUTOMATIC_ENABLED) return { error: notConfiguredMessage() };

  const companyId = session.membership.companyId;
  const now = new Date();

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Não encontramos a assinatura desta empresa." };

  const reusable = await db.payment.findFirst({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      status: "PENDENTE",
      providerPaymentId: { not: null },
      pixCode: { not: null },
      pixExpiresAt: { gt: now },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

  if (reusable) {
    revalidatePath("/assinatura");
    return { success: "A cobrança em aberto continua válida. Pague o QR Code abaixo." };
  }

  // Bloqueio atômico contra dois cliques simultâneos: sem ele, ambas as
  // requisições passariam pelas checagens antes de qualquer cobrança ser
  // gravada e o cliente teria dois QRs pagáveis.
  const creationLock = await consumeRateLimit(`pix-create:${companyId}`, 1, 20);
  if (!creationLock.ok) {
    return { info: "Já existe uma cobrança sendo gerada. Aguarde alguns segundos e tente novamente." };
  }

  // Criação em andamento/falha incerta: não gera uma segunda cobrança.
  const inFlight = await db.payment.findFirst({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      status: "PENDENTE",
      providerPaymentId: null,
      createdAt: { gte: new Date(now.getTime() - 5 * 60_000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (inFlight) {
    return { info: "A cobrança anterior ainda está sendo confirmada pelo Mercado Pago. Aguarde alguns instantes." };
  }

  const recent = await db.payment.count({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      createdAt: { gte: new Date(now.getTime() - CHARGE_WINDOW_MS) },
    },
  });
  if (recent >= MAX_CHARGES_PER_WINDOW) {
    return { error: "Você gerou várias cobranças em pouco tempo. Aguarde alguns minutos e tente novamente." };
  }

  const amountCents = subscription.amountCents ?? PLAN_PRICE_CENTS;

  // Cobranças automáticas antigas que ninguém pagou saem da lista de pendentes.
  await db.payment.updateMany({
    where: { companyId, provider: PIX_PROVIDER, status: "PENDENTE", providerPaymentId: { not: null } },
    data: { status: "RECUSADO", notes: "Cobrança Pix substituída por uma nova." },
  });

  const payment = await db.payment.create({
    data: {
      companyId,
      subscriptionId: subscription.id,
      amountCents,
      method: "PIX",
      status: "PENDENTE",
      provider: PIX_PROVIDER,
      notes: "Cobrança automática Mercado Pago.",
    },
  });

  let charge;
  try {
    charge = await createPixCharge({
      paymentId: payment.id,
      amountCents,
      description: `${PLAN_NAME} - mensalidade`,
      payerEmail: session.user.email,
    });
  } catch (error) {
    // Timeout/rede: a cobrança pode existir no provedor. Apagar o Payment
    // perderia a referência e o webhook não encontraria a assinatura.
    const uncertain =
      error instanceof PixProviderError && (error.status === null || error.status >= 500);

    if (uncertain) {
      await db.payment
        .update({
          where: { id: payment.id },
          data: { notes: "Falha incerta ao criar a cobrança Pix; conferir no provedor." },
        })
        .catch(() => undefined);
    } else {
      await db.payment.delete({ where: { id: payment.id } }).catch(() => undefined);
    }

    console.error("[pix] falha ao criar cobrança", error instanceof Error ? error.message : "erro");
    return {
      error: uncertain
        ? "O Mercado Pago não confirmou a criação da cobrança. Aguarde alguns instantes e verifique antes de gerar outra."
        : describeProviderError(error),
    };
  }

  const expiresAt = charge.expiresAt ?? new Date(now.getTime() + 24 * 60 * 60 * 1000);

  await db.payment.update({
    where: { id: payment.id },
    data: {
      providerPaymentId: charge.providerPaymentId,
      pixCode: charge.pixCode,
      pixQrBase64: charge.pixQrBase64,
      pixExpiresAt: expiresAt,
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "payment.pix_charge_created",
    entity: "Payment",
    entityId: payment.id,
    metadata: { amount: amountCents, provider: PIX_PROVIDER, providerPaymentId: charge.providerPaymentId },
    ip: await getClientIp(),
  });

  revalidatePath("/assinatura");
  return { success: "Cobrança Pix gerada. O acesso é liberado sozinho assim que o pagamento for confirmado." };
}

/**
 * Fallback manual: consulta o provedor na hora e libera se o pagamento já
 * estiver aprovado. Serve para quando o webhook atrasa — a decisão é a mesma.
 */
export async function checkPixChargeAction(
  _prev: PixChargeState,
  _formData: FormData,
): Promise<PixChargeState> {
  const session = await requireMembership();
  if (session.membership.role === "FUNCIONARIO") return { error: "Apenas o responsável pode verificar a cobrança." };
  if (!PIX_AUTOMATIC_ENABLED) return { error: notConfiguredMessage() };

  const companyId = session.membership.companyId;

  const pending = await db.payment.findFirst({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      // Uma cobrança marcada RECUSADO localmente (expiração ou substituição)
      // ainda pode ter sido paga no provedor; o que vale é a consulta abaixo.
      status: { in: ["PENDENTE", "RECUSADO"] },
      providerPaymentId: { not: null },
      createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!pending?.providerPaymentId) {
    return { error: "Não há cobrança automática recente. Gere um novo QR Code Pix." };
  }

  let providerPayment;
  try {
    providerPayment = await getPixPayment(pending.providerPaymentId);
  } catch (error) {
    console.error("[pix] falha ao consultar cobrança", error instanceof Error ? error.message : "erro");
    return { error: "Não foi possível consultar o pagamento agora. Tente novamente em instantes." };
  }

  if (!providerPayment || providerPayment.externalReference !== pending.id) {
    return { error: "O provedor não reconhece esta cobrança. Gere um novo QR Code Pix." };
  }

  const decision = decideActivation({
    providerStatus: providerPayment.status,
    externalReference: providerPayment.externalReference,
    paidAmountCents: providerPayment.amountCents,
    payment: { status: pending.status, amountCents: pending.amountCents },
  });

  if (decision.action === "ignore") {
    if (decision.reason === "amount_mismatch") {
      await audit({
        companyId,
        actorUserId: session.user.id,
        action: "payment.amount_mismatch",
        entity: "Payment",
        entityId: pending.id,
        metadata: { expected: pending.amountCents, received: providerPayment.amountCents, provider: PIX_PROVIDER },
      });
      return { error: "O valor pago não confere com a mensalidade. Fale com o suporte antes de pagar de novo." };
    }
    if (decision.reason === "already_confirmed") {
      revalidatePath("/assinatura");
      return { success: "Este pagamento já foi confirmado." };
    }
    return { info: "Ainda não identificamos o pagamento. Se você acabou de pagar, aguarde alguns instantes e verifique de novo." };
  }

  const subscriptionId =
    pending.subscriptionId ?? (await db.subscription.findUnique({ where: { companyId }, select: { id: true } }))?.id ?? null;

  if (!subscriptionId) {
    return { error: "Não encontramos a assinatura desta empresa. Fale com o suporte." };
  }

  const result = await activatePayment({
    companyId,
    subscriptionId,
    paymentId: pending.id,
    amountCents: pending.amountCents,
    paidAt: providerPayment.approvedAt ?? new Date(),
    confirmedById: null,
    source: "check",
    reference: pending.reference,
    providerPaymentId: pending.providerPaymentId,
    reviveRejected: true,
  });

  revalidatePath("/assinatura");
  revalidatePath("/painel");

  return result.activated
    ? { success: "Pagamento confirmado! Assinatura ativada automaticamente." }
    : { success: "Este pagamento já havia sido confirmado." };
}
