"use client";

import { useRef } from "react";
import { cn } from "@/lib/cn";

/**
 * Formulário GET que envia automaticamente ao alterar filtros.
 * Mantém botão "Aplicar" visível para quem usa teclado/leitores de tela.
 */
export function FilterForm({
  children,
  className,
  action,
  method = "get",
}: {
  children: React.ReactNode;
  className?: string;
  action?: string;
  method?: "get" | "post";
}) {
  const ref = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={ref}
      action={action}
      method={method}
      className={cn("flex flex-wrap items-end gap-2", className)}
      onChange={(event) => {
        const target = event.target as HTMLElement;
        if (target instanceof HTMLSelectElement && target.dataset.autosubmit !== "false") {
          ref.current?.requestSubmit();
        }
      }}
    >
      {children}
    </form>
  );
}
