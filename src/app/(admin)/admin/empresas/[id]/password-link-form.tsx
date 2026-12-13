"use client";

import { useActionState, useState } from "react";
import { AlertCircle, Check, Copy, ExternalLink, KeyRound } from "lucide-react";
import { generatePasswordResetLinkAction } from "../../actions";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/card";

type ResetLinkState = {
  error?: string;
  link?: string;
  userName?: string;
  expiresAt?: string;
};

type MemberOption = {
  id: string;
  name: string;
  email: string;
  role: string;
};

function formatExpiry(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function PasswordLinkForm({ companyId, members }: { companyId: string; members: MemberOption[] }) {
  const [state, formAction, pending] = useActionState(generatePasswordResetLinkAction, {} as ResetLinkState);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  async function copy() {
    if (!state.link) return;
    setCopyError(false);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(state.link);
      } else {
        const area = document.createElement("textarea");
        area.value = state.link;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(area);
        if (!ok) throw new Error("copy failed");
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 4000);
    } catch {
      setCopyError(true);
    }
  }

  if (members.length === 0) {
    return <p className="px-4 py-3 text-[12px] text-muted">Nenhum usuário ativo nesta empresa.</p>;
  }

  return (
    <div className="space-y-3">
      <form action={formAction} className="space-y-2.5">
        <input type="hidden" name="companyId" value={companyId} />

        {state.error ? (
          <p className="flex items-center gap-1.5 text-[12px] text-danger" role="alert">
            <AlertCircle size={13} aria-hidden /> {state.error}
          </p>
        ) : null}

        <Field label="Usuário" htmlFor="reset-user">
          <Select id="reset-user" name="userId" defaultValue={members[0]?.id} required>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name} · {member.email}
              </option>
            ))}
          </Select>
        </Field>

        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          <KeyRound size={14} aria-hidden /> {pending ? "Gerando..." : "Gerar link de redefinição"}
        </Button>
      </form>

      {state.link ? (
        <div className="rounded-lg border border-line bg-[#fbfcfe] p-3">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
            Link para {state.userName ?? "o usuário"}
          </p>
          <p className="mt-1.5 select-all break-all font-mono text-[10.5px] leading-relaxed text-slate-600">{state.link}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant={copied ? "outline" : "primary"} onClick={copy}>
              {copied ? (
                <>
                  <Check size={14} className="text-success" aria-hidden /> Copiado
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden /> Copiar link
                </>
              )}
            </Button>
            <a
              href={state.link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-brand hover:text-brand-strong"
            >
              <ExternalLink size={13} aria-hidden /> Abrir
            </a>
          </div>
          {copyError ? (
            <p className="mt-2 text-[11.5px] text-danger" role="alert">
              Não foi possível copiar automaticamente. Selecione o link acima e copie manualmente.
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="text-[11px] leading-relaxed text-muted">
        O link vale por 24 horas, funciona uma única vez e substitui qualquer pedido anterior. Quem abrir o link poderá
        definir uma nova senha — envie apenas para o titular, por um canal privado.
      </p>
    </div>
  );
}
