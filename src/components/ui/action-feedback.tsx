import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";

/** Mensagens padronizadas de erro/sucesso para formulários com useActionState. */
export function ActionFeedback({ state }: { state: ActionState }) {
  if (state.error) {
    return (
      <div
        className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]"
        role="alert"
      >
        <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
        {state.error}
      </div>
    );
  }
  if (state.success) {
    return (
      <div
        className="flex gap-2 rounded-lg border border-[#c9ecdd] bg-success-soft px-3 py-2 text-[12px] text-[#0a5c40]"
        role="status"
      >
        <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
        {state.success}
      </div>
    );
  }
  return null;
}
