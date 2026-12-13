"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { Spinner } from "@/components/ui/skeleton";

type Option = { id: string; name: string };
type ServiceOption = Option & { durationMin: number; priceCents: number; active?: boolean };

export function AppointmentForm({
  action,
  customers,
  services,
  employees,
  defaults,
  submitLabel,
  canChooseEmployee = true,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  customers: Option[];
  services: ServiceOption[];
  employees: Option[];
  defaults?: {
    id?: string;
    customerId?: string;
    serviceId?: string;
    employeeId?: string;
    date?: string;
    time?: string;
    durationMin?: number;
    priceCents?: number;
    notes?: string;
  };
  submitLabel: string;
  canChooseEmployee?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  const [serviceId, setServiceId] = useState(defaults?.serviceId ?? "");
  const [duration, setDuration] = useState(String(defaults?.durationMin ?? 60));
  const [price, setPrice] = useState(((defaults?.priceCents ?? 0) / 100).toFixed(2).replace(".", ","));

  function onServiceChange(value: string) {
    setServiceId(value);
    const service = services.find((item) => item.id === value);
    if (service) {
      setDuration(String(service.durationMin));
      setPrice((service.priceCents / 100).toFixed(2).replace(".", ","));
    }
  }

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
          antes de criar o agendamento.
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Cliente" htmlFor="customerId" error={errors.customerId}>
          <Select id="customerId" name="customerId" defaultValue={defaults?.customerId ?? ""} required>
            <option value="" disabled>
              Selecione o cliente
            </option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Serviço" htmlFor="serviceId" error={errors.serviceId} hint="Opcional — define duração e valor">
          <Select id="serviceId" name="serviceId" value={serviceId} onChange={(event) => onServiceChange(event.target.value)}>
            <option value="">Sem serviço específico</option>
            {services
              .filter((service) => service.active !== false)
              .map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
          </Select>
        </Field>
      </div>

      {canChooseEmployee ? (
        <Field label="Funcionário responsável" htmlFor="employeeId" error={errors.employeeId}>
          <Select id="employeeId" name="employeeId" defaultValue={defaults?.employeeId ?? ""}>
            <option value="">Não definir</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Data" htmlFor="date" error={errors.date}>
          <Input id="date" name="date" type="date" defaultValue={defaults?.date ?? ""} required />
        </Field>
        <Field label="Horário" htmlFor="time" error={errors.time}>
          <Input id="time" name="time" type="time" step={300} defaultValue={defaults?.time ?? "09:00"} required />
        </Field>
        <Field label="Duração (min)" htmlFor="durationMin" error={errors.durationMin}>
          <Input
            id="durationMin"
            name="durationMin"
            type="number"
            min={5}
            max={1440}
            step={5}
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
            required
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Valor (R$)" htmlFor="price" error={errors.price}>
          <Input
            id="price"
            name="price"
            inputMode="decimal"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="0,00"
          />
        </Field>
        <Field label="Observações" htmlFor="notes" error={errors.notes}>
          <Input id="notes" name="notes" defaultValue={defaults?.notes ?? ""} placeholder="Preferências, detalhes…" />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button type="submit" disabled={pending}>
          {pending ? (
            <>
              <Spinner /> Salvando…
            </>
          ) : (
            submitLabel
          )}
        </Button>
        <Link href="/agenda" className="text-[12.5px] font-medium text-muted hover:text-ink">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
