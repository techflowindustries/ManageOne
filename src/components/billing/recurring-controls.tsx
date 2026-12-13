"use client";

import { useActionState, useState } from "react";
import { Ban, Loader2, RefreshCw, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BillingFeedback } from "@/components/billing/billing-feedback";
import {
  cancelRecurringAction,
  switchToPixAction,
  syncRecurringStatusAction,
  type BillingState,
} from "@/app/(app)/assinatura/billing-actions";

/**
 * Controles da recorrência no cartão.
 *
 * Cancelar encerra as cobranças futuras no provedor e mantém o acesso até o
 * fim do período pago — por isso a confirmação explica a data antes de agir.
 */
export function RecurringControls({
  hasRecurring,
  hasAccessUntil,
  providerStatus,
}: {
  hasRecurring: boolean;
  /** Data do fim do período pago, já formatada. */
  hasAccessUntil: string | null;
  providerStatus: string | null;
}) {
  const [cancelState, cancelAction, cancelling] = useActionState(
    cancelRecurringAction,
    {} as BillingState,
  );
  const [switchState, switchAction, switching] = useActionState(
    switchToPixAction,
    {} as BillingState,
  );
  const [syncState, syncAction, syncing] = useActionState(
    syncRecurringStatusAction,
    {} as BillingState,
  );
  const [confirming, setConfirming] = useState(false);

  const cancelled = (providerStatus ?? "").toLowerCase() === "cancelled";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <form action={syncAction}>
          <Button type="submit" variant="outline" size="sm" disabled={syncing}>
            {syncing ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <RefreshCw size={13} aria-hidden />
            )}
            {syncing ? "Consultando..." : "Atualizar status"}
          </Button>
        </form>

        {hasRecurring && !cancelled ? (
          <form action={switchAction}>
            <Button type="submit" variant="outline" size="sm" disabled={switching}>
              {switching ? (
                <Loader2 size={13} className="animate-spin" aria-hidden />
              ) : (
                <Repeat size={13} aria-hidden />
              )}
              {switching ? "Alterando..." : "Trocar para Pix mensal"}
            </Button>
          </form>
        ) : null}

        {hasRecurring && !cancelled ? (
          confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <form action={cancelAction}>
                <Button type="submit" variant="danger" size="sm" disabled={cancelling}>
                  {cancelling ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden />
                  ) : (
                    <Ban size={13} aria-hidden />
                  )}
                  {cancelling ? "Cancelando..." : "Confirmar cancelamento"}
                </Button>
              </form>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirming(false)}
                disabled={cancelling}
              >
                Voltar
              </Button>
            </div>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              <Ban size={13} aria-hidden /> Cancelar cobrança automática
            </Button>
          )
        ) : null}
      </div>

      {confirming && !cancelling ? (
        <p className="text-[12px] leading-relaxed text-muted">
          Ao cancelar, o Mercado Pago para de cobrar o cartão. Nenhum valor é cobrado agora e seu
          acesso continua
          {hasAccessUntil ? ` até ${hasAccessUntil}` : " até o fim do período já pago"}. Depois
          disso, a renovação volta a ser manual pelo Pix.
        </p>
      ) : null}

      <BillingFeedback state={cancelState} />
      <BillingFeedback state={switchState} />
      <BillingFeedback state={syncState} />
    </div>
  );
}
