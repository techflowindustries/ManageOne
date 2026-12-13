"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { resetPasswordAction } from "@/app/(auth)/redefinir-senha/actions";
import type { ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/card";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/skeleton";

const initialState: ActionState = {};

export function ResetForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(resetPasswordAction, initialState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <input type="hidden" name="token" value={token} />

      <Field label="Nova senha" htmlFor="password" error={errors.password} hint="Mínimo 10 caracteres, com letras e números.">
        <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="Nova senha" minLength={10} />
      </Field>

      <Field label="Confirmar nova senha" htmlFor="passwordConfirm" error={errors.passwordConfirm}>
        <PasswordInput id="passwordConfirm" name="passwordConfirm" autoComplete="new-password" placeholder="Repita a nova senha" />
      </Field>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Salvando…
          </>
        ) : (
          "Redefinir senha"
        )}
      </Button>

      <Link href="/login" className="block text-center text-[12.5px] font-medium text-muted hover:text-ink">
        Voltar para o login
      </Link>
    </form>
  );
}
