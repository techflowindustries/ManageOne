"use client";

import { useActionState } from "react";
import { AlertCircle, Send, Sparkles } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/card";
import { askAiAction } from "./actions";

export function ChatForm({ disabled, disabledReason }: { disabled: boolean; disabledReason?: string }) {
  const [state, formAction, pending] = useActionState(askAiAction, {} as ActionState);

  return (
    <form action={formAction} className="space-y-2">
      {state.error ? (
        <div className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]" role="alert">
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <Textarea
        name="question"
        placeholder={disabled ? (disabledReason ?? "IA indisponível no momento.") : "Pergunte sobre sua operação: o que priorizar hoje, quais orçamentos cobrar, como está o estoque..."}
        className="min-h-20"
        maxLength={2000}
        disabled={disabled || pending}
        required
        aria-label="Pergunta para a ManageOne IA"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted">
          A IA lê um resumo real da empresa. Ela não altera dados e não inventa números ausentes.
        </p>
        <Button type="submit" size="sm" disabled={disabled || pending}>
          <Send size={13} aria-hidden /> {pending ? "Consultando..." : "Perguntar"}
        </Button>
      </div>

      {pending ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted">
          <Sparkles size={12} className="animate-pulse" aria-hidden /> Analisando os dados da empresa...
        </p>
      ) : null}
    </form>
  );
}
