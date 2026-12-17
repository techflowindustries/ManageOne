"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import {
  createBiAutomationAction,
  createBiReportAction,
  deleteBiAutomationAction,
  deleteBiReportAction,
  toggleBiAutomationAction,
} from "./actions";

type FormAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

export function CreateBiReportForm({ preset }: { preset: string }) {
  const [state, formAction, pending] = useActionState(createBiReportAction, {} as ActionState);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state.success]);

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <input type="hidden" name="preset" value={preset} />
      <Field label="Título do relatório" htmlFor="bi-report-title" error={errors.title}>
        <Input
          id="bi-report-title"
          name="title"
          maxLength={120}
          placeholder="Ex.: Fechamento da semana"
          required
        />
      </Field>
      <p className="text-[11.5px] text-muted">
        Salva um snapshot com os indicadores, a narrativa determinística e a projeção do período selecionado.
      </p>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Salvar relatório inteligente"}
      </Button>
    </form>
  );
}

export function BiAutomationForm() {
  const [state, formAction, pending] = useActionState(createBiAutomationAction, {} as ActionState);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state.success]);

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome da automação" htmlFor="bi-auto-name" error={errors.name}>
          <Input id="bi-auto-name" name="name" maxLength={120} required />
        </Field>
        <Field label="Indicador monitorado" htmlFor="bi-auto-metric" error={errors.metric}>
          <Select id="bi-auto-metric" name="metric" defaultValue="ORCAMENTOS_PARADOS">
            <option value="RECEITA_MES">Receita do mês (R$)</option>
            <option value="ORCAMENTOS_PARADOS">Orçamentos parados (quantidade)</option>
            <option value="ESTOQUE_BAIXO">Produtos abaixo do mínimo (quantidade)</option>
            <option value="ORDENS_ATRASADAS">Ordens atrasadas (quantidade)</option>
            <option value="CLIENTES_INATIVOS">Clientes inativos (quantidade)</option>
            <option value="CONTAS_VENCIDAS">Contas vencidas (quantidade)</option>
          </Select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Condição" htmlFor="bi-auto-operator" error={errors.operator}>
          <Select id="bi-auto-operator" name="operator" defaultValue="MAIOR_QUE">
            <option value="MAIOR_QUE">Maior que</option>
            <option value="MENOR_QUE">Menor que</option>
            <option value="MAIOR_OU_IGUAL">Maior ou igual a</option>
            <option value="MENOR_OU_IGUAL">Menor ou igual a</option>
          </Select>
        </Field>
        <Field label="Valor de referência" htmlFor="bi-auto-threshold" error={errors.threshold}>
          <Input
            id="bi-auto-threshold"
            name="threshold"
            inputMode="decimal"
            maxLength={40}
            placeholder="Ex.: 3 ou 10000,00"
            required
          />
        </Field>
        <Field label="Ação interna" htmlFor="bi-auto-action" error={errors.action}>
          <Select id="bi-auto-action" name="action" defaultValue="ENVIAR_NOTIFICACAO">
            <option value="ENVIAR_NOTIFICACAO">Enviar notificação para a equipe</option>
            <option value="CRIAR_LEMBRETE">Criar lembrete na central</option>
          </Select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Prioridade" htmlFor="bi-auto-priority" error={errors.priority}>
          <Select id="bi-auto-priority" name="priority" defaultValue="MEDIA">
            <option value="BAIXA">Baixa</option>
            <option value="MEDIA">Média</option>
            <option value="ALTA">Alta</option>
            <option value="URGENTE">Urgente</option>
          </Select>
        </Field>
        <Field label="Intervalo mínimo entre disparos (horas)" htmlFor="bi-auto-cooldown" error={errors.cooldownHours}>
          <Input
            id="bi-auto-cooldown"
            name="cooldownHours"
            type="number"
            min={1}
            max={168}
            defaultValue={24}
            required
          />
        </Field>
      </div>
      <Field label="Mensagem da automação" htmlFor="bi-auto-message" error={errors.message}>
        <Textarea
          id="bi-auto-message"
          name="message"
          className="min-h-20"
          maxLength={500}
          placeholder="Ex.: Revisar orçamentos parados com o time comercial."
          required
        />
      </Field>
      <p className="text-[11.5px] text-muted">
        As automações são avaliadas pelo cron protegido e só executam ações internas (lembrete ou notificação).
        Nunca enviam mensagens externas nem movimentam dinheiro.
      </p>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Criar automação"}
      </Button>
    </form>
  );
}

export function InlineBiActionForm({
  action,
  fields,
  label,
  pendingLabel,
  variant = "outline",
  confirmMessage,
}: {
  action: FormAction;
  fields: Record<string, string>;
  label: string;
  pendingLabel?: string;
  variant?: "outline" | "primary" | "ghost" | "danger" | "secondary";
  confirmMessage?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const feedback = state.error ?? state.success;

  return (
    <form
      action={formAction}
      className="inline-flex flex-col gap-1"
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? (pendingLabel ?? "Aguarde...") : label}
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

export function BiReportActions({ reportId }: { reportId: string }) {
  return (
    <InlineBiActionForm
      action={deleteBiReportAction}
      fields={{ reportId }}
      label="Remover"
      pendingLabel="Removendo..."
      variant="danger"
      confirmMessage="Remover este relatório inteligente salvo?"
    />
  );
}

export function BiAutomationActions({ ruleId, active }: { ruleId: string; active: boolean }) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      <InlineBiActionForm
        action={toggleBiAutomationAction}
        fields={{ ruleId, active: active ? "false" : "true" }}
        label={active ? "Pausar" : "Reativar"}
        pendingLabel="Aguarde..."
        variant="outline"
      />
      <InlineBiActionForm
        action={deleteBiAutomationAction}
        fields={{ ruleId }}
        label="Remover"
        pendingLabel="Removendo..."
        variant="danger"
        confirmMessage="Remover esta automação e seu histórico de disparos?"
      />
    </div>
  );
}
