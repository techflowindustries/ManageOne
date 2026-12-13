"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/card";

export type CustomerDefaults = {
  id?: string;
  name?: string;
  phone?: string;
  email?: string;
  notes?: string;
  marketingOptIn?: boolean;
};

export function CustomerForm({
  action,
  defaults,
  submitLabel,
  cancelHref,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  defaults?: CustomerDefaults;
  submitLabel: string;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4">
      {defaults?.id ? <input type="hidden" name="id" value={defaults.id} /> : null}

      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <Field label="Nome completo" htmlFor="name" error={errors.name}>
        <Input
          id="name"
          name="name"
          defaultValue={defaults?.name ?? ""}
          placeholder="Ex.: Maria Souza"
          autoComplete="name"
          required
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Telefone / WhatsApp" htmlFor="phone" error={errors.phone} hint="Somente números e DDD, se possível.">
          <Input
            id="phone"
            name="phone"
            defaultValue={defaults?.phone ?? ""}
            placeholder="(47) 99999-0000"
            inputMode="tel"
            autoComplete="tel"
          />
        </Field>

        <Field label="E-mail" htmlFor="email" error={errors.email}>
          <Input
            id="email"
            name="email"
            type="email"
            defaultValue={defaults?.email ?? ""}
            placeholder="cliente@email.com"
            autoComplete="email"
          />
        </Field>
      </div>

      <Field label="Observações" htmlFor="notes" error={errors.notes} hint="Preferências, histórico e combinados. Visível para a equipe.">
        <Textarea id="notes" name="notes" defaultValue={defaults?.notes ?? ""} placeholder="Ex.: prefere atendimento pela manhã." />
      </Field>

      <label className="flex items-start gap-2.5 rounded-lg border border-line bg-surface/60 px-3.5 py-3">
        <input
          type="checkbox"
          name="marketingOptIn"
          defaultChecked={defaults?.marketingOptIn ?? false}
          className="mt-0.5 h-4 w-4 rounded border-line text-brand focus:ring-brand"
        />
        <span className="text-[12.5px] leading-relaxed text-muted">
          O cliente autorizou receber comunicações de retorno e novidades. Registre apenas com consentimento.
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando..." : submitLabel}
        </Button>
        <Link
          href={cancelHref}
          className="rounded-lg px-3 py-2 text-[13px] font-medium text-muted hover:text-ink"
        >
          Cancelar
        </Link>
      </div>
    </form>
  );
}
