"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import {
  updateAiAgentAction,
  updateAiAvailabilityAction,
  updateAiRolePermissionAction,
} from "./actions";

export function AiAvailabilityForm({ enabled }: { enabled: boolean }) {
  const [state, formAction, pending] = useActionState(updateAiAvailabilityAction, {} as ActionState);

  return (
    <div className="space-y-2">
      <form action={formAction}>
        <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
        <Button type="submit" size="sm" variant={enabled ? "outline" : "primary"} disabled={pending}>
          {pending ? "Salvando..." : enabled ? "Desativar uso da IA" : "Habilitar uso da IA"}
        </Button>
      </form>
      <ActionFeedback state={state} />
    </div>
  );
}

export function RolePermissionForm({ role, canUseAi }: { role: string; canUseAi: boolean }) {
  const [state, formAction, pending] = useActionState(updateAiRolePermissionAction, {} as ActionState);
  const feedback = state.error ?? state.success;

  return (
    <form
      action={formAction}
      className="flex flex-col items-start gap-1 sm:items-end"
    >
      <input type="hidden" name="role" value={role} />
      <input type="hidden" name="canUseAi" value={canUseAi ? "false" : "true"} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Salvando..." : canUseAi ? "Bloquear perfil" : "Permitir perfil"}
      </Button>
      {feedback ? (
        <span
          className={state.error ? "text-[11px] text-danger" : "text-[11px] text-success"}
          role={state.error ? "alert" : "status"}
        >
          {feedback}
        </span>
      ) : null}
    </form>
  );
}

export function AgentConfigForm({
  agentId,
  enabled,
  baseActive,
  override,
  defaults,
}: {
  agentId: string;
  enabled: boolean;
  baseActive: boolean;
  override: {
    maxTokens?: number | null;
    temperature?: number | null;
    contextLimit?: number | null;
  } | null;
  defaults: { maxTokens: number; temperature: number; contextLimit: number };
}) {
  const [state, formAction, pending] = useActionState(updateAiAgentAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="agentId" value={agentId} />
      <ActionFeedback state={state} />
      {!baseActive ? (
        <p className="text-[11.5px] text-warning">
          Este agente está inativo no catálogo global e não pode ser liberado por esta tela.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Estado" htmlFor={`agent-enabled-${agentId}`} error={errors.enabled}>
          <Select
            id={`agent-enabled-${agentId}`}
            name="enabled"
            defaultValue={enabled ? "true" : "false"}
            className="h-9 text-[12px]"
          >
            <option value="true">Ativo</option>
            <option value="false">Desativado</option>
          </Select>
        </Field>
        <Field
          label="Máx. tokens"
          htmlFor={`agent-tokens-${agentId}`}
          error={errors.maxTokens}
          hint={`Padrão ${defaults.maxTokens} (150–1500)`}
        >
          <Input
            id={`agent-tokens-${agentId}`}
            name="maxTokens"
            type="number"
            min={150}
            max={1500}
            step={1}
            defaultValue={override?.maxTokens ?? ""}
            placeholder={String(defaults.maxTokens)}
            className="h-9 text-[12px]"
          />
        </Field>
        <Field
          label="Temperatura"
          htmlFor={`agent-temp-${agentId}`}
          error={errors.temperature}
          hint={`Padrão ${defaults.temperature} (0–1)`}
        >
          <Input
            id={`agent-temp-${agentId}`}
            name="temperature"
            type="number"
            min={0}
            max={1}
            step={0.05}
            defaultValue={override?.temperature ?? ""}
            placeholder={String(defaults.temperature)}
            className="h-9 text-[12px]"
          />
        </Field>
        <Field
          label="Contexto"
          htmlFor={`agent-context-${agentId}`}
          error={errors.contextLimit}
          hint={`Padrão ${defaults.contextLimit} (2–16)`}
        >
          <Input
            id={`agent-context-${agentId}`}
            name="contextLimit"
            type="number"
            min={2}
            max={16}
            step={1}
            defaultValue={override?.contextLimit ?? ""}
            placeholder={String(defaults.contextLimit)}
            className="h-9 text-[12px]"
          />
        </Field>
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        Deixe um campo opcional em branco para voltar ao padrão do catálogo do agente.
      </p>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Salvar agente"}
      </Button>
    </form>
  );
}
