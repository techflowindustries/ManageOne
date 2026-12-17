"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import { formatCentsInput } from "@/lib/format";
import { createDepartmentAction, createPositionAction, upsertEmployeeProfileAction } from "./actions";

type Option = { id: string; name: string };

export function DepartmentForm() {
  const [state, formAction, pending] = useActionState(createDepartmentAction, {} as ActionState);
  return (
    <form action={formAction} className="space-y-2.5">
      <ActionFeedback state={state} />
      <Field label="Novo departamento" htmlFor="dept-name" error={state.fieldErrors?.name}>
        <Input id="dept-name" name="name" maxLength={80} placeholder="Ex.: Comercial" required />
      </Field>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Salvando..." : "Criar departamento"}
      </Button>
    </form>
  );
}

export function PositionForm({ departments }: { departments: Option[] }) {
  const [state, formAction, pending] = useActionState(createPositionAction, {} as ActionState);
  return (
    <form action={formAction} className="space-y-2.5">
      <ActionFeedback state={state} />
      <Field label="Novo cargo" htmlFor="pos-name" error={state.fieldErrors?.name}>
        <Input id="pos-name" name="name" maxLength={80} placeholder="Ex.: Vendedor" required />
      </Field>
      <Field label="Departamento" htmlFor="pos-dept" error={state.fieldErrors?.departmentId}>
        <Select id="pos-dept" name="departmentId" defaultValue="">
          <option value="">Sem departamento</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Descrição" htmlFor="pos-desc" error={state.fieldErrors?.description}>
        <Textarea id="pos-desc" name="description" className="min-h-14" maxLength={1000} />
      </Field>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Salvando..." : "Criar cargo"}
      </Button>
    </form>
  );
}

export type EmployeeProfileDefaults = {
  departmentId: string;
  positionId: string;
  admissionDate: string;
  terminationDate: string;
  contractType: string;
  salaryCents: number | null;
  notes: string;
};

export function EmployeeProfileForm({
  userId,
  departments,
  positions,
  defaults,
}: {
  userId: string;
  departments: Option[];
  positions: Option[];
  defaults: EmployeeProfileDefaults;
}) {
  const [state, formAction, pending] = useActionState(upsertEmployeeProfileAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <input type="hidden" name="userId" value={userId} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Departamento" htmlFor={`emp-dept-${userId}`} error={errors.departmentId}>
          <Select id={`emp-dept-${userId}`} name="departmentId" defaultValue={defaults.departmentId}>
            <option value="">Sem departamento</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Cargo" htmlFor={`emp-pos-${userId}`} error={errors.positionId}>
          <Select id={`emp-pos-${userId}`} name="positionId" defaultValue={defaults.positionId}>
            <option value="">Sem cargo</option>
            {positions.map((position) => (
              <option key={position.id} value={position.id}>
                {position.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Admissão" htmlFor={`emp-adm-${userId}`} error={errors.admissionDate}>
          <Input id={`emp-adm-${userId}`} name="admissionDate" type="date" defaultValue={defaults.admissionDate} />
        </Field>
        <Field label="Desligamento" htmlFor={`emp-term-${userId}`} error={errors.terminationDate}>
          <Input id={`emp-term-${userId}`} name="terminationDate" type="date" defaultValue={defaults.terminationDate} />
        </Field>
        <Field label="Contrato" htmlFor={`emp-contract-${userId}`} error={errors.contractType}>
          <Select id={`emp-contract-${userId}`} name="contractType" defaultValue={defaults.contractType}>
            <option value="CLT">CLT</option>
            <option value="PJ">PJ</option>
            <option value="AUTONOMO">Autônomo</option>
            <option value="ESTAGIO">Estágio</option>
            <option value="OUTRO">Outro</option>
          </Select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Salário (R$)" htmlFor={`emp-salary-${userId}`} error={errors.salary}>
          <Input
            id={`emp-salary-${userId}`}
            name="salary"
            inputMode="decimal"
            placeholder="0,00"
            defaultValue={defaults.salaryCents === null ? "" : formatCentsInput(defaults.salaryCents)}
          />
        </Field>
        <Field label="Observações" htmlFor={`emp-notes-${userId}`} error={errors.notes}>
          <Input id={`emp-notes-${userId}`} name="notes" maxLength={1000} defaultValue={defaults.notes} />
        </Field>
      </div>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Salvar perfil"}
      </Button>
    </form>
  );
}
