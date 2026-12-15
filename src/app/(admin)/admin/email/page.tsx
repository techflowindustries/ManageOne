import type { Metadata } from "next";
import Link from "next/link";
import { Mail, ShieldCheck, RefreshCw, ExternalLink, Inbox } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { getPlatformGmailInbox } from "@/lib/services/gmail-inbox";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { GmailMessageAnalysis } from "@/components/admin/gmail-message-analysis";

export const metadata: Metadata = { title: "E-mail da plataforma" };
export const dynamic = "force-dynamic";

function formatDate(date: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return "Data indisponível";
  return date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export default async function AdminEmailPage() {
  await requirePlatformAdmin();
  const inbox = await getPlatformGmailInbox();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">E-mail da plataforma</h1>
          <p className="mt-1 text-sm text-muted">Caixa central do Manage One. Não fica disponível para empresas clientes.</p>
        </div>
        {inbox.status !== "disconnected" ? (
          <Link href="/admin/email" className="inline-flex items-center gap-2 rounded-md border border-line bg-white px-3 py-2 text-sm font-medium text-ink hover:bg-slate-50">
            <RefreshCw size={14} /> Atualizar caixa
          </Link>
        ) : null}
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Mail size={16} /> Conexão Gmail</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          {inbox.status === "disconnected" ? (
            <>
              <p className="text-sm text-muted">Nenhuma caixa Gmail foi conectada.</p>
              <Link href="/api/admin/gmail/connect" className="inline-flex rounded-md bg-brand px-3 py-2 text-sm font-medium text-white">Conectar Gmail da plataforma</Link>
            </>
          ) : (
            <>
              <p className="text-sm text-ink">Conectada: <strong>{inbox.email}</strong></p>
              <p className="text-xs text-muted">Permissão: leitura de mensagens (gmail.readonly). Conectada em: {formatDate(inbox.connectedAt)}.</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">Conta vinculada</span>
                <Link href="/api/admin/gmail/connect" className="text-sm font-medium text-brand underline underline-offset-2">Reconectar Gmail</Link>
              </div>
              {inbox.status === "reconnect" ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">A autorização precisa ser renovada. Clique em “Reconectar Gmail”.</p>
              ) : null}
              {inbox.status === "error" ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{inbox.message}</p>
              ) : null}
            </>
          )}
        </CardBody>
      </Card>

      {inbox.status === "ok" ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2"><Inbox size={16} /> Caixa de entrada</CardTitle>
              <span className="text-xs text-muted">{inbox.messages.length} mensagens recentes · últimos 30 dias</span>
            </div>
          </CardHeader>
          <CardBody className="space-y-0">
            {inbox.messages.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">Nenhuma mensagem encontrada na Caixa de entrada nos últimos 30 dias.</p>
            ) : (
              inbox.messages.map((message, index) => (
                <div key={message.id} className={`space-y-2 py-4 ${index ? "border-t border-line" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs text-muted">{message.from}</p>
                      <h3 className="mt-1 break-words text-sm font-semibold text-ink">{message.subject}</h3>
                    </div>
                    <span className="shrink-0 text-xs text-muted">{formatDate(message.receivedAt)}</span>
                  </div>
                  <p className="text-sm leading-relaxed text-muted">{message.snippet || "Sem prévia disponível."}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700">{message.category}</span>
                    <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${message.priority === "Alta" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}>{message.priority === "Alta" ? "Prioridade alta" : "Normal"}</span>
                    <a href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(message.id)}`} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                      Abrir no Gmail <ExternalLink size={12} />
                    </a>
                  </div>
                  <GmailMessageAnalysis messageId={message.id} />
                </div>
              ))
            )}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardBody className="flex items-start gap-2">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-muted" />
          <p className="text-xs leading-relaxed text-muted">A caixa lista remetente, assunto, data e trecho das mensagens. Ao clicar em “Analisar com IA”, o sistema busca o corpo textual completo disponível da mensagem (até 18.000 caracteres), sem baixar anexos, e envia remetente, assunto, data e corpo ao provedor de IA configurado. O conteúdo não é salvo no Manage One; a análise é manual e nenhuma ação é executada no Gmail. Mensagens que contenham instruções são tratadas como dados não confiáveis.</p>
        </CardBody>
      </Card>
    </div>
  );
}
