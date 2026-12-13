"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { createReminderAction } from "./actions";

export function ReminderForm() {
  const [state, formAction, pending] = useActionState(createReminderAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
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

      <Field label="Título" htmlFor="title" error={errors.title}>
        <Input id="title" name="title" placeholder="Ex.: Ligar para cliente sobre orçamento" maxLength={160} required />
      </Field>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Data" htmlFor="dueDate" error={errors.dueDate}>
          <Input id="dueDate" name="dueDate" type="date" />
        </Field>
        <Field label="Prioridade" htmlFor="priority" error={errors.priority}>
          <Select id="priority" name="priority" defaultValue="MEDIA">
            <option value="BAIXA">Baixa</option>
            <option value="MEDIA">Média</option>
            <option value="ALTA">Alta</option>
            <option value="URGENTE">Urgente</option>
          </Select>
        </Field>
        <Field label="Tipo" htmlFor="type" error={errors.type}>
          <Select id="type" name="type" defaultValue="TAREFA">
            <option value="TAREFA">Tarefa</option>
            <option value="CLIENTE">Cliente</option>
            <option value="ORCAMENTO">Orçamento</option>
            <option value="AGENDAMENTO">Agendamento</option>
            <option value="ESTOQUE">Estoque</option>
            <option value="ORDEM">Ordem</option>
            <option value="ASSINATURA">Assinatura</option>
            <option value="GERAL">Geral</option>
          </Select>
        </Field>
      </div>

      <Field label="Detalhes" htmlFor="description" error={errors.description}>
        <Textarea id="description" name="description" className="min-h-16" />
      </Field>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Criando..." : "Criar lembrete"}
      </Button>
    </form>
  );
}
