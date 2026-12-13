"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowLeft, AlertCircle } from "lucide-react";
import { forgotPasswordAction, type ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/card";
import { Spinner } from "@/components/ui/skeleton";

const initialState: ActionState = {};

export function ForgotForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, initialState);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      {state.success ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-3 text-[13px] leading-relaxed text-[#0a5c40]">
          {state.success}
          {state.devResetLink ? (
            <a href={state.devResetLink} className="mt-2 block break-all font-medium underline">
              {state.devResetLink}
            </a>
          ) : null}
        </div>
      ) : null}

      <Field label="E-mail da conta" htmlFor="email" error={state.fieldErrors?.email}>
        <Input id="email" name="email" type="email" autoComplete="email" placeholder="voce@empresa.com.br" required autoFocus />
      </Field>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Enviando…
          </>
        ) : (
          "Enviar instruções"
        )}
      </Button>

      <Link href="/login" className="flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-muted hover:text-ink">
        <ArrowLeft size={13} aria-hidden /> Voltar para o login
      </Link>
    </form>
  );
}
