"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { registerAction, type ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/skeleton";
import { businessTypes } from "@/lib/validation/auth";

const initialState: ActionState = {};

export function RegisterForm() {
  const [state, formAction, pending] = useActionState(registerAction, initialState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <Field label="Nome completo" htmlFor="name" error={errors.name}>
        <Input id="name" name="name" autoComplete="name" placeholder="Como você se chama" required autoFocus />
      </Field>

      <Field label="E-mail" htmlFor="email" error={errors.email}>
        <Input id="email" name="email" type="email" inputMode="email" autoComplete="email" placeholder="voce@empresa.com.br" required />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Senha" htmlFor="password" error={errors.password} hint="Mínimo 10 caracteres, com letras e números.">
          <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="Crie uma senha" minLength={10} />
        </Field>
        <Field label="Confirmar senha" htmlFor="passwordConfirm" error={errors.passwordConfirm}>
          <PasswordInput id="passwordConfirm" name="passwordConfirm" autoComplete="new-password" placeholder="Repita a senha" />
        </Field>
      </div>

      <div className="rounded-lg border border-line bg-surface/70 p-4">
        <p className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-muted">Sua empresa</p>

        <div className="mt-3 space-y-4">
          <Field label="Nome da empresa" htmlFor="companyName" error={errors.companyName}>
            <Input id="companyName" name="companyName" autoComplete="organization" placeholder="Ex.: Barbearia Central" required />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo de negócio" htmlFor="businessType" error={errors.businessType}>
              <Select id="businessType" name="businessType" defaultValue="" required>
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

            <Field label="Telefone (opcional)" htmlFor="phone" error={errors.phone}>
              <Input id="phone" name="phone" type="tel" autoComplete="tel" placeholder="(00) 00000-0000" />
            </Field>
          </div>
        </div>
      </div>

      <p className="text-[11.5px] leading-relaxed text-muted">
        Ao criar a conta, você concorda com os{" "}
        <Link href="/termos" className="font-medium text-brand hover:text-brand-strong">
          Termos de uso
        </Link>{" "}
        e a{" "}
        <Link href="/privacidade" className="font-medium text-brand hover:text-brand-strong">
          Política de privacidade
        </Link>
        .
      </p>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Criando conta…
          </>
        ) : (
          "Criar minha conta"
        )}
      </Button>
    </form>
  );
}
