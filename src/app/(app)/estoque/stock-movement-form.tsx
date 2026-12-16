"use client";

import { useActionState, useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";

export function StockMovementForm({
  action,
  productId,
  currentQuantity,
  minStock,
  allowNegativeStock,
  manager,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  productId: string;
  currentQuantity: number;
  minStock: number;
  allowNegativeStock: boolean;
  manager: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const errors = state.fieldErrors ?? {};
  const [type, setType] = useState<"ENTRADA" | "SAIDA" | "AJUSTE">("ENTRADA");
  const [quantity, setQuantity] = useState("1");

  const parsedQuantity = Number(quantity.replace(",", "."));
  const preview = Number.isFinite(parsedQuantity)
    ? type === "ENTRADA"
      ? currentQuantity + parsedQuantity
      : type === "SAIDA"
        ? currentQuantity - parsedQuantity
        : parsedQuantity
    : currentQuantity;

  const invalidNegative = preview < 0 && !allowNegativeStock;

  return (
    <form action={formAction} className="space-y-3.5">
      <input type="hidden" name="productId" value={productId} />

      {state.error ? (
        <div className="flex gap-2 rounded-lg border border-[#f8d5d1] bg-danger-soft px-3 py-2 text-[12px] text-[#8d231b]" role="alert">
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.error}
        </div>
      ) : null}
      {state.success ? (
        <div className="flex gap-2 rounded-lg border border-[#c9ecdd] bg-success-soft px-3 py-2 text-[12px] text-[#0a5c40]" role="status">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden />
          {state.success}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tipo" htmlFor="type" error={errors.type}>
          <Select
            id="type"
            name="type"
            value={type}
            onChange={(event) => setType(event.target.value as typeof type)}
          >
            <option value="ENTRADA">Entrada (compra/recebimento)</option>
            <option value="SAIDA">Saída (venda/uso)</option>
            {manager ? <option value="AJUSTE">Ajuste (definir saldo)</option> : null}
          </Select>
        </Field>
        <Field
          label={type === "AJUSTE" ? "Novo saldo" : "Quantidade"}
          htmlFor="quantity"
          error={errors.quantity}
          hint={type === "AJUSTE" ? "O saldo será exatamente este número." : undefined}
        >
          <Input
            id="quantity"
            name="quantity"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            inputMode="numeric"
            required
          />
        </Field>
      </div>

      <Field label="Motivo" htmlFor="reason" error={errors.reason} hint="Ex.: compra do fornecedor, venda balcão, perda, inventário.">
        <Textarea id="reason" name="reason" className="min-h-16" required />
      </Field>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2.5">
        <div className="text-[12px] text-muted">
          Saldo atual: <span className="font-semibold tabular-nums text-ink">{currentQuantity}</span> · mínimo:{" "}
          <span className="font-semibold tabular-nums text-ink">{minStock}</span>
        </div>
        <div className={`text-[12px] font-semibold tabular-nums ${invalidNegative ? "text-danger" : "text-ink"}`}>
          Novo saldo: {Number.isFinite(preview) ? preview : "—"}
        </div>
      </div>

      {invalidNegative ? (
        <p className="text-[11.5px] text-danger">
          Saldo negativo está desativado nas configurações. Ative em Configurações se realmente precisar.
        </p>
      ) : null}

      <Button type="submit" size="sm" disabled={pending || invalidNegative}>
        {pending ? "Registrando..." : "Registrar movimentação"}
      </Button>
    </form>
  );
}
