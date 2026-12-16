"use client";

import { useActionState, useState } from "react";
import { AlertCircle, CheckCircle2, KeyRound, Save } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { PasswordInput } from "@/components/ui/password-input";
import { resetMemberPasswordAction, updateMemberAction } from "./actions";
import { MODULES } from "./modules";
import type { CompanyRole, ModuleKey } from "@prisma/client";

export type MemberDefaults = {
  membershipId: string;
  name: string;
  role: CompanyRole;
  jobTitle: string;
  moduleAccess: ModuleKey[];
  active: boolean;
};

export function MemberEditor({ member, canManageAdmins = false }: { member: MemberDefaults; canManageAdmins?: boolean }) {
  const [updateState, updateAction, updating] = useActionState(updateMemberAction, {} as ActionState);
  const [resetState, resetAction, resetting] = useActionState(resetMemberPasswordAction, {} as ActionState);
  const [role, setRole] = useState<string>(member.role);

  const updateErrors = updateState.fieldErrors ?? {};
  const resetErrors = resetState.fieldErrors ?? {};

  return (
    <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
      <form action={updateAction} className="space-y-3">
        <input type="hidden" name="membershipId" value={member.membershipId} />

        {updateState.error ? (
          <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
            <AlertCircle size={13} aria-hidden /> {updateState.error}
          </p>
        ) : null}
        {updateState.success ? (
          <p className="flex items-center gap-1.5 text-[12px] text-success" role="status">
            <CheckCircle2 size={13} aria-hidden /> {updateState.success}
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Perfil" htmlFor={`role-${member.membershipId}`} error={updateErrors.role}>
            <Select
              id={`role-${member.membershipId}`}
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
            >
              <option value="FUNCIONARIO">Funcionário</option>
              {canManageAdmins ? <option value="ADMINISTRADOR">Administrador</option> : null}
            </Select>
          </Field>
          <Field label="Cargo" htmlFor={`job-${member.membershipId}`} error={updateErrors.jobTitle}>
            <Input id={`job-${member.membershipId}`} name="jobTitle" defaultValue={member.jobTitle} maxLength={80} />
          </Field>
        </div>

        {role === "FUNCIONARIO" ? (
          <div>
            <p className="mb-1.5 text-[12.5px] font-medium text-ink">Módulos liberados</p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {MODULES.map((module) => (
                <label key={module.key} className="flex items-center gap-2 rounded-md border border-line px-2.5 py-1.5 text-[11.5px] text-slate-700">
                  <input
                    type="checkbox"
                    name={`module_${module.key}`}
                    defaultChecked={member.moduleAccess.includes(module.key)}
                    className="h-3.5 w-3.5 rounded border-line text-brand focus:ring-brand"
                  />
                  {module.label}
                </label>
              ))}
            </div>
            {updateErrors.modules ? <p className="mt-1.5 text-[12px] text-danger">{updateErrors.modules}</p> : null}
          </div>
        ) : null}

        <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
          <input type="checkbox" name="active" defaultChecked={member.active} className="h-4 w-4 rounded border-line text-brand focus:ring-brand" />
          Acesso ativo (desmarcar encerra as sessões da pessoa nesta empresa)
        </label>

        <Button type="submit" size="sm" variant="outline" disabled={updating}>
          <Save size={13} aria-hidden /> {updating ? "Salvando..." : "Salvar acesso"}
        </Button>
      </form>

      <form action={resetAction} className="space-y-2.5 rounded-lg border border-line bg-surface/50 p-3">
        <input type="hidden" name="membershipId" value={member.membershipId} />
        <p className="text-[12px] font-semibold text-ink">Redefinir senha</p>
        <p className="text-[11px] leading-relaxed text-muted">
          Define uma nova senha para {member.name} e encerra as sessões antigas. Disponível apenas para vínculo ativo desta empresa e contas sem vínculo ativo em outra empresa.
        </p>
        {resetState.error ? <p className="text-[12px] text-danger">{resetState.error}</p> : null}
        {resetState.success ? <p className="text-[12px] text-success">{resetState.success}</p> : null}
        <PasswordInput
          id={`password-${member.membershipId}`}
          name="password"
          autoComplete="new-password"
          placeholder="Nova senha (10+ caracteres)"
          minLength={10}
        />
        {resetErrors.password ? <p className="text-[12px] text-danger">{resetErrors.password}</p> : null}
        <Button type="submit" size="sm" variant="secondary" disabled={resetting}>
          <KeyRound size={13} aria-hidden /> {resetting ? "Redefinindo..." : "Redefinir senha"}
        </Button>
      </form>
    </div>
  );
}
