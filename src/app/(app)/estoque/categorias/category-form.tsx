"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ActionState } from "@/lib/action-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/card";
import { createCategoryAction } from "../actions";

export function CategoryForm() {
  const [state, formAction, pending] = useActionState(createCategoryAction, {} as ActionState);
  const error = state.fieldErrors?.name ?? state.error;

  return (
    <form action={formAction} className="space-y-2">
      <div className="flex gap-2">
        <Input name="name" placeholder="Ex.: Higiene, Peças, Bebidas" aria-label="Nome da categoria" required maxLength={60} />
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Criando..." : "Criar"}
        </Button>
      </div>
      {error ? (
        <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
          <AlertCircle size={13} aria-hidden /> {error}
        </p>
      ) : null}
      {state.success ? (
        <p className="flex items-center gap-1.5 text-[12px] text-success" role="status">
          <CheckCircle2 size={13} aria-hidden /> {state.success}
        </p>
      ) : null}
    </form>
  );
}
