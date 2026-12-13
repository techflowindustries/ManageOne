"use client";

import { useActionState, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { PasswordInput } from "@/components/ui/password-input";
import { createMemberAction } from "./actions";
import { MODULES } from "./modules";

export function MemberCreateForm({ canCreateAdmin = false }: { canCreateAdmin?: boolean }) {
  const [state, formAction, pending] = useActionState(createMemberAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};
  const [role, setRole] = useState("FUNCIONARIO");

  return (
    <form action={formAction} className="space-y-3.5">
      {state.error ? (
        <div className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]" role="alert">
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}
      {state.success ? (
        <div className="flex gap-2 rounded-lg border border-[#c9ecdd] bg-success-soft px-3 py-2 text-[12px] text-[#0a5c40]" role="status">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.success}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome completo" htmlFor="name" error={errors.name}>
          <Input id="name" name="name" required maxLength={120} placeholder="Ex.: Ana Lima" />
        </Field>
        <Field label="E-mail de acesso" htmlFor="email" error={errors.email}>
          <Input id="email" name="email" type="email" required placeholder="ana@empresa.com" />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Perfil" htmlFor="role" error={errors.role}>
          <Select id="role" name="role" value={role} onChange={(event) => setRole(event.target.value)}>
            <option value="FUNCIONARIO">Funcionário (módulos liberados)</option>
            {canCreateAdmin ? <option value="ADMINISTRADOR">Administrador (acesso operacional completo)</option> : null}
          </Select>
        </Field>
        <Field
          label="Cargo"
          htmlFor="jobTitle"
          error={errors.jobTitle}
          hint={canCreateAdmin ? "Opcional." : "Opcional. Administradores são criados apenas pelo proprietário."}
        >
          <Input id="jobTitle" name="jobTitle" maxLength={80} placeholder="Ex.: Recepção" />
        </Field>
      </div>

      <Field label="Senha inicial" htmlFor="password" error={errors.password} hint="Mínimo de 10 caracteres, com letras e números. A pessoa pode trocar depois.">
        <PasswordInput id="password" name="password" autoComplete="new-password" minLength={10} />
      </Field>

      {role === "FUNCIONARIO" ? (
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium text-ink">Módulos liberados</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {MODULES.map((module) => (
              <label key={module.key} className="flex items-center gap-2 rounded-md border border-line px-2.5 py-1.5 text-[12px] text-slate-700">
                <input type="checkbox" name={`module_${module.key}`} className="h-3.5 w-3.5 rounded border-line text-brand focus:ring-brand" />
                {module.label}
              </label>
            ))}
          </div>
          {errors.modules ? <p className="mt-1.5 text-[12.5px] font-medium text-danger">{errors.modules}</p> : null}
          {errors["modules"] ? null : null}
        </fieldset>
      ) : (
        <p className="text-[11.5px] text-muted">Administradores acessam todos os módulos operacionais, sem acesso ao painel global.</p>
      )}

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Criando acesso..." : "Criar acesso"}
      </Button>
    </form>
  );
}
