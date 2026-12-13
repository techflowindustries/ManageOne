"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { createDataRequestAction } from "./actions";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { Spinner } from "@/components/ui/skeleton";

const initialState: ActionState = {};

const types = [
  ["ACESSO", "Acesso aos meus dados"],
  ["CORRECAO", "Correção de dados"],
  ["EXCLUSAO", "Exclusão de dados"],
  ["PORTABILIDADE", "Portabilidade / exportação"],
] as const;

export function DataRequestForm({ defaultName, defaultEmail }: { defaultName?: string; defaultEmail?: string }) {
  const [state, formAction, pending] = useActionState(createDataRequestAction, initialState);
  const errors = state.fieldErrors ?? {};

  if (state.success) {
    return (
      <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-4 py-4">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-[#0a5c40]">
          <CheckCircle2 size={15} aria-hidden /> Solicitação registrada
        </p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#0a5c40]">{state.success}</p>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome completo" htmlFor="name" error={errors.name}>
          <Input id="name" name="name" defaultValue={defaultName} required />
        </Field>
        <Field label="E-mail" htmlFor="email" error={errors.email}>
          <Input id="email" name="email" type="email" defaultValue={defaultEmail} required />
        </Field>
      </div>

      <Field label="Tipo de solicitação" htmlFor="type" error={errors.type}>
        <Select id="type" name="type" defaultValue="ACESSO" required>
          {types.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label="Detalhes"
        htmlFor="details"
        error={errors.details}
        hint="Informe a empresa, o e-mail da conta ou outros dados que ajudem a localizar os registros."
      >
        <Textarea id="details" name="details" rows={5} required placeholder="Descreva sua solicitação…" />
      </Field>

      <Button type="submit" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Enviando…
          </>
        ) : (
          "Registrar solicitação"
        )}
      </Button>
    </form>
  );
}
