"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import { API_SCOPES } from "@/lib/validation/platform";
import { apiScopeLabel } from "@/lib/labels";
import { createApiKeyAction, revokeApiKeyAction } from "./actions";

export function CreateApiKeyForm() {
  const [state, formAction, pending] = useActionState(createApiKeyAction, {} as ActionState);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      setCopied(false);
      setCopyError(false);
    }
  }, [state.success, state.revealedSecret]);

  async function copySecret() {
    if (!state.revealedSecret) return;
    try {
      await navigator.clipboard.writeText(state.revealedSecret);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  }

  return (
    <div className="space-y-3">
      <form ref={formRef} action={formAction} className="space-y-3">
        <ActionFeedback state={state} />
        <Field label="Nome da chave" htmlFor="api-key-name" error={errors.name}>
          <Input id="api-key-name" name="name" maxLength={80} placeholder="Ex.: Integração ERP" required />
        </Field>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-[11.5px] font-medium text-muted">
            Escopos de leitura concedidos
          </legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {API_SCOPES.map((scope) => (
              <label key={scope} className="flex items-start gap-2 text-[12.5px] text-slate-700">
                <input
                  type="checkbox"
                  name="scopes"
                  value={scope}
                  className="mt-0.5 h-4 w-4 rounded border-line text-brand focus:ring-brand"
                />
                {apiScopeLabel[scope]}
              </label>
            ))}
          </div>
          {errors.scopes ? (
            <p className="text-[11.5px] text-danger" role="alert">
              {errors.scopes}
            </p>
          ) : null}
        </fieldset>
        <p className="text-[11.5px] text-muted">
          A chave permite apenas leitura dos recursos liberados. O token completo aparece uma única vez após a
          criação; depois só o prefixo fica visível.
        </p>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Gerando..." : "Gerar chave de API"}
        </Button>
      </form>

      {state.revealedSecret ? (
        <div className="space-y-2 rounded-lg border border-[#f2d7a8] bg-warning-soft px-3 py-2.5">
          <p className="text-[12px] font-semibold text-[#7a4a08]">
            Copie agora: por segurança, este token não será exibido novamente.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="api-key-secret">
              Token da chave de API
            </label>
            <Input
              id="api-key-secret"
              readOnly
              value={state.revealedSecret}
              className="min-w-0 flex-1 font-mono text-[11.5px]"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button type="button" size="sm" variant="outline" onClick={copySecret}>
              {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              {copied ? "Copiado" : "Copiar"}
            </Button>
          </div>
          {copyError ? (
            <p className="text-[11.5px] text-danger" role="alert">
              Não foi possível copiar automaticamente. Selecione o texto acima e copie manualmente.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RevokeApiKeyForm({ keyId, keyName }: { keyId: string; keyName: string }) {
  const [state, formAction, pending] = useActionState(revokeApiKeyAction, {} as ActionState);
  const feedback = state.error ?? state.success;

  return (
    <form
      action={formAction}
      className="inline-flex flex-col gap-1"
      onSubmit={(event) => {
        if (!window.confirm(`Revogar a chave "${keyName}"? Integrações que a usam deixarão de funcionar.`)) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="keyId" value={keyId} />
      <Button type="submit" size="sm" variant="danger" disabled={pending}>
        {pending ? "Revogando..." : "Revogar"}
      </Button>
      {feedback ? (
        <span
          className={state.error ? "text-[11px] text-danger" : "text-[11px] text-success"}
          role={state.error ? "alert" : "status"}
        >
          {feedback}
        </span>
      ) : null}
    </form>
  );
}
