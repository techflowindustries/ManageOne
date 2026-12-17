import "server-only";
import type { Subscription } from "@prisma/client";
import { db } from "@/lib/db";
import { shouldCancelImmediately } from "@/lib/payments/billing-rules";
import type { PreapprovalState } from "@/lib/payments/status";

/**
 * Espelho local da preapproval com proteção contra corrida.
 *
 * `closeNow` (virar `CANCELADA` na hora ou preservar o período pago) depende de
 * `currentPeriodEnd`. Entre a leitura da assinatura e a gravação, um pagamento
 * aprovado pode estender o período e reabrir a assinatura; um `update` cego
 * calcularia `closeNow` com o período antigo e apagaria o acesso recém-pago.
 *
 * Por isso toda escrita usa `updateMany` condicionado ao estado lido
 * (`status`, `currentPeriodEnd`, `providerStatus`, `cancelAtPeriodEnd` e `cancelledAt`).
 * Assim, uma sincronização baseada em estado antigo não reverte cancelamento
 * ou reativação concorrente. Se a linha mudou, relê e recalcula uma vez; se a
 * linha sumiu ou trocou de preapproval, não sobrescreve nada.
 */

export type MirrorSubscription = Pick<
  Subscription,
  | "id"
  | "companyId"
  | "providerPreapprovalId"
  | "providerStatus"
  | "status"
  | "currentPeriodEnd"
  | "cancelAtPeriodEnd"
  | "cancelledAt"
>;

const MAX_ATTEMPTS = 2;

function stateGuard(subscription: MirrorSubscription, expectedPreapprovalId: string | null) {
  return {
    id: subscription.id,
    companyId: subscription.companyId,
    providerPreapprovalId: expectedPreapprovalId,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd,
    providerStatus: subscription.providerStatus,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    cancelledAt: subscription.cancelledAt ?? null,
  };
}

/**
 * Atualiza status/nextChargeAt (e cancelamento, quando aplicável) no espelho
 * local sem sobrescrever uma renovação concorrente.
 *
 * Retorna `false` quando a assinatura não existe mais ou passou a apontar para
 * outra preapproval — nesse caso o evento antigo não deve escrever nada.
 */
export async function mirrorPreapprovalState(input: {
  subscription: MirrorSubscription;
  providerStatus: string;
  nextChargeAt: Date | null;
  mapped: PreapprovalState;
  now?: Date;
}): Promise<boolean> {
  const now = input.now ?? new Date();
  const expectedPreapprovalId = input.subscription.providerPreapprovalId;
  let current = input.subscription;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const closeNow =
      input.mapped === "cancelled" && shouldCancelImmediately(current.currentPeriodEnd, now);

    const updated = await db.subscription.updateMany({
      where: stateGuard(current, expectedPreapprovalId),
      data: {
        providerStatus: input.providerStatus,
        nextChargeAt: input.nextChargeAt,
        // `cancelled` no provedor não apaga o período já pago.
        ...(input.mapped === "cancelled"
          ? {
              cancelAtPeriodEnd: !closeNow,
              ...(closeNow ? { status: "CANCELADA" as const } : {}),
            }
          : {}),
      },
    });
    if (updated.count === 1) return true;

    const fresh = await db.subscription.findUnique({ where: { id: input.subscription.id } });
    if (!fresh || fresh.providerPreapprovalId !== expectedPreapprovalId) return false;

    // A mudança de período pode ser uma renovação paga concorrente: relê e
    // recalcula com o novo período. Já uma mudança de status/cancelamento
    // significa que outra operação alterou a decisão de negócio; não reaplique
    // uma resposta antiga do provedor sobre esse estado mais novo.
    if (
      fresh.status !== current.status ||
      fresh.providerStatus !== current.providerStatus ||
      fresh.cancelAtPeriodEnd !== current.cancelAtPeriodEnd ||
      (fresh.cancelledAt?.getTime() ?? null) !== (current.cancelledAt?.getTime() ?? null)
    ) {
      return false;
    }
    current = fresh;
  }

  throw new Error("Assinatura alterada durante a sincronização da preapproval.");
}

export type RecurringCancellationWrite =
  | { ok: true; currentPeriodEnd: Date | null; closeNow: boolean }
  | { ok: false; reason: "concurrent_change" };

/**
 * Grava o cancelamento da recorrência no espelho local.
 *
 * A chamada ao provedor já aconteceu antes; aqui só registramos o estado local
 * (`providerStatus = cancelled`, `cancelledAt` e, se o período já venceu,
 * `status = CANCELADA`). Se um pagamento renovou o período no meio do caminho,
 * a condição falha, a linha é relida e o cálculo de `closeNow` é refeito com o
 * período novo — o acesso pago nunca é marcado como encerrado.
 */
export async function recordRecurringCancellation(input: {
  subscription: MirrorSubscription;
  now: Date;
  alreadyCancelled: boolean;
}): Promise<RecurringCancellationWrite> {
  const expectedPreapprovalId = input.subscription.providerPreapprovalId;
  let current = input.subscription;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const closeNow = shouldCancelImmediately(current.currentPeriodEnd, input.now);
    // Distingue cancelamento já registrado (não inventa novo timestamp) de
    // solicitação nova; preserva o primeiro instante confiável.
    const alreadyRecorded =
      input.alreadyCancelled ||
      (current.providerStatus ?? "").trim().toLowerCase() === "cancelled" ||
      current.cancelAtPeriodEnd;
    const cancelledAt = current.cancelledAt ?? (alreadyRecorded ? null : input.now);

    const updated = await db.subscription.updateMany({
      where: stateGuard(current, expectedPreapprovalId),
      data: {
        providerStatus: "cancelled",
        cancelAtPeriodEnd: !closeNow,
        nextChargeAt: null,
        cancelledAt,
        ...(closeNow ? { status: "CANCELADA" as const } : {}),
      },
    });
    if (updated.count === 1) {
      return { ok: true, currentPeriodEnd: current.currentPeriodEnd, closeNow };
    }

    const fresh = await db.subscription.findUnique({ where: { id: input.subscription.id } });
    if (!fresh || fresh.providerPreapprovalId !== expectedPreapprovalId) {
      return { ok: false, reason: "concurrent_change" };
    }
    current = fresh;
  }

  return { ok: false, reason: "concurrent_change" };
}
