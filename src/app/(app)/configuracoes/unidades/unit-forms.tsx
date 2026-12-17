"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import {
  assignMemberUnitAction,
  createUnitAction,
  deleteUnitAction,
  setDefaultUnitAction,
  toggleUnitActiveAction,
} from "./actions";

type FormAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

export function CreateUnitForm() {
  const [state, formAction, pending] = useActionState(createUnitAction, {} as ActionState);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state.success]);

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome da unidade" htmlFor="unit-name" error={errors.name}>
          <Input id="unit-name" name="name" maxLength={120} placeholder="Ex.: Unidade Centro" required />
        </Field>
        <Field label="Código" htmlFor="unit-code" error={errors.code}>
          <Input id="unit-code" name="code" maxLength={20} placeholder="Ex.: CENTRO" required />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Telefone" htmlFor="unit-phone" error={errors.phone}>
          <Input id="unit-phone" name="phone" maxLength={30} inputMode="tel" />
        </Field>
        <Field label="Endereço" htmlFor="unit-address" error={errors.address}>
          <Input id="unit-address" name="address" maxLength={160} placeholder="Rua, número, bairro" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Cidade" htmlFor="unit-city" error={errors.city}>
          <Input id="unit-city" name="city" maxLength={80} />
        </Field>
        <Field label="UF" htmlFor="unit-state" error={errors.state}>
          <Input id="unit-state" name="state" maxLength={2} placeholder="SP" />
        </Field>
        <div className="space-y-2 self-end pb-1">
          <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
            <input
              type="checkbox"
              name="active"
              defaultChecked
              className="h-4 w-4 rounded border-line text-brand focus:ring-brand"
            />
            Unidade ativa
          </label>
          <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
            <input
              type="checkbox"
              name="isDefault"
              className="h-4 w-4 rounded border-line text-brand focus:ring-brand"
            />
            Unidade padrão
          </label>
        </div>
      </div>
      {errors.isDefault ? (
        <p className="text-[11.5px] text-danger" role="alert">
          {errors.isDefault}
        </p>
      ) : null}
      <p className="text-[11.5px] text-muted">
        A unidade padrão é sugerida como referência organizacional e só pode haver uma por empresa.
      </p>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Criar unidade"}
      </Button>
    </form>
  );
}

export function InlineUnitActionForm({
  action,
  fields,
  label,
  pendingLabel,
  variant = "outline",
  confirmMessage,
}: {
  action: FormAction;
  fields: Record<string, string>;
  label: string;
  pendingLabel?: string;
  variant?: "outline" | "primary" | "ghost" | "danger" | "secondary";
  confirmMessage?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const feedback = state.error ?? state.success;

  return (
    <form
      action={formAction}
      className="inline-flex flex-col gap-1"
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? (pendingLabel ?? "Aguarde...") : label}
      </Button>
      {feedback ? (
        <span
          className={state.error ? "text-[11px] text-danger" : "text-[11px] text-success"}
          role={state.error ? "alert" : "status"}
        >
          {feedback}
        </span>
      ) : null}
    </form>
  );
}

export function UnitRowActions({
  unit,
}: {
  unit: { id: string; name: string; active: boolean; isDefault: boolean };
}) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      <InlineUnitActionForm
        action={toggleUnitActiveAction}
        fields={{ unitId: unit.id, active: unit.active ? "false" : "true" }}
        label={unit.active ? "Desativar" : "Ativar"}
      />
      {!unit.isDefault ? (
        <InlineUnitActionForm
          action={setDefaultUnitAction}
          fields={{ unitId: unit.id }}
          label="Definir padrão"
          variant="outline"
        />
      ) : null}
      <InlineUnitActionForm
        action={deleteUnitAction}
        fields={{ unitId: unit.id }}
        label="Remover"
        pendingLabel="Removendo..."
        variant="danger"
        confirmMessage={`Remover a unidade ${unit.name}? Os membros vinculados ficarão sem unidade.`}
      />
    </div>
  );
}

export function AssignMemberUnitForm({
  membershipId,
  unitId,
  units,
}: {
  membershipId: string;
  unitId: string | null;
  units: Array<{ id: string; name: string; code: string; active: boolean }>;
}) {
  const [state, formAction, pending] = useActionState(assignMemberUnitAction, {} as ActionState);
  const feedback = state.error ?? state.success;

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="membershipId" value={membershipId} />
      <label className="sr-only" htmlFor={`member-unit-${membershipId}`}>
        Unidade do membro
      </label>
      <Select
        id={`member-unit-${membershipId}`}
        name="unitId"
        defaultValue={unitId ?? ""}
        className="h-9 min-w-44 text-[12px]"
      >
        <option value="">Sem unidade</option>
        {units.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.name} ({unit.code})
            {unit.active ? "" : " — inativa"}
          </option>
        ))}
      </Select>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Salvando..." : "Salvar vínculo"}
      </Button>
      {feedback ? (
        <span
          className={state.error ? "text-[11px] text-danger" : "text-[11px] text-success"}
          role={state.error ? "alert" : "status"}
        >
          {feedback}
        </span>
      ) : null}
    </form>
  );
}
