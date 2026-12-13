"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { createServiceAction } from "../actions";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/card";
import { Spinner } from "@/components/ui/skeleton";

export function ServiceForm() {
  const [state, formAction, pending] = useActionState(createServiceAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      {state.error ? (
        <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
          <AlertCircle size={13} aria-hidden /> {state.error}
        </p>
      ) : null}
      {state.success ? (
        <p className="flex items-center gap-1.5 text-[12px] text-success" role="status">
          <CheckCircle2 size={13} aria-hidden /> {state.success}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome do serviço" htmlFor="name" error={errors.name}>
          <Input id="name" name="name" placeholder="Ex.: Corte masculino" required />
        </Field>
        <Field label="Duração (min)" htmlFor="durationMin" error={errors.durationMin}>
          <Input id="durationMin" name="durationMin" type="number" min={5} max={1440} step={5} defaultValue={60} required />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Valor (R$)" htmlFor="price" error={errors.price}>
          <Input id="price" name="price" inputMode="decimal" placeholder="0,00" required />
        </Field>
        <Field label="Descrição" htmlFor="description" error={errors.description}>
          <Textarea id="description" name="description" rows={2} placeholder="Detalhes do serviço (opcional)" />
        </Field>
      </div>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Salvando…
          </>
        ) : (
          "Adicionar serviço"
        )}
      </Button>
    </form>
  );
}
