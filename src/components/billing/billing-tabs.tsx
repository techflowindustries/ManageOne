"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Abas simples da tela de assinatura.
 *
 * Só o painel ativo é montado: o formulário de cartão inicializa iframes do
 * Mercado Pago e não deve ser carregado escondido.
 */
export function BillingTabs({
  items,
  defaultId,
}: {
  items: { id: string; label: string; hint?: string; content: ReactNode }[];
  defaultId: string;
}) {
  const [active, setActive] = useState(
    items.some((item) => item.id === defaultId) ? defaultId : items[0]?.id ?? "",
  );
  const current = items.find((item) => item.id === active) ?? items[0];

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Forma de pagamento" className="flex gap-1 rounded-lg border border-line bg-surface p-1">
        {items.map((item) => {
          const selected = item.id === current?.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActive(item.id)}
              className={cn(
                "flex-1 rounded-md px-3 py-2 text-[13px] font-medium transition-colors",
                selected ? "bg-white text-ink shadow-[0_1px_2px_rgba(11,27,51,0.10)]" : "text-muted hover:text-ink",
              )}
            >
              {item.label}
              {item.hint ? <span className="block text-[10.5px] font-normal text-muted">{item.hint}</span> : null}
            </button>
          );
        })}
      </div>

      <div role="tabpanel">{current?.content ?? null}</div>
    </div>
  );
}
