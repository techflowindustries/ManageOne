"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  adminCancelRecurringAction,
  adminSyncRecurringAction,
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
