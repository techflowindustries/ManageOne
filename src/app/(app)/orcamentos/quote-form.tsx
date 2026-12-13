"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, Plus, Trash2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";

type Option = { id: string; name: string };

export type QuoteItemDefaults = { description: string; quantity: string; unitPrice: string };

export type QuoteDefaults = {
  id?: string;
  customerId?: string;
  validUntil?: string;
  discount?: string;
  notes?: string;
  items?: QuoteItemDefaults[];
};

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function toCents(value: string): number {
  const clean = value.replace(/[^\d,.-]/g, "").trim();
  if (!clean) return 0;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

function toQuantity(value: string): number {
  const clean = value.replace(/[^\d,.-]/g, "").trim();
  if (!clean) return 0;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function QuoteForm({
  action,
  customers,
  defaults,
  submitLabel,
  cancelHref,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  customers: Option[];
  defaults?: QuoteDefaults;
  submitLabel: string;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  const [items, setItems] = useState<QuoteItemDefaults[]>(
    defaults?.items?.length
      ? defaults.items
      : [{ description: "", quantity: "1", unitPrice: "" }],
  );
  const [discount, setDiscount] = useState(defaults?.discount ?? "0,00");

  const totals = useMemo(() => {
    const subtotal = items.reduce((sum, item) => sum + Math.round(toQuantity(item.quantity) * toCents(item.unitPrice)), 0);
    const safeDiscount = Math.min(toCents(discount), subtotal);
    return { subtotal, discount: safeDiscount, total: subtotal - safeDiscount };
  }, [items, discount]);

  function updateItem(index: number, patch: Partial<QuoteItemDefaults>) {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  return (
    <form action={formAction} className="space-y-4">
      {defaults?.id ? <input type="hidden" name="id" value={defaults.id} /> : null}
      <input type="hidden" name="items" value={JSON.stringify(items)} />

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
          antes de criar o orçamento.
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

        <Field label="Válido até" htmlFor="validUntil" error={errors.validUntil} hint="Opcional. Após essa data o orçamento pode ser marcado como expirado.">
          <Input id="validUntil" name="validUntil" type="date" defaultValue={defaults?.validUntil ?? ""} />
        </Field>
      </div>

      <section className="rounded-lg border border-line">
        <div className="flex items-center justify-between border-b border-line bg-[#fafbfd] px-3.5 py-2.5">
          <p className="text-[12.5px] font-semibold text-ink">Itens do orçamento</p>
          <button
            type="button"
            onClick={() => setItems((current) => [...current, { description: "", quantity: "1", unitPrice: "" }])}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2 py-1 text-[11.5px] font-medium text-slate-600 hover:bg-surface"
          >
            <Plus size={13} aria-hidden /> Adicionar item
          </button>
        </div>

        <div className="space-y-2.5 p-3.5">
          {errors.items ? <p className="text-[12.5px] font-medium text-danger">{errors.items}</p> : null}

          {items.map((item, index) => {
            const lineTotal = Math.round(toQuantity(item.quantity) * toCents(item.unitPrice));
            return (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_84px_110px_auto] sm:items-start">
                <div>
                  <Input
                    value={item.description}
                    onChange={(event) => updateItem(index, { description: event.target.value })}
                    placeholder={`Descrição do item ${index + 1}`}
                    aria-label={`Descrição do item ${index + 1}`}
                    required
                  />
                </div>
                <Input
                  value={item.quantity}
                  onChange={(event) => updateItem(index, { quantity: event.target.value })}
                  placeholder="Qtd."
                  inputMode="decimal"
                  aria-label={`Quantidade do item ${index + 1}`}
                  required
                />
                <Input
                  value={item.unitPrice}
                  onChange={(event) => updateItem(index, { unitPrice: event.target.value })}
                  placeholder="Valor unit."
                  inputMode="decimal"
                  aria-label={`Valor unitário do item ${index + 1}`}
                  required
                />
                <div className="flex items-center justify-between gap-2 sm:justify-end">
                  <span className="whitespace-nowrap text-[11.5px] tabular-nums text-muted sm:hidden">
                    {brl.format(lineTotal / 100)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setItems((current) => (current.length > 1 ? current.filter((_, i) => i !== index) : current))}
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-line text-muted hover:bg-surface hover:text-danger disabled:opacity-40"
                    aria-label={`Remover item ${index + 1}`}
                    disabled={items.length === 1}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 border-t border-line bg-[#fbfcfe] px-3.5 py-3 sm:flex-row sm:items-end sm:justify-end">
          <div className="sm:w-40">
            <Field label="Desconto (R$)" htmlFor="discount" error={errors.discount}>
              <Input
                id="discount"
                name="discount"
                value={discount}
                onChange={(event) => setDiscount(event.target.value)}
                inputMode="decimal"
              />
            </Field>
          </div>
          <div className="space-y-0.5 text-right text-[12px] text-muted sm:min-w-44">
            <p>
              Subtotal: <span className="tabular-nums text-ink">{brl.format(totals.subtotal / 100)}</span>
            </p>
            <p>
              Desconto: <span className="tabular-nums text-ink">-{brl.format(totals.discount / 100)}</span>
            </p>
            <p className="text-[13px] font-semibold text-ink">
              Total: <span className="tabular-nums">{brl.format(totals.total / 100)}</span>
            </p>
          </div>
        </div>
      </section>

      <Field label="Observações" htmlFor="notes" error={errors.notes} hint="Condições de pagamento, prazo de entrega e o que mais precisar.">
        <Textarea id="notes" name="notes" defaultValue={defaults?.notes ?? ""} />
      </Field>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={pending || customers.length === 0}>
          {pending ? "Salvando..." : submitLabel}
        </Button>
        <Link href={cancelHref} className="rounded-lg px-3 py-2 text-[13px] font-medium text-muted hover:text-ink">
          Cancelar
        </Link>
        <span className="text-[11px] text-muted">Os totais são recalculados no servidor ao salvar.</span>
      </div>
    </form>
  );
}
