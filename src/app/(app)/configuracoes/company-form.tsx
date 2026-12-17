"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/card";
import { updateCompanySettingsAction } from "./actions";

export function CompanySettingsForm({
  defaults,
}: {
  defaults: {
    name: string;
    businessType: string;
    phone: string;
    brandColor: string;
    allowNegativeStock: boolean;
    lowStockAlerts: boolean;
    aiMonthlyLimit: number;
    appointmentReminderHours: number;
  };
}) {
  const [state, formAction, pending] = useActionState(updateCompanySettingsAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3.5">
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
        <Field label="Nome da empresa" htmlFor="company-name" error={errors.name}>
          <Input id="company-name" name="name" defaultValue={defaults.name} required maxLength={120} />
        </Field>
        <Field label="Segmento" htmlFor="businessType" error={errors.businessType}>
          <Input id="businessType" name="businessType" defaultValue={defaults.businessType} required maxLength={80} />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Telefone da empresa" htmlFor="company-phone" error={errors.phone}>
          <Input id="company-phone" name="phone" defaultValue={defaults.phone} maxLength={30} inputMode="tel" />
        </Field>
        <Field
          label="Cor da marca (opcional)"
          htmlFor="company-brand-color"
          error={errors.brandColor}
          hint="Hexadecimal no formato #RRGGBB. Vazio mantém o padrão."
        >
          <Input
            id="company-brand-color"
            name="brandColor"
            defaultValue={defaults.brandColor}
            maxLength={7}
            placeholder="#1f5ae0"
            pattern="#[0-9a-fA-F]{6}"
          />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Limite mensal de mensagens da IA" htmlFor="aiMonthlyLimit" error={errors.aiMonthlyLimit} hint="0 desativa o uso da IA.">
          <Input id="aiMonthlyLimit" name="aiMonthlyLimit" type="number" min={0} max={10000} defaultValue={defaults.aiMonthlyLimit} />
        </Field>
        <Field label="Aviso de agendamento (horas antes)" htmlFor="appointmentReminderHours" error={errors.appointmentReminderHours}>
          <Input
            id="appointmentReminderHours"
            name="appointmentReminderHours"
            type="number"
            min={0}
            max={168}
            defaultValue={defaults.appointmentReminderHours}
          />
        </Field>
      </div>

      <div className="space-y-2 rounded-lg border border-line px-3 py-2.5">
        <label className="flex items-start gap-2 text-[12.5px] text-slate-700">
          <input
            type="checkbox"
            name="allowNegativeStock"
            defaultChecked={defaults.allowNegativeStock}
            className="mt-0.5 h-4 w-4 rounded border-line text-brand focus:ring-brand"
          />
          Permitir saldo de estoque negativo em saídas
        </label>
        <label className="flex items-start gap-2 text-[12.5px] text-slate-700">
          <input
            type="checkbox"
            name="lowStockAlerts"
            defaultChecked={defaults.lowStockAlerts}
            className="mt-0.5 h-4 w-4 rounded border-line text-brand focus:ring-brand"
          />
          Exibir alertas de estoque baixo no menu e no painel
        </label>
      </div>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Salvar configurações"}
      </Button>
    </form>
  );
}
