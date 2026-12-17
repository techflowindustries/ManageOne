import "server-only";
import { createHash } from "node:crypto";
import type { Subscription } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import {
  APP_URL,
  IS_PREVIEW_DEPLOYMENT,
  MERCADOPAGO_BILLING_READY,
  MERCADOPAGO_WEBHOOK_URL,
  MP_PREAPPROVAL_NOTIFICATION_URL_ENABLED,
  PLAN_NAME,
} from "@/lib/config";
import { evaluateProviderOperationGate } from "@/lib/payments/environment";
import { isPreviewSimulationId } from "@/lib/payments/preview-simulation";
import { MercadoPagoError } from "@/lib/payments/mercadopago/client";
import { activatePayment, updatePaymentProviderState } from "@/lib/payments/activate";
import {
  canStartRecurring,
  isRecurringActive,
  planNonRecurringCancellation,
} from "@/lib/payments/billing-rules";
import { decideRecurringActivation, mapPreapprovalStatus } from "@/lib/payments/status";
import {
  mirrorPreapprovalState,
  recordRecurringCancellation,
} from "@/lib/payments/preapproval-mirror";
import {
  createPreapproval,
  getAuthorizedPayment,
  getPreapproval,
  searchAuthorizedPayments,
  searchPreapprovals,
  updatePreapprovalStatus,
  type PreapprovalSnapshot,
} from "@/lib/payments/mercadopago/preapprovals";
import { getPayment } from "@/lib/payments/mercadopago/payments";

/**
 * Assinatura recorrente (cartão de crédito).
 *
 * Regras que não podem ser quebradas:
 * - o cartão nunca chega ao servidor: só o token de uso único;
 * - criar a assinatura ≠ liberar acesso. A liberação exige uma cobrança
 *   efetivamente aprovada, conferida no pagamento subjacente;
 * - uma empresa tem no máximo uma recorrência ativa;
 * - cancelar encerra as cobranças futuras e preserva o período já pago.
 */

export type RecurringActionResult =
  | { ok: true; preapprovalId: string; status: string; nextChargeAt: Date | null }
  | { ok: false; reason: string };

export type NonRecurringCancellationResult =
  | {
      ok: true;
      alreadyCancelled: boolean;
      status: string;
      cancelAtPeriodEnd: boolean;
      /** Fim do período pago que continua liberado, ou `null` se encerrou agora. */
      keepAccessUntil: Date | null;
    }
  | { ok: false; reason: string };

export type ApplyChargeResult =
  | { applied: true; activated: boolean; reason: string }
  | { applied: false; reason: string };

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const PROVIDER_UNAVAILABLE_REASON =
  "A cobrança automática está indisponível por uma inconsistência na configuração do ambiente. Fale com o suporte.";

/**
 * Gate das operações de recorrência que falam com o provedor (R5).
 *
 * `billingReady` já é `false` quando o `MERCADOPAGO_ENV` está ausente/inválido,
 * faltam credenciais ou a Preview está com credencial declarada de produção.
 * Cancelar/sincronizar no Preview de teste continua permitido porque usa
 * credencial de teste e banco isolado; o cron tem portão próprio mais rígido.
 */
function recurringProviderGate() {
  return evaluateProviderOperationGate({
    billingReady: MERCADOPAGO_BILLING_READY,
    isPreviewDeployment: IS_PREVIEW_DEPLOYMENT,
    allowInPreview: true,
  });
}

/**
 * Impressão digital do token de cartão, usada só como chave de idempotência.
 *
 * Repetir a mesma chamada (duplo clique, retry) devolve a **mesma** assinatura
 * no provedor; um cartão diferente gera outra chave. O token em si nunca é
 * gravado, registrado em log ou devolvido — apenas um hash truncado vai no
 * header `X-Idempotency-Key`.
 */
function tokenFingerprint(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 24);
}

/**
 * Recupera uma assinatura autorizada que já existe no provedor.
 *
 * Cenário real: o `POST /preapproval` é aceito, mas a resposta se perde
 * (timeout/queda do processo). Sem esta busca, o próximo clique criaria uma
 * **segunda** recorrência e a empresa pagaria duas mensalidades.
 *
 * `pending` não é adotada: sem a autorização concluída ela não deve cobrar, e
 * é encerrada antes de criar a nova. Apenas `authorized` vale como viva.
 */
async function recoverAuthorizedPreapproval(input: {
  companyId: string;
  currentId: string | null;
}): Promise<{ ok: true; chosen: PreapprovalSnapshot | null } | { ok: false }> {
  let found: PreapprovalSnapshot[];
  try {
    found = await searchPreapprovals({ externalReference: input.companyId, limit: 20 });
  } catch (error) {
    console.error(
      "[billing] falha ao procurar recorrência existente",
      error instanceof Error ? error.message : "erro",
    );
    return { ok: false };
  }

  const live = found.filter((item) => {
    if (!item.id) return false;
    const status = item.status.trim().toLowerCase();
    return status === "authorized" || status === "pending";
  });

  const chosen =
    live.find(
      (item) =>
        item.id === input.currentId && item.status.trim().toLowerCase() === "authorized",
    ) ?? live.find((item) => item.status.trim().toLowerCase() === "authorized") ?? null;

  // Qualquer outra assinatura viva (inclusive `pending` de uma tentativa
  // anterior) é encerrada para não cobrar em paralelo.
  for (const item of live) {
    if (chosen && item.id === chosen.id) continue;
    await updatePreapprovalStatus(item.id, "cancelled").catch(() => undefined);
  }

  return { ok: true, chosen };
}

/** Cria a assinatura no provedor e guarda o vínculo local. */
export async function startRecurringSubscription(input: {
  companyId: string;
  payerEmail: string;
  cardTokenId: string;
  cardBrand?: string | null;
  cardLast4?: string | null;
  actorUserId: string;
  /** Identificadores de dispositivo do navegador (opcionais; nunca logar). */
  deviceId?: string | null;
  deviceSessionId?: string | null;
}): Promise<RecurringActionResult> {
  const subscription = await db.subscription.findUnique({ where: { companyId: input.companyId } });
  if (!subscription) return { ok: false, reason: "Assinatura não encontrada para esta empresa." };
  if (!canStartRecurring(subscription)) {
    return {
      ok: false,
      reason: "Já existe uma assinatura recorrente ativa. Cancele a atual antes de cadastrar outro cartão.",
    };
  }
  if (!recurringProviderGate().allowed) {
    return { ok: false, reason: PROVIDER_UNAVAILABLE_REASON };
  }

  const recovery = await recoverAuthorizedPreapproval({
    companyId: input.companyId,
    currentId: subscription.providerPreapprovalId,
  });
  if (!recovery.ok) {
    return {
      ok: false,
      reason:
        "Não foi possível confirmar se já existe uma assinatura no provedor. Tente novamente em instantes para não arriscar uma cobrança duplicada.",
    };
  }

  if (recovery.chosen) {
    const adopted = recovery.chosen;
    const nextChargeAt = parseDate(adopted.nextPaymentDate);
    const claimed = await db.subscription.updateMany({
      where: { id: subscription.id, providerPreapprovalId: subscription.providerPreapprovalId },
      data: {
        billingMode: "CARD_RECURRING",
        providerPreapprovalId: adopted.id,
        providerStatus: adopted.status,
        cardBrand: adopted.paymentMethodId ?? subscription.cardBrand,
        nextChargeAt,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      },
    });

    if (claimed.count !== 1) {
      const fresh = await db.subscription.findUnique({
        where: { id: subscription.id },
        select: { providerPreapprovalId: true },
      });
      if (fresh?.providerPreapprovalId !== adopted.id) {
        return {
          ok: false,
          reason: "Outra assinatura recorrente foi registrada ao mesmo tempo. Atualize a página.",
        };
      }
    }

    await audit({
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: "subscription.card_recurring_recovered",
      entity: "Subscription",
      entityId: subscription.id,
      metadata: {
        providerPreapprovalId: adopted.id,
        providerStatus: adopted.status,
        nextChargeAt: nextChargeAt?.toISOString() ?? null,
      },
    });

    return { ok: true, preapprovalId: adopted.id, status: adopted.status, nextChargeAt };
  }

  // Nenhuma preapproval autorizada: encerra a antiga que não chegou a ser
  // autorizada (pending, paused ou estado desconhecido) para não deixar duas
  // recorrências vivas no provedor.
  const previousStatus = (subscription.providerStatus ?? "").trim().toLowerCase();
  if (
    subscription.providerPreapprovalId &&
    !["authorized", "cancelled", "finished"].includes(previousStatus)
  ) {
    await updatePreapprovalStatus(subscription.providerPreapprovalId, "cancelled").catch(
      () => undefined,
    );
  }

  const preapproval = await createPreapproval({
    externalReference: input.companyId,
    payerEmail: input.payerEmail,
    cardTokenId: input.cardTokenId,
    amountCents: subscription.amountCents,
    reason: `${PLAN_NAME} - mensalidade`.slice(0, 60),
    backUrl: `${APP_URL}/assinatura`,
    ...(MP_PREAPPROVAL_NOTIFICATION_URL_ENABLED
      ? { notificationUrl: MERCADOPAGO_WEBHOOK_URL }
      : {}),
    idempotencyKey: `preapproval-${input.companyId}-${tokenFingerprint(input.cardTokenId)}`,
    ...(input.deviceId ? { deviceId: input.deviceId } : {}),
    ...(input.deviceSessionId ? { deviceSessionId: input.deviceSessionId } : {}),
  });

  if (!preapproval.id) {
    return { ok: false, reason: "O provedor não devolveu o identificador da assinatura." };
  }

  const nextChargeAt = parseDate(preapproval.nextPaymentDate);

  /**
   * Reivindicação otimista do vínculo local.
   *
   * Duas abas (ou dois cliques) podem criar duas preapprovals com tokens
   * distintos. Só a primeira grava o vínculo; a outra cai no `count !== 1` e
   * **cancela no provedor** a assinatura que acabou de criar, para não deixar
   * uma cobrança recorrente órfã.
   */
  const claimed = await db.subscription.updateMany({
    where: { id: subscription.id, providerPreapprovalId: subscription.providerPreapprovalId },
    data: {
      billingMode: "CARD_RECURRING",
      providerPreapprovalId: preapproval.id,
      providerStatus: preapproval.status,
      cardBrand: input.cardBrand ?? preapproval.paymentMethodId ?? subscription.cardBrand,
      cardLast4: input.cardLast4?.replace(/\D/g, "").slice(-4) || subscription.cardLast4,
      nextChargeAt,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
    },
  });

  if (claimed.count !== 1) {
    const fresh = await db.subscription.findUnique({
      where: { id: subscription.id },
      select: { providerPreapprovalId: true },
    });

    // Mesmo token ⇒ o provedor devolveu a mesma assinatura: foi o outro
    // caminho que gravou. Nada a desfazer.
    if (fresh?.providerPreapprovalId === preapproval.id) {
      return { ok: true, preapprovalId: preapproval.id, status: preapproval.status, nextChargeAt };
    }

    await updatePreapprovalStatus(preapproval.id, "cancelled").catch(() => undefined);
    return {
      ok: false,
      reason: "Outra assinatura recorrente foi registrada ao mesmo tempo. Atualize a página.",
    };
  }

  await audit({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: "subscription.card_recurring_created",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: {
      providerPreapprovalId: preapproval.id,
      providerStatus: preapproval.status,
      amount: subscription.amountCents,
      nextChargeAt: nextChargeAt?.toISOString() ?? null,
    },
  });

  return { ok: true, preapprovalId: preapproval.id, status: preapproval.status, nextChargeAt };
}

/** Cancela a recorrência no provedor e mantém o acesso até o fim do período pago. */
export async function cancelRecurringSubscription(input: {
  companyId: string;
  actorUserId: string | null;
  byAdmin?: boolean;
}): Promise<RecurringActionResult> {
  const subscription = await db.subscription.findUnique({ where: { companyId: input.companyId } });
  if (!subscription) return { ok: false, reason: "Assinatura não encontrada para esta empresa." };
  if (!subscription.providerPreapprovalId) {
    return { ok: false, reason: "Esta empresa não possui assinatura recorrente no provedor." };
  }

  // R7: assinatura simulada do Preview não existe no Mercado Pago. O
  // cancelamento é local e nunca monta `PUT /preapproval/preview_sim_...`.
  const simulated = isPreviewSimulationId(subscription.providerPreapprovalId);
  if (!simulated && !recurringProviderGate().allowed) {
    return { ok: false, reason: PROVIDER_UNAVAILABLE_REASON };
  }

  const now = new Date();
  const alreadyCancelled =
    (subscription.providerStatus ?? "").toLowerCase() === "cancelled" || subscription.cancelAtPeriodEnd;

  if (!alreadyCancelled && !simulated) {
    await updatePreapprovalStatus(subscription.providerPreapprovalId, "cancelled");
  }

  // Escrita condicionada ao período lido: se um pagamento renovou a assinatura
  // durante a chamada ao provedor, o período novo é relido antes de decidir se
  // encerra na hora ou preserva o acesso (nunca marca CANCELADA um período pago).
  const written = await recordRecurringCancellation({
    subscription,
    now,
    alreadyCancelled,
  });
  if (!written.ok) {
    return { ok: false, reason: "A assinatura foi alterada por outra operação. Atualize a página." };
  }

  await audit({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: simulated
      ? input.byAdmin
        ? "subscription.preview_simulation_cancelled_by_admin"
        : "subscription.preview_simulation_cancelled"
      : input.byAdmin
        ? "subscription.card_recurring_cancelled_by_admin"
        : "subscription.card_recurring_cancelled",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: {
      providerPreapprovalId: subscription.providerPreapprovalId,
      keepAccessUntil:
        written.closeNow || !written.currentPeriodEnd
          ? null
          : written.currentPeriodEnd.toISOString(),
      ...(simulated ? { previewSimulation: true } : {}),
    },
  });

  return {
    ok: true,
    preapprovalId: subscription.providerPreapprovalId,
    status: "cancelled",
    nextChargeAt: null,
  };
}

/**
 * Cancela assinatura sem recorrência (Pix, inclusive o modo legado `PIX_MANUAL`).
 *
 * Não há preapproval nem cobrança futura no provedor para interromper: o
 * cancelamento só registra a decisão localmente. Regras:
 * - mantém o acesso até `currentPeriodEnd` com `cancelAtPeriodEnd: true`;
 * - encerra na hora (status `CANCELADA`) apenas se o período já venceu;
 * - nunca toca em `Payment`: o histórico financeiro é preservado;
 * - é idempotente e usa `updateMany` condicionado para não sobrescrever uma
 *   alteração concorrente (ex.: pagamento que renovou o período).
 */
export async function cancelNonRecurringSubscription(input: {
  companyId: string;
  actorUserId: string | null;
  byAdmin?: boolean;
}): Promise<NonRecurringCancellationResult> {
  const subscription = await db.subscription.findUnique({ where: { companyId: input.companyId } });
  if (!subscription) return { ok: false, reason: "Assinatura não encontrada para esta empresa." };
  if (subscription.providerPreapprovalId) {
    return {
      ok: false,
      reason: "Esta empresa possui cobrança recorrente; use o cancelamento da recorrência.",
    };
  }

  const now = new Date();
  const plan = planNonRecurringCancellation(subscription, now);

  if (!plan) {
    const end = subscription.currentPeriodEnd;
    const keepAccessUntil =
      subscription.status !== "CANCELADA" && end && end.getTime() > now.getTime() ? end : null;
    return {
      ok: true,
      alreadyCancelled: true,
      status: subscription.status,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      keepAccessUntil,
    };
  }

  const updated = await db.subscription.updateMany({
    where: {
      id: subscription.id,
      companyId: input.companyId,
      providerPreapprovalId: null,
      cancelAtPeriodEnd: false,
      status: { not: "CANCELADA" },
    },
    data: {
      cancelAtPeriodEnd: !plan.closeNow,
      cancelledAt: subscription.cancelledAt ?? now,
      nextChargeAt: null,
      ...(plan.closeNow ? { status: "CANCELADA" as const } : {}),
    },
  });
  if (updated.count !== 1) {
    return { ok: false, reason: "A assinatura foi alterada por outra operação. Atualize a página." };
  }

  await audit({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: input.byAdmin
      ? "subscription.pix_cancelled_by_admin"
      : "subscription.pix_cancelled",
    entity: "Subscription",
    entityId: subscription.id,
    metadata: {
      billingMode: subscription.billingMode,
      keepAccessUntil: plan.keepAccessUntil?.toISOString() ?? null,
      closedImmediately: plan.closeNow,
    },
  });

  return {
    ok: true,
    alreadyCancelled: false,
    status: plan.closeNow ? "CANCELADA" : subscription.status,
    cancelAtPeriodEnd: !plan.closeNow,
    keepAccessUntil: plan.keepAccessUntil,
  };
}

/**
 * Confere a assinatura no provedor e atualiza o espelho local.
 * Não libera acesso: isso é feito por `applyAuthorizedPayment`.
 */
export async function syncPreapproval(subscription: Subscription): Promise<{
  status: string | null;
  nextChargeAt: Date | null;
  simulated?: boolean;
}> {
  if (!subscription.providerPreapprovalId) return { status: null, nextChargeAt: null };

  // R7: o identificador `preview_sim_*` é local; consultar o provedor geraria
  // `GET /preapproval/preview_sim_...` e um 404 desnecessário. Devolve o
  // espelho local sem tocar na rede nem regravar o banco.
  if (isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return {
      status: subscription.providerStatus,
      nextChargeAt: subscription.nextChargeAt,
      simulated: true,
    };
  }

  if (!recurringProviderGate().allowed) {
    throw new MercadoPagoError(PROVIDER_UNAVAILABLE_REASON, null, "not_configured");
  }

  const preapproval = await getPreapproval(subscription.providerPreapprovalId);
  const nextChargeAt = parseDate(preapproval.nextPaymentDate);
  const mapped = mapPreapprovalStatus(preapproval.status);
  const now = new Date();

  const updated = await mirrorPreapprovalState({
    subscription,
    providerStatus: preapproval.status,
    nextChargeAt,
    mapped,
    now,
  });
  if (!updated) {
    // A assinatura mudou de vínculo (ou sumiu) durante a consulta: devolve o
    // espelho local atual em vez de aplicar o status da preapproval antiga.
    const fresh = await db.subscription.findUnique({ where: { id: subscription.id } });
    return {
      status: fresh?.providerStatus ?? null,
      nextChargeAt: fresh?.nextChargeAt ?? null,
    };
  }

  return { status: preapproval.status, nextChargeAt };
}

/**
 * Aplica uma cobrança recorrente.
 *
 * `authorized_payment.status` não é prova de pagamento: buscamos o pagamento
 * subjacente e exigimos `approved`, valor exato em BRL e cobrança ainda não
 * aplicada. Após cancelamento local, só honramos aprovação anterior ao instante
 * de cancelamento registrado; cancelamentos externos sem timestamp confiável
 * permanecem bloqueados.
 */
export async function applyAuthorizedPayment(input: {
  subscription: Subscription;
  authorizedPaymentId: string;
  preapprovalStatus: string;
}): Promise<ApplyChargeResult> {
  const { subscription } = input;
  if (!subscription.providerPreapprovalId) return { applied: false, reason: "sem_recorrencia" };
  if (isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return { applied: false, reason: "preview_simulation" };
  }

  const charge = await getAuthorizedPayment(input.authorizedPaymentId);
  if (charge.preapprovalId && charge.preapprovalId !== subscription.providerPreapprovalId) {
    return { applied: false, reason: "assinatura_divergente" };
  }
  if (!charge.paymentId) {
    // Cobrança sem pagamento associado (ex.: tentativa que nem chegou ao cartão).
    return { applied: false, reason: "sem_pagamento" };
  }

  const providerPayment = await getPayment(charge.paymentId);

  let payment =
    (await db.payment.findUnique({ where: { providerAuthorizedPaymentId: charge.id } })) ?? null;

  if (!payment) {
    try {
      payment = await db.payment.create({
        data: {
          companyId: subscription.companyId,
          subscriptionId: subscription.id,
          amountCents: subscription.amountCents,
          method: "CARTAO",
          status: "PENDENTE",
          provider: "mercadopago",
          providerAuthorizedPaymentId: charge.id,
          providerStatus: providerPayment.status,
          providerStatusDetail: providerPayment.statusDetail,
          notes: "Cobrança recorrente Mercado Pago.",
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      payment = await db.payment.findUnique({ where: { providerAuthorizedPaymentId: charge.id } });
    }
  }

  if (!payment) return { applied: false, reason: "cobranca_nao_registrada" };

  const decision = decideRecurringActivation({
    preapprovalStatus: input.preapprovalStatus,
    paymentStatus: providerPayment.status,
    paymentApprovedAt: providerPayment.dateApproved,
    cancelledAt: subscription.cancelledAt,
    externalReference: providerPayment.externalReference,
    paidAmountCents: providerPayment.amountCents,
    currencyId: providerPayment.currencyId,
    payment: { status: payment.status, amountCents: payment.amountCents },
  });

  if (decision.action === "ignore") {
    const normalized = providerPayment.status.trim().toLowerCase();
    const rejected = ["rejected", "cancelled", "refunded", "charged_back"].includes(normalized);
    // Estorno/chargeback de cobrança já confirmada também passa por aqui; o
    // serviço registra o status sem apagar o período pago.
    await updatePaymentProviderState({
      paymentId: payment.id,
      companyId: subscription.companyId,
      providerStatus: providerPayment.status,
      providerStatusDetail: providerPayment.statusDetail,
      providerPaymentId: providerPayment.id,
      markRejected: rejected && payment.status !== "CONFIRMADO",
      notes: rejected ? `Cobrança ${providerPayment.status} no provedor.` : undefined,
    });
    return { applied: false, reason: decision.reason };
  }

  const result = await activatePayment({
    companyId: subscription.companyId,
    subscriptionId: subscription.id,
    paymentId: payment.id,
    amountCents: payment.amountCents,
    paidAt: providerPayment.dateApproved ? new Date(providerPayment.dateApproved) : new Date(),
    confirmedById: null,
    source: "webhook",
    method: "CARTAO",
    providerPaymentId: providerPayment.id,
    providerStatus: providerPayment.status,
    providerStatusDetail: providerPayment.statusDetail,
    reference: subscription.providerPreapprovalId,
    // A primeira cobrança recorrente pode ter sido criada como RECUSADO por
    // uma tentativa anterior; o pagamento aprovado prevalece.
    reviveRejected: true,
    // Preserva a fronteira temporal para conciliar outras cobranças anteriores.
    preserveCancellationAt: true,
  });

  return {
    applied: true,
    activated: result.activated,
    reason: result.activated ? "ativado" : "ja_confirmado",
  };
}

/**
 * Conciliação da recorrência de uma empresa: recupera webhook perdido.
 * Segura para rodar quantas vezes for preciso.
 */
export async function reconcileRecurringSubscription(subscription: Subscription): Promise<{
  checked: number;
  activated: number;
  status: string | null;
}> {
  if (isPreviewSimulationId(subscription.providerPreapprovalId)) {
    return { checked: 0, activated: 0, status: subscription.providerStatus };
  }
  if (!isRecurringActive(subscription) && subscription.billingMode !== "CARD_RECURRING") {
    return { checked: 0, activated: 0, status: null };
  }
  if (!recurringProviderGate().allowed) {
    return { checked: 0, activated: 0, status: null };
  }

  const synced = await syncPreapproval(subscription);
  const fresh = await db.subscription.findUnique({ where: { id: subscription.id } });
  if (!fresh?.providerPreapprovalId) {
    return { checked: 0, activated: 0, status: synced.status };
  }

  // Assinatura cancelada/pausada não gera cobrança nova; ainda assim conferimos
  // cobranças emitidas. applyAuthorizedPayment só honra uma aprovação anterior
  // ao cancelamento quando existe timestamp local confiável.
  const charges = await searchAuthorizedPayments(fresh.providerPreapprovalId, 20);
  let activated = 0;

  for (const charge of charges) {
    if (!changeMayHavePayment(charge.status)) continue;
    const result = await applyAuthorizedPayment({
      subscription: fresh,
      authorizedPaymentId: charge.id,
      // A cobrança só é liberada se a assinatura estiver autorizada no provedor.
      preapprovalStatus: synced.status ?? fresh.providerStatus ?? "",
    }).catch(() => ({ applied: false as const, reason: "erro_provedor" }));
    if (result.applied && result.activated) activated += 1;
  }

  return { checked: charges.length, activated, status: synced.status };
}

function changeMayHavePayment(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized === "processed" || normalized === "approved";
}
