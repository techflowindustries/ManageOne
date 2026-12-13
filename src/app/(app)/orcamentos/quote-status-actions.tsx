"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import type { QuoteStatus } from "@prisma/client";
import { updateQuoteStatusAction } from "./actions";

const LABEL: Record<QuoteStatus, string> = {
  RASCUNHO: "Rascunho",
  ENVIADO: "Enviado",
  AGUARDANDO: "Aguardando resposta",
  APROVADO: "Aprovado",
  RECUSADO: "Recusado",
  EXPIRADO: "Expirado",
};

const TRANSITIONS: Record<QuoteStatus, { status: QuoteStatus; label: string; primary?: boolean }[]> = {
  RASCUNHO: [
    { status: "ENVIADO", label: "Marcar como enviado", primary: true },
    { status: "AGUARDANDO", label: "Aguardando resposta" },
  ],
  ENVIADO: [
    { status: "AGUARDANDO", label: "Aguardando resposta" },
    { status: "APROVADO", label: "Registrar aprovação", primary: true },
    { status: "RECUSADO", label: "Registrar recusa" },
    { status: "EXPIRADO", label: "Marcar expirado" },
  ],
  AGUARDANDO: [
    { status: "APROVADO", label: "Registrar aprovação", primary: true },
    { status: "RECUSADO", label: "Registrar recusa" },
    { status: "EXPIRADO", label: "Marcar expirado" },
  ],
  APROVADO: [],
  RECUSADO: [{ status: "RASCUNHO", label: "Reabrir como rascunho" }],
  EXPIRADO: [{ status: "RASCUNHO", label: "Reabrir como rascunho" }],
};

export function QuoteStatusActions({
  quoteId,
  status,
  canDecide,
}: {
  quoteId: string;
  status: QuoteStatus;
  canDecide: boolean;
}) {
  const [state, formAction, pending] = useActionState(updateQuoteStatusAction, {} as ActionState);
  const options = TRANSITIONS[status].filter(
    (option) => canDecide || (option.status !== "APROVADO" && option.status !== "RECUSADO"),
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

      {options.length === 0 ? (
        <p className="text-[12px] text-muted">
          {status === "APROVADO"
            ? "Orçamento aprovado. Gere uma ordem de serviço para executar o trabalho."
            : "Nenhuma mudança de status disponível."}
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <form key={option.status} action={formAction}>
              <input type="hidden" name="id" value={quoteId} />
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
      )}

      {!canDecide && status !== "APROVADO" && status !== "RECUSADO" ? (
        <p className="text-[11px] text-muted">Aprovação e recusa exigem perfil de proprietário ou administrador.</p>
      ) : null}
    </div>
  );
}
