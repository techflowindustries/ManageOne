"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/card";
import {
  adminCancelRecurringAction,
  adminSyncRecurringAction,
  confirmPaymentAction,
  rejectPaymentAction,
  setSubscriptionStatusAction,
} from "../../actions";

type AdminState = { error?: string; success?: string };

function Feedback({ state }: { state: AdminState }) {
  if (state.error) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
        <AlertCircle size={13} aria-hidden /> {state.error}
      </p>
    );
  }
  if (state.success) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-success" role="status">
        <CheckCircle2 size={13} aria-hidden /> {state.success}
      </p>
    );
  }
  return null;
}

export function ConfirmPaymentForm({ companyId, paymentId }: { companyId: string; paymentId?: string }) {
  const [state, formAction, pending] = useActionState(confirmPaymentAction, {} as AdminState);

  return (
    <form action={formAction} className="space-y-2.5">
      <input type="hidden" name="companyId" value={companyId} />
      {paymentId ? <input type="hidden" name="paymentId" value={paymentId} /> : null}
      <Feedback state={state} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Referência / E2E do Pix" htmlFor={`ref-${paymentId ?? "novo"}`} hint="Opcional, mas ajuda na conciliação.">
          <Input id={`ref-${paymentId ?? "novo"}`} name="reference" maxLength={120} placeholder="E123456..." />
        </Field>
        <Field label="Observação interna" htmlFor={`notes-${paymentId ?? "novo"}`}>
          <Input id={`notes-${paymentId ?? "novo"}`} name="notes" maxLength={500} placeholder="Conferido no extrato" />
        </Field>
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Confirmando..." : paymentId ? "Confirmar este Pix" : "Registrar Pix recebido e ativar"}
      </Button>
      <p className="text-[11px] text-muted">
        A confirmação renova a assinatura por um mês a partir do vencimento atual (ou de hoje, se vencida).
      </p>
    </form>
  );
}

export function RejectPaymentForm({ companyId, paymentId }: { companyId: string; paymentId: string }) {
  const [state, formAction, pending] = useActionState(rejectPaymentAction, {} as AdminState);

  return (
    <form action={formAction} className="mt-2 space-y-2 rounded-md border border-line bg-surface/60 p-2.5">
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <Feedback state={state} />
      <Textarea
        name="reason"
        placeholder="Motivo da recusa (obrigatório)"
        className="min-h-14 text-[12px]"
        maxLength={500}
        required
      />
      <Button type="submit" size="sm" variant="danger" disabled={pending}>
        {pending ? "Recusando..." : "Recusar pagamento"}
      </Button>
    </form>
  );
}

export function SubscriptionStatusForm({ companyId, active }: { companyId: string; active: boolean }) {
  const [state, formAction, pending] = useActionState(setSubscriptionStatusAction, {} as AdminState);

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="companyId" value={companyId} />
      <Feedback state={state} />
      <Button type="submit" name="action" value={active ? "suspender" : "reativar"} size="sm" variant="outline" disabled={pending}>
        {pending ? "Atualizando..." : active ? "Suspender acesso" : "Reativar acesso"}
      </Button>
      <p className="text-[11px] leading-relaxed text-muted">
        {active
          ? "Suspender bloqueia os módulos imediatamente, sem apagar dados."
          : "Reativar exige um período de assinatura ainda válido."}
      </p>
    </form>
  );
}

/**
 * Controles da cobrança recorrente vistos pelo suporte.
 *
 * Cancelar aqui é o mesmo caminho do cliente (`cancelRecurringSubscription`):
 * encerra as cobranças futuras no provedor e mantém o acesso pago.
 */
export function AdminRecurringControls({
  companyId,
  providerStatus,
  cancelled,
}: {
  companyId: string;
  providerStatus: string | null;
  cancelled: boolean;
}) {
  const [cancelState, cancelAction, cancelling] = useActionState(adminCancelRecurringAction, {} as AdminState);
  const [syncState, syncAction, syncing] = useActionState(adminSyncRecurringAction, {} as AdminState);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <form action={syncAction}>
          <input type="hidden" name="companyId" value={companyId} />
          <Button type="submit" size="sm" variant="outline" disabled={syncing}>
            {syncing ? "Consultando..." : "Atualizar estado"}
          </Button>
        </form>
        {!cancelled ? (
          <form action={cancelAction}>
            <input type="hidden" name="companyId" value={companyId} />
            <Button type="submit" size="sm" variant="danger" disabled={cancelling}>
              {cancelling ? "Cancelando..." : "Cancelar recorrência"}
            </Button>
          </form>
        ) : null}
      </div>
      <Feedback state={syncState} />
      <Feedback state={cancelState} />
      <p className="text-[11px] leading-relaxed text-muted">
        {providerStatus
          ? `Estado no provedor: ${providerStatus}. `
          : "Nenhum estado do provedor registrado. "}
        Cancelar encerra as cobranças futuras e preserva o acesso até o fim do período pago.
      </p>
    </div>
  );
}
