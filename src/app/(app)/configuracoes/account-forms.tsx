"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/card";
import { changePasswordAction, updateProfileAction } from "./actions";

function Feedback({ state }: { state: ActionState }) {
  if (state.error) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
        <AlertCircle size={13} aria-hidden /> {state.error}
      </p>
    );
  }
  if (state.success) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-success" role="status">
        <CheckCircle2 size={13} aria-hidden /> {state.success}
      </p>
    );
  }
  return null;
}

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const [state, formAction, pending] = useActionState(updateProfileAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <Feedback state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome" htmlFor="profile-name" error={errors.name}>
          <Input id="profile-name" name="name" defaultValue={name} required maxLength={120} />
        </Field>
        <Field label="E-mail" htmlFor="profile-email" hint="O e-mail de acesso não pode ser alterado aqui.">
          <Input id="profile-email" defaultValue={email} disabled />
        </Field>
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Salvando..." : "Salvar perfil"}
      </Button>
    </form>
  );
}

export function PasswordForm() {
  const [state, formAction, pending] = useActionState(changePasswordAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <Feedback state={state} />
      <Field label="Senha atual" htmlFor="currentPassword" error={errors.currentPassword}>
        <Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nova senha" htmlFor="newPassword" error={errors.newPassword} hint="10+ caracteres, letras e números.">
          <Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" minLength={10} required />
        </Field>
        <Field label="Confirmar nova senha" htmlFor="confirmPassword" error={errors.confirmPassword}>
          <Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" minLength={10} required />
        </Field>
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {pending ? "Alterando..." : "Alterar senha"}
      </Button>
    </form>
  );
}
