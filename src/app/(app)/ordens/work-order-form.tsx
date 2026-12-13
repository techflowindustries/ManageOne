"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";

type Option = { id: string; name: string };

export type WorkOrderDefaults = {
  id?: string;
  customerId?: string;
  description?: string;
  assigneeId?: string;
  dueDate?: string;
  priority?: string;
  value?: string;
  notes?: string;
};

export function WorkOrderForm({
  action,
  customers,
  employees,
  defaults,
  submitLabel,
  cancelHref,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  customers: Option[];
  employees: Option[];
  defaults?: WorkOrderDefaults;
  submitLabel: string;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-4">
      {defaults?.id ? <input type="hidden" name="id" value={defaults.id} /> : null}

      {state.error ? (
        <div className="flex gap-2.5 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-3 text-[13px] text-[#8d231b]" role="alert">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}

      {customers.length === 0 ? (
        <div className="rounded-lg border border-[#f5e3c6] bg-warning-soft px-3.5 py-3 text-[12.5px] text-[#7a4807]">
          Nenhum cliente cadastrado.{" "}
          <Link href="/clientes/novo" className="font-medium underline">
            Cadastre um cliente
          </Link>{" "}
          antes de abrir a ordem.
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Cliente" htmlFor="customerId" error={errors.customerId}>
          <Select id="customerId" name="customerId" defaultValue={defaults?.customerId ?? ""} required>
            <option value="">Selecione o cliente</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Responsável" htmlFor="assigneeId" error={errors.assigneeId} hint="Opcional. A pessoa recebe uma notificação.">
          <Select id="assigneeId" name="assigneeId" defaultValue={defaults?.assigneeId ?? ""}>
            <option value="">Sem responsável</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="Descrição do serviço" htmlFor="description" error={errors.description}>
        <Textarea
          id="description"
          name="description"
          defaultValue={defaults?.description ?? ""}
          placeholder="O que precisa ser feito, materiais e combinados com o cliente."
          required
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Prazo" htmlFor="dueDate" error={errors.dueDate} hint="Opcional. Gera lembrete.">
          <Input id="dueDate" name="dueDate" type="date" defaultValue={defaults?.dueDate ?? ""} />
        </Field>
        <Field label="Prioridade" htmlFor="priority" error={errors.priority}>
          <Select id="priority" name="priority" defaultValue={defaults?.priority ?? "MEDIA"}>
            <option value="BAIXA">Baixa</option>
            <option value="MEDIA">Média</option>
            <option value="ALTA">Alta</option>
            <option value="URGENTE">Urgente</option>
          </Select>
        </Field>
        <Field label="Valor (R$)" htmlFor="value" error={errors.value} hint="Pode ser preenchido depois.">
          <Input id="value" name="value" defaultValue={defaults?.value ?? ""} placeholder="0,00" inputMode="decimal" />
        </Field>
      </div>

      <Field label="Observações internas" htmlFor="notes" error={errors.notes}>
        <Textarea id="notes" name="notes" defaultValue={defaults?.notes ?? ""} />
      </Field>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={pending || customers.length === 0}>
          {pending ? "Salvando..." : submitLabel}
        </Button>
        <Link href={cancelHref} className="rounded-lg px-3 py-2 text-[13px] font-medium text-muted hover:text-ink">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
