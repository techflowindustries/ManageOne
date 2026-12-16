"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import {
  MERCADOPAGO_BILLING_READY,
  MERCADOPAGO_ENV_ISSUE_CODE,
  MP_CARD_RECURRING_ENABLED,
  MP_PIX_ORDERS_ENABLED,
  IS_PREVIEW_DEPLOYMENT,
  MERCADOPAGO_ENV,
  PLAN_NAME,
  PLAN_PRICE_CENTS,
  PIX_PROVIDER,
  PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED,
} from "@/lib/config";
import {
  buildPreviewSimulationId,
  isPreviewSimulationId,
} from "@/lib/payments/preview-simulation";
import { MercadoPagoError } from "@/lib/payments/mercadopago/client";
import {
  createPixOrder,
  getOrder,
  PIX_ORDER_EXPIRY_MINUTES,
  PIX_TEST_ORDER_AMOUNT_CENTS,
} from "@/lib/payments/mercadopago/orders";
import { collectMercadoPagoAccountDiagnostics } from "@/lib/payments/mercadopago/account-diagnostics";
import { canStartPix, canStartRecurring } from "@/lib/payments/billing-rules";
import {
  cancelNonRecurringSubscription,
  cancelRecurringSubscription,
  reconcileRecurringSubscription,
  startRecurringSubscription,
  syncPreapproval,
} from "@/lib/payments/subscriptions";
import { processWebhook } from "@/lib/payments/webhook-processor";
import { activatePayment } from "@/lib/payments/activate";

/**
 * Server Actions de cobrança.
 *
 * Regras aplicadas em toda action:
 * - sessão + empresa ativa vindas do servidor (nunca de campo do formulário);
 * - apenas gestor (proprietário/administrador) mexe em dinheiro;
 * - valor sempre de `Subscription.amountCents`;
 * - flag do recurso precisa estar ligada;
 * - rate limit no banco antes de falar com o provedor;
 * - nada de cartão trafega para cá: só o token de uso único.
 */

export type BillingState = { error?: string; success?: string; info?: string };

const PIX_NOT_CONFIGURED =
  "O pagamento por Pix não está habilitado neste ambiente. Fale com o suporte.";
const CARD_NOT_CONFIGURED =
  "A assinatura no cartão não está habilitada neste ambiente. Fale com o suporte.";
const NOT_MANAGER = "Apenas o proprietário ou um administrador pode alterar a cobrança.";
const CONFIG_INVALID =
  "A cobrança automática está indisponível por uma inconsistência na configuração do ambiente. Fale com o suporte.";

/**
 * Mensagem exibida quando o recurso está desligado.
 *
 * Diferencia "recurso não habilitado" de "ambiente mal configurado" sem expor
 * qual variável falta. O `/api/health` é público e mínimo: o detalhe fica nos
 * testes automatizados e nos logs do servidor, nunca na resposta ao cliente.
 */
function unavailableMessage(fallback: string): string {
  const code = MERCADOPAGO_ENV_ISSUE_CODE;
  return code === "missing_environment" || code === "invalid_environment"
    ? CONFIG_INVALID
    : fallback;
}

function extractProviderPixFailure(error: MercadoPagoError): {
  orderId: string;
  paymentId: string | null;
  statusDetail: string | null;
} | null {
  if (error.status !== 402 || !error.responseBody || typeof error.responseBody !== "object") return null;
  const body = error.responseBody as {
    data?: { id?: unknown };
    errors?: Array<{ details?: unknown[] }>;
  };
  const orderId = typeof body.data?.id === "string" ? body.data.id : null;
  if (!orderId) return null;

  let paymentId: string | null = null;
  let statusDetail: string | null = null;
  for (const providerError of body.errors ?? []) {
    for (const detail of providerError.details ?? []) {
      if (typeof detail !== "string") continue;
      const match = detail.match(/^([A-Z0-9_-]+):\s*([a-z_]+)$/i);
      if (match) {
        paymentId = match[1];
        statusDetail = match[2];
        break;
      }
    }
    if (paymentId) break;
  }

  return { orderId, paymentId, statusDetail };
}

type ProviderErrorDigest = {
  code: string | null;
  message: string | null;
  details: string[];
};

function truncateText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * Extrai código, mensagem e detalhes do erro do provedor (campo `errors`).
 *
 * O HTTP 402 da Orders API devolve `processing_error` como status_detail, mas o
 * motivo real costuma vir em `errors[].code`, `errors[].message` e
 * `errors[].details`. É usado apenas em log e nas notas internas do `Payment`,
 * nunca na resposta ao cliente, e não inclui credenciais.
 */
function extractProviderErrorDigest(error: MercadoPagoError): ProviderErrorDigest | null {
  const body = error.responseBody;
  if (!body || typeof body !== "object") return null;
  const record = body as { code?: unknown; message?: unknown; errors?: unknown };
  const firstError =
    Array.isArray(record.errors) && record.errors[0] && typeof record.errors[0] === "object"
      ? (record.errors[0] as { code?: unknown; message?: unknown; details?: unknown })
      : null;
  const code =
    typeof firstError?.code === "string"
      ? firstError.code
      : typeof record.code === "string"
        ? record.code
        : null;
  const message =
    typeof firstError?.message === "string"
      ? firstError.message
      : typeof record.message === "string"
        ? record.message
        : null;
  const details = Array.isArray(firstError?.details)
    ? firstError.details.filter((item): item is string => typeof item === "string").slice(0, 5)
    : [];
  if (!code && !message && details.length === 0) return null;
  return {
    code: code ? truncateText(code, 80) : null,
    message: message ? truncateText(message, 300) : null,
    details: details.map((item) => truncateText(item, 200)),
  };
}

function digestSummaryForNotes(digest: ProviderErrorDigest | null): string | null {
  if (!digest) return null;
  const parts = [digest.code, digest.message, ...digest.details].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? truncateText(parts.join(" | "), 300) : null;
}

/** Identificadores de dispositivo aceitos: simples e com tamanho de sessão real. */
const DEVICE_IDENTIFIER_PATTERN = /^[A-Za-z0-9._:-]{8,200}$/;

function deviceIdentifierFromForm(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return DEVICE_IDENTIFIER_PATTERN.test(trimmed) ? trimmed : null;
}

/** Código e mensagem do provedor, sem nunca incluir credenciais ou token do cartão. */
function providerErrorInfo(error: MercadoPagoError): { code: string | null; message: string } {
  const body = error.responseBody;
  if (body && typeof body === "object") {
    const record = body as { code?: unknown; message?: unknown };
    return {
      code: typeof record.code === "string" ? record.code : null,
      message: typeof record.message === "string" ? record.message : error.message,
    };
  }
  return { code: null, message: error.message };
}

/**
 * Mensagem específica para falha ao criar a assinatura no cartão.
 *
 * O Mercado Pago devolve `400` com `CC_VAL_433 Credit card validation has failed`
 * quando a validação do cartão falha na criação da assinatura, sem detalhar o
 * motivo (dado incorreto, recusa do emissor ou prevenção a fraude). A orientação
 * útil é revisar os dados, tentar de novo (o SDK gera um novo token de uso
 * único) e, se persistir, usar outro cartão ou falar com o suporte.
 */
function describeCardSubscriptionError(error: unknown): string {
  if (error instanceof MercadoPagoError) {
    const info = providerErrorInfo(error);
    const cardValidationFailed =
      /CC_VAL_\d+/i.test(info.message) ||
      /credit card validation/i.test(info.message) ||
      info.code?.toLowerCase() === "rejected";
    if (cardValidationFailed) {
      return "O Mercado Pago não aprovou a validação do cartão. Confira número, validade, código de segurança, nome e documento do titular e tente novamente. Se a recusa continuar, tente outro cartão ou fale com o suporte.";
    }
  }
  return describeProviderError(error);
}

function describeProviderError(error: unknown): string {
  if (error instanceof MercadoPagoError) {
    if (error.status === 401 || error.status === 403) {
      return "O provedor recusou a credencial do servidor. Fale com o suporte.";
    }
    if (error.status === 402) {
      return error.requestId
        ? `O Mercado Pago não conseguiu processar a transação. Referência de suporte: ${error.requestId}.`
        : "O Mercado Pago não conseguiu processar a transação. Não gere outra cobrança antes de conferir o status no provedor.";
    }
    if (error.status === 400 || error.status === 422) {
      return "O Mercado Pago recusou os dados enviados. Fale com o suporte antes de tentar novamente.";
    }
    if (error.code === "timeout") {
      return "O Mercado Pago não respondeu a tempo. Tente novamente em instantes.";
    }
  }
  return "Não foi possível falar com o Mercado Pago agora. Tente novamente em instantes.";
}

async function currentCompany() {
  const session = await requireMembership();
  return {
    session,
    companyId: session.membership.companyId,
    isManager: session.membership.role !== "FUNCIONARIO",
  };
}

function revalidateBilling() {
  revalidatePath("/assinatura");
  revalidatePath("/painel");
  revalidatePath("/admin");
}

/* ------------------------------------------------------------------ Pix --- */

/**
 * Cria uma order Pix (Orders API).
 *
 * A referência externa é o id do `Payment` local — única, curta e sem dado
 * pessoal. O QR fica salvo no pagamento para sobreviver a recarregamentos.
 */
export async function createPixOrderAction(
  _prev: BillingState,
  formData: FormData,
): Promise<BillingState> {
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };
  if (!MP_PIX_ORDERS_ENABLED) return { error: unavailableMessage(PIX_NOT_CONFIGURED) };

  // O sandbox de Preview não aplica limite de tentativas: permite repetir os
  // testes sem esperar a janela de rate limit. Em Produção, a proteção permanece.
  const isPixTestScenario = IS_PREVIEW_DEPLOYMENT && MERCADOPAGO_ENV === "test";
  if (!isPixTestScenario) {
    const limit = await consumeRateLimit(`pix-order:${companyId}`, 5, 10 * 60);
    if (!limit.ok) {
      return { error: "Você gerou várias cobranças em pouco tempo. Aguarde alguns minutos." };
    }
  }

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Não encontramos a assinatura desta empresa." };
  if (!canStartPix(subscription)) {
    return {
      error:
        "Sua empresa está no cartão recorrente. Cancele a recorrência antes de gerar um Pix, para não pagar duas vezes.",
    };
  }

  const now = new Date();

  // Reaproveita a cobrança ainda válida — nada de dois QRs concorrentes.
  const reusable = await db.payment.findFirst({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      method: "PIX",
      status: "PENDENTE",
      ...(isPixTestScenario ? { amountCents: PIX_TEST_ORDER_AMOUNT_CENTS } : {}),
      providerOrderId: { not: null },
      pixCode: { not: null },
      pixExpiresAt: { gt: new Date(now.getTime() + 60_000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (reusable) {
    revalidateBilling();
    return { info: "A cobrança em aberto continua válida. Pague o QR Code abaixo." };
  }

  // Dois cliques simultâneos passariam pelas checagens acima antes de qualquer
  // um gravar `providerOrderId`, gerando dois QRs pagáveis. Este bloqueio
  // atômico (uma criação a cada 20s por empresa) fecha a corrida.
  if (!isPixTestScenario) {
    const creationLock = await consumeRateLimit(`pix-order-create:${companyId}`, 1, 20);
    if (!creationLock.ok) {
      return { info: "Já existe uma cobrança sendo gerada. Aguarde alguns segundos e recarregue a página." };
    }
  }

  // O provedor pode ter aceitado uma order cuja resposta se perdeu. Criar
  // outra agora poderia gerar dois QRs pagáveis; espera a janela de incerteza.
  const uncertain = await db.payment.findFirst({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      method: "PIX",
      status: "PENDENTE",
      providerOrderId: null,
      createdAt: { gte: new Date(now.getTime() - 10 * 60_000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (uncertain) {
    return {
      info: "A cobrança anterior ainda está sendo confirmada pelo Mercado Pago. Aguarde alguns instantes antes de gerar outra.",
    };
  }

  const amountCents = isPixTestScenario
    ? PIX_TEST_ORDER_AMOUNT_CENTS
    : subscription.amountCents || PLAN_PRICE_CENTS;

  const payment = await db.payment.create({
    data: {
      companyId,
      subscriptionId: subscription.id,
      amountCents,
      method: "PIX",
      status: "PENDENTE",
      provider: PIX_PROVIDER,
      notes: "Cobrança Pix via Orders API.",
    },
  });

  const deviceId = deviceIdentifierFromForm(formData.get("deviceId"));

  try {
    const order = await createPixOrder({
      paymentId: payment.id,
      amountCents,
      payerEmail: session.user.email,
      description: `${PLAN_NAME} - mensalidade`,
      ...(deviceId ? { deviceId } : {}),
    });

    const pix = order.payments.find((item) => item.qrCode || item.ticketUrl) ?? order.payments[0] ?? null;
    if (!order.id || !pix) {
      // A resposta incompleta não prova que o provedor deixou de criar a cobrança.
      // Preserva o registro para conciliação manual e evita uma segunda cobrança.
      await db.payment.update({
        where: { id: payment.id },
        data: {
          notes: "Resposta incompleta do provedor ao criar a order Pix; verificar no Mercado Pago antes de tentar novamente.",
        },
      }).catch(() => undefined);
      return {
        error: "O provedor retornou uma resposta incompleta. A tentativa foi preservada para conferência; não gere outra cobrança até verificar no Mercado Pago.",
      };
    }

    // A validade vem do provedor (`date_of_expiration`); se ele não devolver,
    // usa o mesmo prazo enviado na criação. Nada de 24h "por margem": a UI
    // mostraria um QR válido por muito mais tempo do que realmente é.
    const providerExpiry = pix.expiresAt ? new Date(pix.expiresAt) : null;
    const expiresAt =
      providerExpiry && !Number.isNaN(providerExpiry.getTime()) && providerExpiry.getTime() > now.getTime()
        ? providerExpiry
        : new Date(now.getTime() + PIX_ORDER_EXPIRY_MINUTES * 60_000);

    await db.payment.update({
      where: { id: payment.id },
      data: {
        providerOrderId: order.id,
        providerPaymentId: pix.id || null,
        providerStatus: order.status,
        providerStatusDetail: order.statusDetail,
        pixCode: pix.qrCode,
        pixQrBase64: pix.qrCodeBase64,
        pixTicketUrl: pix.ticketUrl,
        pixExpiresAt: expiresAt,
      },
    });

    await audit({
      companyId,
      actorUserId: session.user.id,
      action: "payment.pix_order_created",
      entity: "Payment",
      entityId: payment.id,
      metadata: { amount: amountCents, providerOrderId: order.id, providerStatus: order.status },
    });

    revalidateBilling();
    return {
      success: isPixTestScenario
        ? "Simulação Pix de teste criada por R$ 50,00. Não escaneie o QR Code: o Mercado Pago aprova este cenário automaticamente. Aguarde alguns segundos e clique em verificar."
        : "Cobrança Pix gerada. O acesso é liberado automaticamente assim que o Mercado Pago confirmar o pagamento.",
    };
  } catch (error) {
    // Timeout/5xx: o provedor pode ter criado a order. Apagar o Payment aqui
    // perderia a referência e deixaria uma cobrança órfã que nunca ativa.
    const uncertain =
      error instanceof MercadoPagoError &&
      (error.code === "timeout" || error.code === "network_error" || (error.status ?? 0) >= 500);

    const providerFailure =
      error instanceof MercadoPagoError ? extractProviderPixFailure(error) : null;
    const providerDigest =
      error instanceof MercadoPagoError ? extractProviderErrorDigest(error) : null;
    const digestSummary = digestSummaryForNotes(providerDigest);

    if (providerFailure) {
      // A API devolveu uma order e uma transação mesmo com HTTP 402.
      // Preserva ambos os IDs para consulta posterior; apagar o Payment local
      // faria a order ficar órfã e impediria a conciliação pelo webhook.
      await db.payment
        .update({
          where: { id: payment.id },
          data: {
            status: "RECUSADO",
            providerOrderId: providerFailure.orderId,
            providerPaymentId: providerFailure.paymentId,
            providerStatus: "failed",
            providerStatusDetail: providerFailure.statusDetail,
            notes: digestSummary
              ? `Order Pix retornada com falha de processamento; provedor: ${digestSummary}. Consultar no Mercado Pago antes de nova tentativa.`
              : "Order Pix retornada com falha de processamento; consultar no Mercado Pago antes de nova tentativa.",
          },
        })
        .catch(() => undefined);
    } else if (uncertain) {
      await db.payment
        .update({
          where: { id: payment.id },
          data: { notes: "Falha incerta ao criar a order Pix; conferir no provedor." },
        })
        .catch(() => undefined);
    } else {
      await db.payment.delete({ where: { id: payment.id } }).catch(() => undefined);
    }

    // Em 402 com order criada, coleta diagnóstico da conta vendedora e relê a
    // order no provedor para registrar o motivo real (sem credenciais/PII).
    let providerAccount: Awaited<ReturnType<typeof collectMercadoPagoAccountDiagnostics>> | null = null;
    let providerOrderState: { status: string; statusDetail: string | null; paymentStatusDetail: string | null } | null = null;
    if (providerFailure) {
      providerAccount = await collectMercadoPagoAccountDiagnostics({
        payerEmail: session.user.email,
      }).catch(() => null);
      providerOrderState = await getOrder(providerFailure.orderId)
        .then((order) => ({
          status: order.status,
          statusDetail: order.statusDetail,
          paymentStatusDetail: order.payments[0]?.statusDetail ?? null,
        }))
        .catch(() => null);
    }

    console.error(
      "[billing] falha ao criar order Pix",
      JSON.stringify({
        httpStatus: error instanceof MercadoPagoError ? error.status : null,
        providerOrderId: providerFailure?.orderId ?? null,
        providerPaymentId: providerFailure?.paymentId ?? null,
        providerStatusDetail: providerFailure?.statusDetail ?? null,
        providerErrorCode: providerDigest?.code ?? null,
        providerErrorMessage: providerDigest?.message ?? null,
        providerErrorDetails: providerDigest?.details ?? [],
        providerRequestId: error instanceof MercadoPagoError ? error.requestId : null,
        providerOrderState,
        providerAccount,
        deviceIdSent: Boolean(deviceId),
        uncertain,
      }),
    );
    return {
      error: providerFailure
        ? describeProviderError(error)
        : uncertain
          ? "O Mercado Pago não confirmou a criação da cobrança. Aguarde alguns instantes e verifique antes de gerar outra — isso evita cobrança duplicada."
          : describeProviderError(error),
    };
  }
}

/**
 * Fallback do webhook: consulta a order na hora.
 *
 * A decisão é a mesma do webhook (`processWebhook`), então não existe caminho
 * que libere acesso sem confirmação do provedor.
 */
export async function refreshPixOrderAction(
  _prev: BillingState,
  _formData: FormData,
): Promise<BillingState> {
  const { companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };
  if (!MP_PIX_ORDERS_ENABLED) return { error: unavailableMessage(PIX_NOT_CONFIGURED) };

  const pending = await db.payment.findFirst({
    where: {
      companyId,
      provider: PIX_PROVIDER,
      method: "PIX",
      // Cobrança expirada localmente ainda pode ter sido paga no provedor.
      status: { in: ["PENDENTE", "RECUSADO"] },
      providerOrderId: { not: null },
      createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, providerOrderId: true, status: true },
  });

  if (!pending?.providerOrderId) {
    return { info: "Não há cobrança Pix recente. Gere um novo QR Code." };
  }

  try {
    // Confere antes se o pagamento já foi confirmado por outro caminho.
    const current = await db.payment.findUnique({ where: { id: pending.id }, select: { status: true } });
    if (current?.status === "CONFIRMADO") {
      revalidateBilling();
      return { success: "Este pagamento já foi confirmado." };
    }

    const result = await processWebhook({ topic: "order", resourceId: pending.providerOrderId });

    if (result === "ativado" || result === "ja_confirmado") {
      revalidateBilling();
      return { success: "Pagamento confirmado! Assinatura ativada." };
    }
    if (result === "pedido_rejected") {
      revalidateBilling();
      return { error: "A cobrança foi recusada ou cancelada. Gere um novo QR Code." };
    }
    if (result === "pedido_review") {
      return { info: "O pagamento está em análise pelo provedor. Aguarde a confirmação." };
    }

    return {
      info: "Ainda não identificamos o pagamento. Se você acabou de pagar, aguarde alguns instantes e verifique de novo.",
    };
  } catch (error) {
    console.error("[billing] falha ao consultar order", error instanceof Error ? error.message : "erro");
    return { error: "Não foi possível consultar o pagamento agora. Tente novamente em instantes." };
  }
}

/* --------------------------------------------------------------- Cartão --- */

const cardTokenSchema = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const token = value.trim();
  if (token.length < 8 || token.length > 300) return null;
  return token;
};

/** Cadastra o cartão uma única vez e cria a assinatura recorrente no provedor. */
export async function subscribeWithCardAction(
  _prev: BillingState,
  formData: FormData,
): Promise<BillingState> {
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };
  if (!MP_CARD_RECURRING_ENABLED) return { error: unavailableMessage(CARD_NOT_CONFIGURED) };

  const limit = await consumeRateLimit(`card-subscribe:${companyId}`, 5, 15 * 60);
  if (!limit.ok) {
    return { error: "Muitas tentativas em pouco tempo. Aguarde alguns minutos." };
  }

  const cardToken = cardTokenSchema(formData.get("cardToken"));
  const paymentMethodId = String(formData.get("paymentMethodId") ?? "").trim().slice(0, 40);
  const cardBrand = String(formData.get("cardBrand") ?? "").trim().slice(0, 40) || paymentMethodId || null;
  const last4Raw = String(formData.get("cardLast4") ?? "").replace(/\D/g, "").slice(-4);
  // Sinais antifraude coletados no navegador (opcionais; nunca vão para log).
  const deviceId = deviceIdentifierFromForm(formData.get("deviceId"));
  const deviceSessionId = deviceIdentifierFromForm(formData.get("deviceSessionId"));

  if (!cardToken) {
    return { error: "O cartão não foi tokenizado corretamente. Preencha os dados novamente." };
  }
  if (!paymentMethodId) {
    return { error: "Não foi possível identificar a bandeira do cartão. Tente novamente." };
  }

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Não encontramos a assinatura desta empresa." };
  if (!canStartRecurring(subscription)) {
    return { error: "Já existe uma assinatura recorrente ativa. Cancele a atual antes de cadastrar outro cartão." };
  }

  try {
    const created = await startRecurringSubscription({
      companyId,
      payerEmail: session.user.email,
      cardTokenId: cardToken,
      cardBrand,
      cardLast4: validLast4(last4Raw),
      actorUserId: session.user.id,
      ...(deviceId ? { deviceId } : {}),
      ...(deviceSessionId ? { deviceSessionId } : {}),
    });

    if (!created.ok) return { error: created.reason };

    // A primeira cobrança pode já estar aprovada: concilia na hora, sem
    // confiar na volta do navegador.
    const fresh = await db.subscription.findUnique({ where: { companyId } });
    if (fresh) {
      await reconcileRecurringSubscription(fresh).catch(() => undefined);
    }

    revalidateBilling();
    return {
      success:
        "Cartão cadastrado. A cobrança recorrente foi criada no Mercado Pago; o acesso é liberado assim que o pagamento for aprovado.",
    };
  } catch (error) {
    const providerInfo =
      error instanceof MercadoPagoError ? providerErrorInfo(error) : null;
    console.error(
      "[billing] falha ao criar assinatura",
      JSON.stringify({
        httpStatus: error instanceof MercadoPagoError ? error.status : null,
        providerCode: providerInfo?.code ?? null,
        providerMessage: (providerInfo?.message ?? (error instanceof Error ? error.message : "erro")).slice(0, 200),
        providerRequestId: error instanceof MercadoPagoError ? error.requestId : null,
        deviceIdSent: Boolean(deviceId),
        deviceSessionIdSent: Boolean(deviceSessionId),
      }),
    );
    return { error: describeCardSubscriptionError(error) };
  }
}

function validLast4(value: string): string | null {
  return /^\d{4}$/.test(value) ? value : null;
}

/** Encerra as cobranças futuras mantendo o acesso até o fim do período pago. */
export async function cancelRecurringAction(
  _prev: BillingState,
  _formData: FormData,
): Promise<BillingState> {
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription?.providerPreapprovalId) {
    return { error: "Esta empresa não possui assinatura recorrente para cancelar." };
  }

  // R5/R7: assinatura simulada do Preview é cancelada localmente; qualquer
  // outra exige ambiente apto (billingReady) antes de falar com o provedor.
  const simulated = isPreviewSimulationId(subscription.providerPreapprovalId);
  if (!simulated && !MERCADOPAGO_BILLING_READY) {
    return { error: unavailableMessage(CARD_NOT_CONFIGURED) };
  }

  try {
    const result = await cancelRecurringSubscription({
      companyId,
      actorUserId: session.user.id,
    });
    if (!result.ok) return { error: result.reason };

    revalidateBilling();
    if (simulated) {
      return { success: "Simulação local cancelada. Nenhuma cobrança foi enviada ao Mercado Pago." };
    }
    return {
      success: subscription.currentPeriodEnd
        ? `Cobranças futuras encerradas. Seu acesso continua até ${subscription.currentPeriodEnd.toLocaleDateString(
            "pt-BR",
            { timeZone: "America/Sao_Paulo" },
          )}.`
        : "Cobranças futuras encerradas.",
    };
  } catch (error) {
    console.error("[billing] falha ao cancelar recorrência", error instanceof Error ? error.message : "erro");
    return { error: describeProviderError(error) };
  }
}

/**
 * Cancela assinatura sem recorrência (Pix, inclusive assinaturas legadas).
 *
 * Não há cobrança automática para interromper no provedor: o cancelamento
 * registra a decisão, preserva o acesso até o fim do período já pago e não
 * apaga nenhum pagamento. Uma nova cobrança Pix paga depois reabre a
 * assinatura normalmente.
 */
export async function cancelNonRecurringAction(
  _prev: BillingState,
  _formData: FormData,
): Promise<BillingState> {
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Não encontramos a assinatura desta empresa." };
  if (subscription.providerPreapprovalId) {
    return {
      error: "Sua assinatura é recorrente no cartão. Use o cancelamento da cobrança automática.",
    };
  }

  try {
    const result = await cancelNonRecurringSubscription({
      companyId,
      actorUserId: session.user.id,
    });
    if (!result.ok) return { error: result.reason };

    revalidateBilling();
    if (result.alreadyCancelled) {
      return { info: "A assinatura já está cancelada. Nenhuma cobrança nova será gerada." };
    }
    return {
      success: result.keepAccessUntil
        ? `Assinatura cancelada. Nenhuma cobrança nova será gerada e seu acesso continua até ${result.keepAccessUntil.toLocaleDateString(
            "pt-BR",
            { timeZone: "America/Sao_Paulo" },
          )}.`
        : "Assinatura cancelada. O acesso aos módulos foi encerrado e o histórico de pagamentos foi preservado.",
    };
  } catch (error) {
    console.error("[billing] falha ao cancelar assinatura", error instanceof Error ? error.message : "erro");
    return { error: "Não foi possível cancelar a assinatura agora. Tente novamente em instantes." };
  }
}

/** Atualiza o estado da recorrência no provedor (consulta segura, sem liberar acesso). */
export async function syncRecurringStatusAction(
  _prev: BillingState,
  _formData: FormData,
): Promise<BillingState> {
  const { companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription?.providerPreapprovalId) return { info: "Nenhuma assinatura recorrente cadastrada." };

  const simulated = isPreviewSimulationId(subscription.providerPreapprovalId);
  if (!simulated && !MERCADOPAGO_BILLING_READY) {
    return { error: unavailableMessage(CARD_NOT_CONFIGURED) };
  }

  try {
    const synced = await syncPreapproval(subscription);
    revalidateBilling();
    return {
      info: synced.simulated
        ? `Simulação local (sem provedor): ${synced.status ?? "desconhecido"}.`
        : `Estado atualizado no provedor: ${synced.status ?? "desconhecido"}.`,
    };
  } catch (error) {
    console.error("[billing] falha ao sincronizar", error instanceof Error ? error.message : "erro");
    return { error: describeProviderError(error) };
  }
}

/* -------------------------------- Simulador Preview (sem provedor) --- */

function assertPreviewSimulation() {
  if (!PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED) {
    throw new Error("Simulador disponível somente no Preview.");
  }
}

/** Cria uma assinatura local fictícia e confirma a primeira mensalidade. */
export async function startPreviewSubscriptionSimulationAction(): Promise<BillingState> {
  assertPreviewSimulation();
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Assinatura não encontrada." };

  const simulatedId = buildPreviewSimulationId(subscription.id);
  if (isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return { info: "A simulação já está configurada. Use os controles abaixo para testar a renovação." };
  }
  if (subscription.providerPreapprovalId) {
    return { error: "Esta assinatura já possui um vínculo de recorrência. Não vamos substituí-lo durante a simulação." };
  }

  const payment = await db.payment.create({
    data: {
      companyId,
      subscriptionId: subscription.id,
      amountCents: subscription.amountCents,
      method: "CARTAO",
      status: "PENDENTE",
      provider: "preview_simulation",
      notes: "SIMULAÇÃO Preview: primeira mensalidade.",
    },
  });

  await db.subscription.update({
    where: { id: subscription.id },
    data: {
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: simulatedId,
      providerStatus: "authorized",
      cardBrand: "SIMULADO",
      cardLast4: "0000",
      nextChargeAt: new Date(Date.now() + 30 * 86_400_000),
      cancelAtPeriodEnd: false,
    },
  });

  const result = await activatePayment({
    companyId,
    subscriptionId: subscription.id,
    paymentId: payment.id,
    amountCents: payment.amountCents,
    paidAt: new Date(),
    confirmedById: session.user.id,
    source: "check",
    method: "CARTAO",
    reference: simulatedId,
    notes: "SIMULAÇÃO Preview: primeira mensalidade aprovada.",
  });

  if (!result.activated) return { error: "Não foi possível ativar a assinatura simulada." };
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "subscription.preview_simulation_started",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: { amount: payment.amountCents },
  });
  revalidateBilling();
  return { success: "Assinatura simulada ativada. Nenhuma cobrança foi enviada ao Mercado Pago." };
}

/** Simula uma renovação recusada e vence o período para testar o bloqueio. */
export async function failPreviewSubscriptionRenewalAction(): Promise<BillingState> {
  assertPreviewSimulation();
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription || !isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return { error: "Inicie a simulação antes de testar uma renovação." };
  }

  await db.payment.create({
    data: {
      companyId,
      subscriptionId: subscription.id,
      amountCents: subscription.amountCents,
      method: "CARTAO",
      status: "RECUSADO",
      provider: "preview_simulation",
      providerStatus: "rejected",
      notes: "SIMULAÇÃO Preview: renovação recusada.",
    },
  });

  // Expira além do limite máximo de tolerância (30 dias) para garantir o bloqueio no teste.
  const expiredAt = new Date(Date.now() - 31 * 86_400_000);
  await db.subscription.update({
    where: { id: subscription.id },
    data: {
      status: "VENCIDA",
      providerStatus: "rejected",
      currentPeriodEnd: expiredAt,
      nextChargeAt: null,
      suspendedAt: expiredAt,
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "subscription.preview_simulation_renewal_failed",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: { simulatedStatus: "rejected" },
  });
  revalidateBilling();
  return { success: "Renovação simulada como recusada. O período venceu e o acesso deve ficar bloqueado." };
}

/** Simula uma nova cobrança aprovada usando o serviço real de ativação. */
export async function approvePreviewSubscriptionRenewalAction(): Promise<BillingState> {
  assertPreviewSimulation();
  const { session, companyId, isManager } = await currentCompany();
  if (!isManager) return { error: NOT_MANAGER };

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription || !isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return { error: "Inicie a simulação antes de testar uma renovação." };
  }

  const payment = await db.payment.create({
    data: {
      companyId,
      subscriptionId: subscription.id,
      amountCents: subscription.amountCents,
      method: "CARTAO",
      status: "PENDENTE",
      provider: "preview_simulation",
      providerStatus: "approved",
      notes: "SIMULAÇÃO Preview: renovação aprovada.",
    },
  });

  await db.subscription.update({
    where: { id: subscription.id },
    data: {
      providerStatus: "authorized",
      nextChargeAt: new Date(Date.now() + 30 * 86_400_000),
      suspendedAt: null,
    },
  });

  const result = await activatePayment({
    companyId,
    subscriptionId: subscription.id,
    paymentId: payment.id,
    amountCents: payment.amountCents,
    paidAt: new Date(),
    confirmedById: session.user.id,
    source: "check",
    method: "CARTAO",
    reference: subscription.providerPreapprovalId,
    notes: "SIMULAÇÃO Preview: renovação aprovada.",
  });

  if (!result.activated) return { error: "Não foi possível aplicar a renovação simulada." };
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "subscription.preview_simulation_renewal_approved",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: { amount: payment.amountCents },
  });
  revalidateBilling();
  return { success: "Renovação simulada aprovada. O acesso foi liberado por mais um período." };
}
