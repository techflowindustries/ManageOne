"use client";

import { useActionState } from "react";
import { AlertCircle } from "lucide-react";
import { completeOnboardingAction, type OnboardingState } from "./actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { Spinner } from "@/components/ui/skeleton";
import { businessTypes } from "@/lib/validation/auth";

const initialState: OnboardingState = {};

export function OnboardingForm({
  defaultCompanyName,
  defaultBusinessType,
  defaultPhone,
}: {
  defaultCompanyName: string;
  defaultBusinessType: string;
  defaultPhone: string;
}) {
  const [state, formAction, pending] = useActionState(completeOnboardingAction, initialState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <Field label="Nome da empresa" htmlFor="companyName" error={errors.companyName}>
        <Input id="companyName" name="companyName" defaultValue={defaultCompanyName} required />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tipo de negócio" htmlFor="businessType" error={errors.businessType}>
          <Select id="businessType" name="businessType" defaultValue={defaultBusinessType} required>
            <option value="" disabled>
              Selecione
            </option>
            {businessTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Telefone" htmlFor="phone" error={errors.phone} hint="Opcional">
          <Input id="phone" name="phone" type="tel" defaultValue={defaultPhone} placeholder="(00) 00000-0000" />
        </Field>
      </div>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Salvando…
          </>
        ) : (
          "Salvar e ver o plano"
        )}
      </Button>
    </form>
  );
}
