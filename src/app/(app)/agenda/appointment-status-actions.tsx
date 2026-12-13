"use client";

import { useActionState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/skeleton";
import type { AppointmentStatus } from "@prisma/client";

const options: { status: AppointmentStatus; label: string; variant: "primary" | "outline" | "danger" | "secondary" }[] = [
  { status: "CONFIRMADO", label: "Confirmar", variant: "primary" },
  { status: "CONCLUIDO", label: "Concluir", variant: "secondary" },
  { status: "NAO_COMPARECEU", label: "Registrar falta", variant: "outline" },
  { status: "CANCELADO", label: "Cancelar", variant: "outline" },
];

export function AppointmentStatusActions({
  id,
  current,
  action,
}: {
  id: string;
  current: AppointmentStatus;
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);

  return (
    <div className="space-y-2">
      <form action={formAction} className="flex flex-wrap items-center gap-1.5">
        <input type="hidden" name="id" value={id} />
        {options.map((option) => (
          <Button
            key={option.status}
            type="submit"
            name="status"
            value={option.status}
            size="sm"
            variant={option.variant}
            disabled={pending || current === option.status}
            className={current === option.status ? "opacity-50" : undefined}
          >
            {pending ? <Spinner /> : null}
            {option.label}
          </Button>
        ))}
      </form>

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
