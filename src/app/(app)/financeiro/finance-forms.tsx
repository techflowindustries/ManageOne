"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import {
  createBankAccountAction,
  createCostCenterAction,
  createFinancialCategoryAction,
  createFinancialEntryAction,
} from "./actions";

type Option = { id: string; name: string };
type CategoryOption = Option & { kind: "RECEBER" | "PAGAR" };

export function FinancialEntryForm({
  categories,
  costCenters,
  bankAccounts,
  customers,
  suppliers,
}: {
  categories: CategoryOption[];
  costCenters: Option[];
  bankAccounts: Option[];
  customers: Option[];
  suppliers: Option[];
}) {
  const [state, formAction, pending] = useActionState(createFinancialEntryAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tipo" htmlFor="kind" error={errors.kind}>
          <Select id="kind" name="kind" defaultValue="PAGAR">
            <option value="PAGAR">A pagar</option>
            <option value="RECEBER">A receber</option>
          </Select>
        </Field>
        <Field label="Vencimento" htmlFor="dueDate" error={errors.dueDate}>
          <Input id="dueDate" name="dueDate" type="date" required />
        </Field>
      </div>

      <Field label="Descrição" htmlFor="description" error={errors.description}>
        <Input id="description" name="description" maxLength={200} placeholder="Ex.: Aluguel, compra de material" required />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Valor (R$)" htmlFor="amount" error={errors.amount}>
          <Input id="amount" name="amount" inputMode="decimal" placeholder="0,00" required />
        </Field>
        <Field label="Categoria" htmlFor="categoryId" error={errors.categoryId}>
          <Select id="categoryId" name="categoryId" defaultValue="">
            <option value="">Sem categoria</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name} ({category.kind === "RECEBER" ? "receber" : "pagar"})
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Centro de custo" htmlFor="costCenterId" error={errors.costCenterId}>
          <Select id="costCenterId" name="costCenterId" defaultValue="">
            <option value="">Sem centro de custo</option>
            {costCenters.map((center) => (
              <option key={center.id} value={center.id}>
                {center.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Conta" htmlFor="bankAccountId" error={errors.bankAccountId}>
          <Select id="bankAccountId" name="bankAccountId" defaultValue="">
            <option value="">Sem conta</option>
            {bankAccounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cliente (opcional)" htmlFor="customerId" error={errors.customerId}>
          <Select id="customerId" name="customerId" defaultValue="">
            <option value="">Sem cliente</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Fornecedor (opcional)" htmlFor="supplierId" error={errors.supplierId}>
          <Select id="supplierId" name="supplierId" defaultValue="">
            <option value="">Sem fornecedor</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Lançando..." : "Lançar conta"}
      </Button>
    </form>
  );
}

export function FinanceSetupForms() {
  const [categoryState, categoryAction, categoryPending] = useActionState(
    createFinancialCategoryAction,
    {} as ActionState,
  );
  const [centerState, centerAction, centerPending] = useActionState(createCostCenterAction, {} as ActionState);
  const [accountState, accountAction, accountPending] = useActionState(createBankAccountAction, {} as ActionState);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <form action={categoryAction} className="space-y-2.5">
        <ActionFeedback state={categoryState} />
        <Field label="Nova categoria" htmlFor="cat-name" error={categoryState.fieldErrors?.name}>
          <Input id="cat-name" name="name" maxLength={80} placeholder="Ex.: Aluguel" required />
        </Field>
        <Field label="Tipo" htmlFor="cat-kind" error={categoryState.fieldErrors?.kind}>
          <Select id="cat-kind" name="kind" defaultValue="PAGAR">
            <option value="PAGAR">A pagar</option>
            <option value="RECEBER">A receber</option>
          </Select>
        </Field>
        <Button type="submit" size="sm" variant="outline" disabled={categoryPending}>
          {categoryPending ? "Salvando..." : "Criar categoria"}
        </Button>
      </form>

      <form action={centerAction} className="space-y-2.5">
        <ActionFeedback state={centerState} />
        <Field label="Novo centro de custo" htmlFor="cc-name" error={centerState.fieldErrors?.name}>
          <Input id="cc-name" name="name" maxLength={80} placeholder="Ex.: Loja centro" required />
        </Field>
        <Button type="submit" size="sm" variant="outline" disabled={centerPending}>
          {centerPending ? "Salvando..." : "Criar centro de custo"}
        </Button>
      </form>

      <form action={accountAction} className="space-y-2.5">
        <ActionFeedback state={accountState} />
        <Field label="Nova conta" htmlFor="acc-name" error={accountState.fieldErrors?.name}>
          <Input id="acc-name" name="name" maxLength={80} placeholder="Ex.: Conta principal" required />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Tipo" htmlFor="acc-type" error={accountState.fieldErrors?.type}>
            <Select id="acc-type" name="type" defaultValue="CONTA_CORRENTE">
              <option value="CONTA_CORRENTE">Conta corrente</option>
              <option value="POUPANCA">Poupança</option>
              <option value="CAIXA">Caixa</option>
              <option value="OUTRO">Outro</option>
            </Select>
          </Field>
          <Field label="Saldo inicial" htmlFor="acc-balance" error={accountState.fieldErrors?.openingBalance}>
            <Input id="acc-balance" name="openingBalance" inputMode="decimal" placeholder="0,00" />
          </Field>
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={accountPending}>
          {accountPending ? "Salvando..." : "Criar conta"}
        </Button>
      </form>
    </div>
  );
}
