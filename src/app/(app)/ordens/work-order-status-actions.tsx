"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import type { WorkOrderStatus } from "@prisma/client";
import { updateWorkOrderStatusAction } from "./actions";

const TRANSITIONS: Record<WorkOrderStatus, { status: WorkOrderStatus; label: string; primary?: boolean }[]> = {
  ABERTA: [
    { status: "EM_ANDAMENTO", label: "Iniciar", primary: true },
    { status: "AGUARDANDO", label: "Aguardando cliente" },
    { status: "CONCLUIDA", label: "Concluir" },
    { status: "CANCELADA", label: "Cancelar" },
  ],
  EM_ANDAMENTO: [
    { status: "AGUARDANDO", label: "Aguardando cliente" },
    { status: "CONCLUIDA", label: "Concluir", primary: true },
    { status: "CANCELADA", label: "Cancelar" },
  ],
  AGUARDANDO: [
    { status: "EM_ANDAMENTO", label: "Retomar", primary: true },
    { status: "CONCLUIDA", label: "Concluir" },
    { status: "CANCELADA", label: "Cancelar" },
  ],
  CONCLUIDA: [{ status: "ABERTA", label: "Reabrir" }],
  CANCELADA: [{ status: "ABERTA", label: "Reabrir" }],
};

export function WorkOrderStatusActions({
  orderId,
  status,
  canManage,
}: {
  orderId: string;
  status: WorkOrderStatus;
  canManage: boolean;
}) {
  const [state, formAction, pending] = useActionState(updateWorkOrderStatusAction, {} as ActionState);
  const options = TRANSITIONS[status].filter(
    (option) => canManage || (option.status !== "CANCELADA" && option.status !== "ABERTA"),
  );

  return (
    <div className="space-y-2.5">
      {state.error ? (
        <div className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]" role="alert">
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}
      {state.success ? (
        <div className="flex gap-2 rounded-lg border border-[#c9ecdd] bg-success-soft px-3 py-2 text-[12px] text-[#0a5c40]" role="status">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.success}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <form key={option.status} action={formAction}>
            <input type="hidden" name="id" value={orderId} />
            <input type="hidden" name="status" value={option.status} />
            <button
              type="submit"
              disabled={pending}
              className={
                option.primary
                  ? "rounded-md bg-brand px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-brand-strong disabled:opacity-60"
                  : "rounded-md border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-slate-600 hover:bg-surface disabled:opacity-60"
              }
            >
              {pending ? "Atualizando..." : option.label}
            </button>
          </form>
        ))}
      </div>
      {!canManage && (status === "CONCLUIDA" || status === "CANCELADA") ? (
        <p className="text-[11px] text-muted">Reabrir ordens exige perfil de proprietário ou administrador.</p>
      ) : null}
    </div>
  );
}
