"use client";

import { useActionState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/skeleton";
import { canTransitionAppointmentStatus, isAppointmentReopen } from "@/lib/appointment-status";
import type { AppointmentStatus } from "@prisma/client";

const options: {
  status: AppointmentStatus;
  label: string;
  reopenLabel?: string;
  variant: "primary" | "outline" | "danger" | "secondary";
}[] = [
  { status: "CONFIRMADO", label: "Confirmar", reopenLabel: "Reabrir", variant: "primary" },
  { status: "CONCLUIDO", label: "Concluir", variant: "secondary" },
  { status: "NAO_COMPARECEU", label: "Registrar falta", variant: "outline" },
  { status: "CANCELADO", label: "Cancelar", variant: "outline" },
  { status: "AGENDADO", label: "Reabrir", variant: "outline" },
];

export function AppointmentStatusActions({
  id,
  current,
  isManager,
  action,
}: {
  id: string;
  current: AppointmentStatus;
  isManager: boolean;
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  // Espelha a mesma regra da action: esconde o que o perfil não pode fazer
  // (funcionário não cancela, não registra falta e não reabre).
  const visibleOptions = options.filter(
    (option) => canTransitionAppointmentStatus({ from: current, to: option.status, isManager }).ok,
  );

  return (
    <div className="space-y-2">
      {visibleOptions.length > 0 ? (
        <form action={formAction} className="flex flex-wrap items-center gap-1.5">
          <input type="hidden" name="id" value={id} />
          {visibleOptions.map((option) => (
            <Button
              key={option.status}
              type="submit"
              name="status"
              value={option.status}
              size="sm"
              variant={option.variant}
              disabled={pending}
            >
              {pending ? <Spinner /> : null}
              {isAppointmentReopen(current, option.status) ? (option.reopenLabel ?? option.label) : option.label}
            </Button>
          ))}
        </form>
      ) : (
        <p className="text-[11.5px] text-muted">
          Sem ações de status disponíveis para o seu perfil neste agendamento.
        </p>
      )}

      {state.error ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-danger" role="alert">
          <AlertCircle size={12} aria-hidden /> {state.error}
        </p>
      ) : null}
      {state.success ? (
        <p className="flex items-center gap-1.5 text-[11.5px] text-success" role="status">
          <CheckCircle2 size={12} aria-hidden /> {state.success}
        </p>
      ) : null}
    </div>
  );
}
