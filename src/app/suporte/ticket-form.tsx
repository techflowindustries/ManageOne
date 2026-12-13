"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { createSupportTicketAction } from "./actions";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/card";
import { Spinner } from "@/components/ui/skeleton";

const initialState: ActionState = {};

export function TicketForm({ loggedIn }: { loggedIn: boolean }) {
  const [state, formAction, pending] = useActionState(createSupportTicketAction, initialState);
  const errors = state.fieldErrors ?? {};

  if (!loggedIn) {
    return (
      <div className="rounded-lg border border-line bg-surface/60 px-4 py-4">
        <p className="text-[13px] font-medium text-ink">Abra um chamado pela sua conta</p>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          O chamado fica vinculado à empresa e ao histórico do suporte.{" "}
          <Link href="/login?next=/suporte" className="font-medium text-brand hover:text-brand-strong">
            Entrar
          </Link>{" "}
          ou{" "}
          <Link href="/cadastro" className="font-medium text-brand hover:text-brand-strong">
            criar conta
          </Link>
          .
        </p>
      </div>
    );
  }

  if (state.success) {
    return (
      <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-4 py-4">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-[#0a5c40]">
          <CheckCircle2 size={15} aria-hidden /> Chamado registrado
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

      <Field label="Assunto" htmlFor="subject" error={errors.subject}>
        <Input id="subject" name="subject" placeholder="Resumo do que precisa" required />
      </Field>

      <Field label="Descrição" htmlFor="message" error={errors.message}>
        <Textarea id="message" name="message" rows={5} placeholder="Explique o que aconteceu, em qual módulo e desde quando." required />
      </Field>

      <Button type="submit" disabled={pending}>
        {pending ? (
          <>
            <Spinner /> Enviando…
          </>
        ) : (
          "Abrir chamado"
        )}
      </Button>
    </form>
  );
}
