"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import { assignCustomerTagAction, createCustomerTagAction, createOpportunityAction } from "./actions";

type Option = { id: string; name: string };

export function OpportunityForm({
  customers,
  members,
}: {
  customers: Option[];
  members: Option[];
}) {
  const [state, formAction, pending] = useActionState(createOpportunityAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cliente" htmlFor="opp-customer" error={errors.customerId}>
          <Select id="opp-customer" name="customerId" defaultValue="" required>
            <option value="">Selecione</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Responsável" htmlFor="opp-owner" error={errors.ownerId}>
          <Select id="opp-owner" name="ownerId" defaultValue="">
            <option value="">Sem responsável</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="Título" htmlFor="opp-title" error={errors.title}>
        <Input id="opp-title" name="title" maxLength={160} placeholder="Ex.: Proposta de manutenção mensal" required />
      </Field>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Valor (R$)" htmlFor="opp-value" error={errors.value}>
          <Input id="opp-value" name="value" inputMode="decimal" placeholder="0,00" />
        </Field>
        <Field label="Probabilidade (%)" htmlFor="opp-prob" error={errors.probability}>
          <Input id="opp-prob" name="probability" type="number" min={0} max={100} defaultValue={30} />
        </Field>
        <Field label="Previsão de fechamento" htmlFor="opp-date" error={errors.expectedCloseDate}>
          <Input id="opp-date" name="expectedCloseDate" type="date" />
        </Field>
      </div>

      <Field label="Origem" htmlFor="opp-source" error={errors.source}>
        <Input id="opp-source" name="source" maxLength={80} placeholder="Ex.: Indicação, WhatsApp" />
      </Field>

      <Field label="Notas" htmlFor="opp-notes" error={errors.notes}>
        <Textarea id="opp-notes" name="notes" className="min-h-16" maxLength={2000} />
      </Field>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Criando..." : "Criar oportunidade"}
      </Button>
    </form>
  );
}

export function TagForms({
  customers,
  tags,
}: {
  customers: Option[];
  tags: Array<Option & { color: string }>;
}) {
  const [state, formAction, pending] = useActionState(createCustomerTagAction, {} as ActionState);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <form action={formAction} className="space-y-2.5">
        <ActionFeedback state={state} />
        <Field label="Nova tag" htmlFor="tag-name" error={state.fieldErrors?.name}>
          <Input id="tag-name" name="name" maxLength={40} placeholder="Ex.: VIP" required />
        </Field>
        <div className="flex items-end gap-2">
          <Field label="Cor" htmlFor="tag-color" error={state.fieldErrors?.color} className="flex-1">
            <Input id="tag-color" name="color" type="color" defaultValue="#2563eb" className="h-10 p-1" />
          </Field>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            {pending ? "Salvando..." : "Criar tag"}
          </Button>
        </div>
      </form>

      <form action={assignCustomerTagAction} className="space-y-2.5">
        <Field label="Cliente" htmlFor="link-customer">
          <Select id="link-customer" name="customerId" defaultValue="" required>
            <option value="">Selecione</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tag" htmlFor="link-tag">
          <Select id="link-tag" name="tagId" defaultValue="" required>
            <option value="">Selecione</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" size="sm" variant="outline" disabled={customers.length === 0 || tags.length === 0}>
          Aplicar tag
        </Button>
      </form>
    </div>
  );
}
