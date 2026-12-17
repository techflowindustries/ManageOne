"use client";

import { useActionState, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import { formatCurrency, parseCents } from "@/lib/format";
import { createPurchaseOrderAction, createSupplierAction } from "./actions";

type Option = { id: string; name: string };
type ProductOption = { id: string; name: string; code: string | null };

export function SupplierForm() {
  const [state, formAction, pending] = useActionState(createSupplierAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <Field label="Nome do fornecedor" htmlFor="supplier-name" error={errors.name}>
        <Input id="supplier-name" name="name" maxLength={120} required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Documento (CNPJ/CPF)" htmlFor="supplier-document" error={errors.document}>
          <Input id="supplier-document" name="document" maxLength={30} />
        </Field>
        <Field label="Telefone" htmlFor="supplier-phone" error={errors.phone}>
          <Input id="supplier-phone" name="phone" maxLength={30} />
        </Field>
      </div>
      <Field label="E-mail" htmlFor="supplier-email" error={errors.email}>
        <Input id="supplier-email" name="email" type="email" />
      </Field>
      <Field label="Observações" htmlFor="supplier-notes" error={errors.notes}>
        <Textarea id="supplier-notes" name="notes" className="min-h-16" maxLength={1000} />
      </Field>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Cadastrar fornecedor"}
      </Button>
    </form>
  );
}

type DraftItem = { productId: string; description: string; quantity: string; unitCost: string };

const EMPTY_ITEM: DraftItem = { productId: "", description: "", quantity: "1", unitCost: "" };

export function PurchaseOrderForm({
  suppliers,
  products,
}: {
  suppliers: Option[];
  products: ProductOption[];
}) {
  const [state, formAction, pending] = useActionState(createPurchaseOrderAction, {} as ActionState);
  const [items, setItems] = useState<DraftItem[]>([{ ...EMPTY_ITEM }]);

  function updateItem(index: number, patch: Partial<DraftItem>) {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function selectProduct(index: number, productId: string) {
    const product = products.find((p) => p.id === productId);
    updateItem(index, {
      productId,
      description: product ? product.name : items[index]?.description ?? "",
    });
  }

  const totalCents = items.reduce((sum, item) => {
    const unit = parseCents(item.unitCost) ?? 0;
    const qty = Number(item.quantity);
    return sum + (Number.isFinite(qty) && qty > 0 ? unit * Math.floor(qty) : 0);
  }, 0);

  const serializedItems = JSON.stringify(
    items.map((item) => ({
      productId: item.productId || "",
      description: item.description,
      quantity: item.quantity,
      unitCost: item.unitCost,
    })),
  );

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <input type="hidden" name="items" value={serializedItems} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Fornecedor" htmlFor="po-supplier" error={state.fieldErrors?.supplierId}>
          <Select id="po-supplier" name="supplierId" defaultValue="" required>
            <option value="">Selecione</option>
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Previsão de entrega" htmlFor="po-expected" error={state.fieldErrors?.expectedDate}>
          <Input id="po-expected" name="expectedDate" type="date" />
        </Field>
      </div>

      <div className="space-y-2">
        <p className="text-[12px] font-medium text-ink">Itens</p>
        {items.map((item, index) => (
          <div key={index} className="rounded-lg border border-line p-2.5">
            <div className="grid gap-2 sm:grid-cols-[1.2fr_1fr_0.5fr_0.7fr_auto] sm:items-end">
              <Field label="Produto (opcional)" htmlFor={`po-product-${index}`}>
                <Select
                  id={`po-product-${index}`}
                  value={item.productId}
                  onChange={(event) => selectProduct(index, event.target.value)}
                >
                  <option value="">Item avulso</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                      {product.code ? ` (${product.code})` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Descrição" htmlFor={`po-desc-${index}`}>
                <Input
                  id={`po-desc-${index}`}
                  value={item.description}
                  onChange={(event) => updateItem(index, { description: event.target.value })}
                  maxLength={300}
                  required
                />
              </Field>
              <Field label="Qtd." htmlFor={`po-qty-${index}`}>
                <Input
                  id={`po-qty-${index}`}
                  value={item.quantity}
                  onChange={(event) => updateItem(index, { quantity: event.target.value })}
                  type="number"
                  min={1}
                  max={1_000_000}
                  required
                />
              </Field>
              <Field label="Custo unit." htmlFor={`po-cost-${index}`}>
                <Input
                  id={`po-cost-${index}`}
                  value={item.unitCost}
                  onChange={(event) => updateItem(index, { unitCost: event.target.value })}
                  inputMode="decimal"
                  placeholder="0,00"
                  required
                />
              </Field>
              <button
                type="button"
                aria-label="Remover item"
                disabled={items.length <= 1}
                onClick={() => setItems((current) => current.filter((_, i) => i !== index))}
                className="mb-0.5 flex h-9 w-9 items-center justify-center rounded-md border border-line text-muted hover:bg-surface disabled:opacity-40"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setItems((current) => [...current, { ...EMPTY_ITEM }])}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-surface"
        >
          <Plus size={13} aria-hidden /> Adicionar item
        </button>
      </div>

      <Field label="Observações" htmlFor="po-notes" error={state.fieldErrors?.notes}>
        <Textarea id="po-notes" name="notes" className="min-h-16" maxLength={2000} />
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || suppliers.length === 0}>
          {pending ? "Criando..." : "Criar pedido"}
        </Button>
        <span className="text-[12px] text-muted">
          Total estimado: <strong className="tabular-nums text-ink">{formatCurrency(totalCents)}</strong>
        </span>
        {suppliers.length === 0 ? (
          <span className="text-[11.5px] text-muted">Cadastre um fornecedor para criar pedidos.</span>
        ) : null}
      </div>
    </form>
  );
}
