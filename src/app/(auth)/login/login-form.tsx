"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { loginAction, type ActionState } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/card";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/skeleton";

const initialState: ActionState = {};

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const [state, formAction, pending] = useActionState(loginAction, initialState);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {notice ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-3 text-[13px] text-[#0a5c40]">
          {notice}
        </div>
      ) : null}

      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      <input type="hidden" name="next" value={next ?? ""} />

      <Field label="E-mail ou usuário" htmlFor="email" error={state.fieldErrors?.email}>
        <Input
          id="email"
          name="email"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="voce@empresa.com.br"
          required
          autoFocus
          aria-invalid={Boolean(state.fieldErrors?.email)}
        />
      </Field>

      <Field label="Senha" htmlFor="password" error={state.fieldErrors?.password}>
        <PasswordInput id="password" name="password" autoComplete="current-password" placeholder="Sua senha" />
      </Field>

      <div className="flex items-center justify-between">
        <Link href="/recuperar-senha" className="text-[12.5px] font-medium text-brand hover:text-brand-strong">
          Esqueci minha senha
        </Link>
      </div>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Entrando…
          </>
        ) : (
          "Entrar"
        )}
      </Button>
    </form>
  );
}
