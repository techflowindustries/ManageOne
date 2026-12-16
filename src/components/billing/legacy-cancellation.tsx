"use client";

import { useActionState, useState } from "react";
import { Ban, Loader2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BillingFeedback } from "@/components/billing/billing-feedback";
import {
  cancelNonRecurringAction,
  type BillingState,
} from "@/app/(app)/assinatura/billing-actions";

/**
 * Cancelamento de assinatura sem recorrência (Pix, inclusive o modo legado
 * `PIX_MANUAL`).
 *
 * Não existe cobrança automática no provedor: cancelar apenas registra que o
 * cliente não pretende renovar. O acesso continua até o fim do período já pago
 * e o histórico de pagamentos nunca é apagado.
 */
export function LegacyCancellationControls({
  accessUntil,
  cancelledAtLabel,
  cancelAtPeriodEnd,
  closed,
}: {
  /** Data formatada do fim do período pago, quando ainda há período vigente. */
  accessUntil: string | null;
  /** Data/hora formatada do cancelamento registrado, se houver. */
  cancelledAtLabel: string | null;
  cancelAtPeriodEnd: boolean;
  /** `true` quando a assinatura já está com status CANCELADA. */
  closed: boolean;
}) {
  const [state, action, pending] = useActionState(
    cancelNonRecurringAction,
    {} as BillingState,
  );
  const [confirming, setConfirming] = useState(false);

  if (cancelAtPeriodEnd || closed) {
    return (
      <div className="space-y-2">
        <Alert tone="info" title="Assinatura cancelada">
          Nenhuma cobrança nova será gerada.{" "}
          {closed
            ? "O período pago terminou e os módulos estão bloqueados."
            : accessUntil
              ? `Seu acesso continua até ${accessUntil}.`
              : "Seu acesso segue até o fim do período já pago."}{" "}
          Os pagamentos já realizados permanecem no histórico.
          {cancelledAtLabel ? (
            <span className="mt-1 block text-[12px]">
              Cancelamento registrado em {cancelledAtLabel}.
            </span>
          ) : null}
        </Alert>
        <BillingFeedback state={state} />
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-line bg-white p-4">
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
        <Ban size={13} aria-hidden /> Cancelar assinatura
      </p>
      <p className="text-[12px] leading-relaxed text-muted">
        Esta assinatura é paga por Pix, sem cobrança automática. Ao cancelar, nenhuma nova
        mensalidade será cobrada e os pagamentos já registrados não são apagados.
      </p>

      {confirming ? (
        <div className="space-y-2">
          <p className="text-[12px] leading-relaxed text-muted">
            {accessUntil
              ? `Seu acesso continua até ${accessUntil}, fim do período já pago.`
              : "O período pago já terminou, então o acesso aos módulos será encerrado agora."}{" "}
            Para voltar depois, basta gerar uma nova cobrança Pix.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <form action={action}>
              <Button type="submit" variant="danger" size="sm" disabled={pending}>
                {pending ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <Ban size={13} aria-hidden />
                )}
                {pending ? "Cancelando..." : "Confirmar cancelamento"}
              </Button>
            </form>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirming(false)}
              disabled={pending}
            >
              Voltar
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)}>
          <Ban size={13} aria-hidden /> Cancelar assinatura
        </Button>
      )}

      <BillingFeedback state={state} />
    </div>
  );
}
