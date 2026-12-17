"use client";

import { useActionState } from "react";
import { AlertCircle, Check, Send, ShieldAlert, Sparkles } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/card";
import { askAiAction, confirmAiActionAction } from "./actions";

export type SelectableAgentOption = {
  agentId: string;
  shortName: string;
  specialty: string;
  available: boolean;
};

export function ChatForm({
  disabled,
  disabledReason,
  agents = [],
}: {
  disabled: boolean;
  disabledReason?: string;
  agents?: SelectableAgentOption[];
}) {
  const [state, formAction, pending] = useActionState(askAiAction, {} as ActionState);
  const [confirmState, confirmAction, confirming] = useActionState(confirmAiActionAction, {} as ActionState);

  const proposal = pending || confirmState.success ? undefined : state.proposal;
  const availableAgents = agents.filter((a) => a.available);

  return (
    <div className="space-y-3">
      <form action={formAction} className="space-y-2">
        {state.error ? (
          <div
            className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]"
            role="alert"
          >
            {state.blocked ? (
              <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            ) : (
              <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
            )}
            <span>
              {state.blocked ? <strong className="mr-1">Bloqueado por segurança.</strong> : null}
              {state.error}
            </span>
          </div>
        ) : null}

        {availableAgents.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="ai-agent-select" className="text-[11.5px] font-medium text-muted">
              Agente:
            </label>
            <select
              id="ai-agent-select"
              name="agentId"
              defaultValue=""
              disabled={disabled || pending}
              className="h-7 rounded-md border border-line bg-white px-2 text-[12px] text-ink focus:border-brand focus:outline-none"
            >
              <option value="">Automático (roteamento inteligente)</option>
              {availableAgents.map((agent) => (
                <option key={agent.agentId} value={agent.agentId}>
                  {agent.shortName} — {agent.specialty}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <Textarea
          name="question"
          placeholder={
            disabled
              ? (disabledReason ?? "IA indisponível no momento.")
              : "Pergunte sobre sua operação: o que priorizar hoje, quais orçamentos cobrar, como está o estoque..."
          }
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

      {proposal ? (
        <div className="rounded-lg border border-[#e3d5b7] bg-[#fdf8ec] p-3 text-[12px] text-slate-700">
          <div className="flex items-center gap-1.5 font-semibold text-ink">
            <ShieldAlert size={14} className="text-warning" aria-hidden /> Confirmação necessária
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
            A IA propôs esta ação. Ela só é executada se você confirmar. Operações financeiras e administrativas
            privilegiadas continuam bloqueadas mesmo após a confirmação.
          </p>

          <dl className="mt-2 space-y-1">
            <div>
              <dt className="font-medium text-ink">O que será feito</dt>
              <dd className="text-muted">{proposal.label}</dd>
            </div>
            <div>
              <dt className="font-medium text-ink">Dados que serão alterados</dt>
              <dd className="text-muted">
                <ul className="list-disc pl-4">
                  {proposal.changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              </dd>
            </div>
            <div>
              <dt className="font-medium text-ink">Resultado esperado</dt>
              <dd className="text-muted">{proposal.result}</dd>
            </div>
          </dl>

          <form action={confirmAction} className="mt-2 flex flex-wrap items-center gap-2">
            <input type="hidden" name="tool" value={proposal.tool} />
            <input type="hidden" name="payload" value={JSON.stringify(proposal.args)} />
            <Button type="submit" size="sm" disabled={confirming || Boolean(confirmState.success)}>
              <Check size={13} aria-hidden /> {confirming ? "Executando..." : "Confirmar e executar"}
            </Button>
            <span className="text-[11px] text-muted">Nada é executado sem este clique.</span>
          </form>
        </div>
      ) : null}

      {confirmState.error ? (
        <div
          className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]"
          role="alert"
        >
          <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {confirmState.blocked ? <strong className="mr-1">Ação recusada pelo backend.</strong> : null}
            {confirmState.error}
          </span>
        </div>
      ) : null}

      {confirmState.success ? (
        <div
          className="flex gap-2 rounded-lg border border-[#cfe8d5] bg-[#f1faf3] px-3 py-2 text-[12px] text-[#1f6b3a]"
          role="status"
        >
          <Check size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>{confirmState.success}</span>
        </div>
      ) : null}
    </div>
  );
}
