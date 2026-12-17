"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import { uploadDocumentAction } from "./actions";

export function UploadDocumentForm() {
  const [state, formAction, pending] = useActionState(uploadDocumentAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Título" htmlFor="doc-title" error={errors.title}>
          <Input id="doc-title" name="title" maxLength={160} placeholder="Ex.: Contrato de aluguel 2026" required />
        </Field>
        <Field label="Categoria" htmlFor="doc-category" error={errors.category}>
          <Select id="doc-category" name="category" defaultValue="OUTRO">
            <option value="CONTRATO">Contrato</option>
            <option value="FISCAL">Fiscal</option>
            <option value="RH">RH</option>
            <option value="CLIENTE">Cliente</option>
            <option value="OUTRO">Outro</option>
          </Select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Arquivo (até 10 MB)" htmlFor="doc-file" error={errors.file}>
          <Input
            id="doc-file"
            name="file"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx"
            required
            className="h-auto py-1.5"
          />
        </Field>
        <Field label="Validade (opcional)" htmlFor="doc-expiry" error={errors.expiryDate}>
          <Input id="doc-expiry" name="expiryDate" type="date" />
        </Field>
      </div>

      <Field label="Descrição" htmlFor="doc-description" error={errors.description}>
        <Textarea id="doc-description" name="description" className="min-h-14" maxLength={1000} />
      </Field>

      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Enviando..." : "Enviar documento"}
      </Button>
    </form>
  );
}
