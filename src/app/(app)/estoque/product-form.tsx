"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";

type Category = { id: string; name: string };

export type ProductDefaults = {
  id?: string;
  name?: string;
  code?: string;
  description?: string;
  categoryId?: string;
  minStock?: number;
  cost?: string;
  price?: string;
  supplier?: string;
};

export function ProductForm({
  action,
  categories,
  defaults,
  submitLabel,
  cancelHref,
  mode,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  categories: Category[];
  defaults?: ProductDefaults;
  submitLabel: string;
  cancelHref: string;
  mode: "create" | "edit";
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

      <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
        <Field label="Nome do produto" htmlFor="name" error={errors.name}>
          <Input id="name" name="name" defaultValue={defaults?.name ?? ""} placeholder="Ex.: Shampoo 500 ml" required />
        </Field>
        <Field label="Código" htmlFor="code" error={errors.code} hint="Opcional.">
          <Input id="code" name="code" defaultValue={defaults?.code ?? ""} placeholder="SKU-001" />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Categoria" htmlFor="categoryId" error={errors.categoryId}>
          <Select id="categoryId" name="categoryId" defaultValue={defaults?.categoryId ?? ""}>
            <option value="">Sem categoria</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Fornecedor" htmlFor="supplier" error={errors.supplier}>
          <Input id="supplier" name="supplier" defaultValue={defaults?.supplier ?? ""} placeholder="Opcional" />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Estoque mínimo" htmlFor="minStock" error={errors.minStock} hint="Gera alerta ao atingir.">
          <Input id="minStock" name="minStock" type="number" min={0} step={1} defaultValue={defaults?.minStock ?? 0} required />
        </Field>
        <Field label="Custo unitário (R$)" htmlFor="cost" error={errors.cost}>
          <Input id="cost" name="cost" defaultValue={defaults?.cost ?? ""} placeholder="0,00" inputMode="decimal" />
        </Field>
        <Field label="Preço de venda (R$)" htmlFor="price" error={errors.price}>
          <Input id="price" name="price" defaultValue={defaults?.price ?? ""} placeholder="0,00" inputMode="decimal" />
        </Field>
      </div>

      {mode === "create" ? (
        <Field
          label="Quantidade inicial"
          htmlFor="quantity"
          error={errors.quantity}
          hint="Será registrada como entrada de saldo inicial no histórico."
        >
          <Input id="quantity" name="quantity" type="number" min={0} step={1} defaultValue={0} />
        </Field>
      ) : null}

      <Field label="Descrição" htmlFor="description" error={errors.description}>
        <Textarea id="description" name="description" defaultValue={defaults?.description ?? ""} />
      </Field>

      {categories.length === 0 ? (
        <p className="text-[11.5px] text-muted">
          Ainda não há categorias.{" "}
          <Link href="/estoque/categorias" className="font-medium text-brand hover:text-brand-strong">
            Crie categorias para organizar o estoque
          </Link>
          .
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando..." : submitLabel}
        </Button>
        <Link href={cancelHref} className="rounded-lg px-3 py-2 text-[13px] font-medium text-muted hover:text-ink">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
