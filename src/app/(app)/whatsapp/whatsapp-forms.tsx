"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/card";
import { ActionFeedback } from "@/components/ui/action-feedback";
import type { ActionState } from "@/lib/action-state";
import {
  createWhatsAppAutomationAction,
  saveWhatsAppAccountAction,
  sendWhatsAppMessageAction,
} from "./actions";

type FormAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

export type AccountFormValues = {
  phoneNumberId: string;
  businessAccountId: string | null;
  displayPhoneNumber: string | null;
  aiAutoReply: boolean;
  active: boolean;
  hasAccessToken: boolean;
  hasVerifyToken: boolean;
} | null;

export function WhatsAppAccountForm({ account, encryptionReady }: { account: AccountFormValues; encryptionReady: boolean }) {
  const [state, formAction, pending] = useActionState(saveWhatsAppAccountAction, {} as ActionState);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      {!encryptionReady ? (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-muted">
          O servidor ainda não tem a chave de criptografia configurada (WHATSAPP_TOKEN_ENCRYPTION_KEY). O token não
          será salvo até que a chave esteja disponível.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Phone Number ID" htmlFor="wa-phone-id" error={errors.phoneNumberId}>
          <Input
            id="wa-phone-id"
            name="phoneNumberId"
            maxLength={80}
            defaultValue={account?.phoneNumberId ?? ""}
            required
          />
        </Field>
        <Field label="Business Account ID (opcional)" htmlFor="wa-business-id" error={errors.businessAccountId}>
          <Input id="wa-business-id" name="businessAccountId" maxLength={80} defaultValue={account?.businessAccountId ?? ""} />
        </Field>
      </div>
      <Field label="Número exibido (opcional)" htmlFor="wa-display-phone" error={errors.displayPhoneNumber}>
        <Input
          id="wa-display-phone"
          name="displayPhoneNumber"
          maxLength={30}
          placeholder="+55 11 99999-0000"
          defaultValue={account?.displayPhoneNumber ?? ""}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Access token da Meta"
          htmlFor="wa-access-token"
          error={errors.accessToken}
        >
          <Input
            id="wa-access-token"
            name="accessToken"
            type="password"
            autoComplete="off"
            maxLength={4096}
            placeholder={account?.hasAccessToken ? "Configurado — deixe em branco para manter" : "Cole o access token"}
            required={!account}
          />
        </Field>
        <Field label="Verify token do webhook" htmlFor="wa-verify-token" error={errors.verifyToken}>
          <Input
            id="wa-verify-token"
            name="verifyToken"
            type="password"
            autoComplete="off"
            maxLength={200}
            placeholder={account?.hasVerifyToken ? "Configurado — deixe em branco para manter" : "Crie um valor secreto"}
            required={!account}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" name="aiAutoReply" defaultChecked={account?.aiAutoReply ?? false} />
          Responder automaticamente com IA quando nenhuma automação casar
        </label>
        <label className="flex items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" name="active" defaultChecked={account?.active ?? true} />
          Conta ativa
        </label>
      </div>
      <p className="text-[11.5px] text-muted">
        O access token é gravado cifrado (AES-256-GCM) e o verify token apenas como hash SHA-256. Nenhum dos dois é
        exibido novamente depois de salvo.
      </p>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Salvar configuração"}
      </Button>
    </form>
  );
}

export function WhatsAppReplyForm({ conversationId, disabled }: { conversationId: string; disabled: boolean }) {
  const [state, formAction, pending] = useActionState(sendWhatsAppMessageAction, {} as ActionState);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state.success]);

  return (
    <form ref={formRef} action={formAction} className="space-y-2 border-t border-line pt-3">
      <input type="hidden" name="conversationId" value={conversationId} />
      <ActionFeedback state={state} />
      <Field label="Responder pelo WhatsApp" htmlFor={`wa-reply-${conversationId}`} error={state.fieldErrors?.text}>
        <Textarea
          id={`wa-reply-${conversationId}`}
          name="text"
          className="min-h-20"
          maxLength={4096}
          placeholder={disabled ? "Envio indisponível: conta do WhatsApp inativa ou não configurada." : "Digite sua resposta..."}
          required
          disabled={disabled || pending}
        />
      </Field>
      <Button type="submit" size="sm" disabled={disabled || pending}>
        {pending ? "Enviando..." : "Enviar mensagem"}
      </Button>
    </form>
  );
}

export function WhatsAppAutomationForm() {
  const [state, formAction, pending] = useActionState(createWhatsAppAutomationAction, {} as ActionState);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state.success]);

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <ActionFeedback state={state} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome da automação" htmlFor="wa-auto-name" error={errors.name}>
          <Input id="wa-auto-name" name="name" maxLength={120} required />
        </Field>
        <Field label="Gatilho" htmlFor="wa-auto-trigger" error={errors.trigger}>
          <Select id="wa-auto-trigger" name="trigger" defaultValue="PALAVRA_CHAVE">
            <option value="PRIMEIRA_MENSAGEM">Primeira mensagem do contato</option>
            <option value="PALAVRA_CHAVE">Palavra-chave na mensagem</option>
          </Select>
        </Field>
      </div>
      <Field
        label="Palavras-chave (obrigatório para palavra-chave)"
        htmlFor="wa-auto-keywords"
        error={errors.keywords}
      >
        <Input
          id="wa-auto-keywords"
          name="keywords"
          maxLength={600}
          placeholder="preco, orcamento, horario"
        />
      </Field>
      <p className="text-[11.5px] text-muted">
        Separe por vírgula ou quebra de linha. A comparação ignora acentos e maiúsculas.
      </p>
      <Field label="Resposta automática" htmlFor="wa-auto-reply" error={errors.replyText}>
        <Textarea id="wa-auto-reply" name="replyText" className="min-h-20" maxLength={4096} required />
      </Field>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Salvando..." : "Criar automação"}
      </Button>
    </form>
  );
}

export function InlineActionForm({
  action,
  fields,
  label,
  pendingLabel,
  variant = "outline",
  confirmMessage,
}: {
  action: FormAction;
  fields: Record<string, string>;
  label: string;
  pendingLabel?: string;
  variant?: "outline" | "primary" | "ghost" | "danger" | "secondary";
  confirmMessage?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState);
  const feedback = state.error ?? state.success;

  return (
    <form
      action={formAction}
      className="inline-flex flex-col gap-1"
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? (pendingLabel ?? "Aguarde...") : label}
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
