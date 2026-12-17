/**
 * Regras puras de cobrança: tolerância de acesso e exclusividade de modo.
 *
 * Sem banco, sem rede e sem "server-only": a tela, as Server Actions e os
 * testes usam exatamente a mesma decisão.
 */

/** `PIX_MANUAL` é o nome interno legado do modo Pix (hoje via Mercado Pago). */
export type BillingModeLike = "PIX_MANUAL" | "CARD_RECURRING";

export type SubscriptionAccessSnapshot = {
  status: "AGUARDANDO_PAGAMENTO" | "ATIVA" | "VENCIDA" | "SUSPENSA" | "CANCELADA";
  currentPeriodEnd: Date | string | null;
};

function toTime(value: Date | string | null): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

/**
 * Define se o cliente pode usar os módulos.
 *
 * `graceDays = 0` mantém o comportamento histórico (bloqueia no vencimento).
 * A tolerância existe para cobrança recorrente: quando o cartão falha, o
 * provedor tenta de novo por alguns dias e o cliente não perde acesso no
 * primeiro erro.
 */
export function hasActiveAccess(
  subscription: SubscriptionAccessSnapshot | null | undefined,
  now: Date,
  graceDays = 0,
): boolean {
  if (!subscription) return false;
  if (subscription.status === "CANCELADA") return false;
  // Assinatura suspensa manualmente pelo administrador continua bloqueada.
  if (subscription.status === "SUSPENSA") return false;

  const end = toTime(subscription.currentPeriodEnd);
  if (end === null) return false;

  const graceMs = Math.max(0, graceDays) * 86_400_000;
  return end + graceMs > now.getTime();
}

/**
 * Regra única para liberar os módulos da empresa.
 *
 * Exige assinatura `ATIVA` E acesso vigente (fim do período + tolerância).
 * É usada pelo login, por `requireActiveSubscription` e pelo shell; manter
 * uma única função evita que o redirecionamento pós-login divirja da
 * autorização real (ex.: durante a carência de cobrança recorrente).
 */
export function hasModuleAccess(
  subscription: SubscriptionAccessSnapshot | null | undefined,
  now: Date,
  graceDays = 0,
): boolean {
  return subscription?.status === "ATIVA" && hasActiveAccess(subscription, now, graceDays);
}

export type RecurringStateSnapshot = {
  billingMode: BillingModeLike;
  providerPreapprovalId: string | null;
  providerStatus: string | null;
};

/** Recorrência só está "de pé" com preapproval autorizada no provedor. */
export function isRecurringActive(subscription: RecurringStateSnapshot | null | undefined): boolean {
  if (!subscription) return false;
  if (subscription.billingMode !== "CARD_RECURRING") return false;
  if (!subscription.providerPreapprovalId) return false;
  const status = (subscription.providerStatus ?? "").trim().toLowerCase();
  return status === "authorized";
}

/**
 * Uma empresa tem um modo por vez.
 *
 * O Pix via Mercado Pago é permitido quando **não** há recorrência autorizada:
 * o cliente consegue pagar mesmo com o cartão em atraso. Com recorrência ativa,
 * gerar Pix poderia cobrar duas vezes, então é preciso cancelar antes.
 */
export function canStartPix(subscription: RecurringStateSnapshot | null | undefined): boolean {
  return !isRecurringActive(subscription);
}

/**
 * Não cria uma segunda assinatura recorrente para a mesma empresa.
 * Uma preapproval cancelada/pausada pode ser substituída.
 */
export function canStartRecurring(subscription: RecurringStateSnapshot | null | undefined): boolean {
  return !isRecurringActive(subscription);
}

/**
 * Depois de cancelar a recorrência, o acesso segue até o fim do período pago.
 * Só encerra a assinatura quando o período já venceu.
 */
export function shouldCancelImmediately(periodEnd: Date | string | null, now: Date): boolean {
  const end = toTime(periodEnd);
  return end === null || end <= now.getTime();
}

/**
 * Assinatura sem recorrência no provedor (Pix, inclusive o modo legado
 * `PIX_MANUAL`): não existe preapproval para cancelar, então o cancelamento é
 * só local e não há cobrança futura a interromper.
 */
export function isNonRecurringSubscription(
  subscription: { providerPreapprovalId: string | null } | null | undefined,
): boolean {
  return Boolean(subscription && !subscription.providerPreapprovalId);
}

export type SubscriptionCancellationSnapshot = {
  providerPreapprovalId: string | null;
  status: SubscriptionAccessSnapshot["status"];
  currentPeriodEnd: Date | string | null;
  cancelAtPeriodEnd: boolean;
};

export type NonRecurringCancellationPlan = {
  /** `true` quando o período já venceu e o status deve ir para CANCELADA. */
  closeNow: boolean;
  /** Fim do período pago que continua liberado, ou `null` se encerra agora. */
  keepAccessUntil: Date | null;
};

/**
 * Plano de cancelamento de assinatura sem recorrência.
 *
 * - Com preapproval → não se aplica (o cancelamento é o da recorrência).
 * - Já cancelada (`CANCELADA` ou `cancelAtPeriodEnd`) → `null` (idempotente).
 * - Período pago ainda vigente → mantém o acesso até `currentPeriodEnd`.
 * - Período vencido/ausente → encerra imediatamente.
 */
export function planNonRecurringCancellation(
  subscription: SubscriptionCancellationSnapshot | null | undefined,
  now: Date,
): NonRecurringCancellationPlan | null {
  if (!subscription) return null;
  if (subscription.providerPreapprovalId) return null;
  if (subscription.status === "CANCELADA" || subscription.cancelAtPeriodEnd) return null;

  const closeNow = shouldCancelImmediately(subscription.currentPeriodEnd, now);
  const end = toTime(subscription.currentPeriodEnd);
  return {
    closeNow,
    keepAccessUntil: closeNow || end === null ? null : new Date(end),
  };
}

/** Próxima cobrança exibida ao cliente: data do provedor, senão fim do período. */
export function resolveNextChargeAt(
  providerNextChargeAt: Date | string | null | undefined,
  currentPeriodEnd: Date | string | null,
): Date | null {
  const provider = toTime(providerNextChargeAt ?? null);
  if (provider !== null) return new Date(provider);
  const period = toTime(currentPeriodEnd);
  return period === null ? null : new Date(period);
}
