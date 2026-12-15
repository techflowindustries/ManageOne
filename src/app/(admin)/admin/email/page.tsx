import type { Metadata } from "next";
import Link from "next/link";
import { Mail, ShieldCheck, RefreshCw, Inbox } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { getPlatformGmailInbox } from "@/lib/services/gmail-inbox";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { GmailInboxList } from "@/components/admin/gmail-inbox-list";
import { disconnectGmailAction } from "./actions";

export const metadata: Metadata = { title: "E-mail da plataforma" };
export const dynamic = "force-dynamic";

function formatDate(date: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return "Data indisponível";
  return date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

const gmailNotices: Record<string, { tone: "success" | "error"; text: string }> = {
  connected: { tone: "success", text: "Caixa Gmail conectada à plataforma." },
  disconnected: {
    tone: "success",
    text: "Caixa Gmail desconectada. O token salvo foi removido e a revogação no Google foi solicitada; a recuperação de senha volta a depender do SMTP.",
  },
  oauth_cancelled: { tone: "error", text: "A autorização no Google foi cancelada." },
  oauth_invalid_state: { tone: "error", text: "A sessão de autorização expirou ou é inválida. Tente conectar novamente." },
  oauth_not_configured: { tone: "error", text: "O OAuth do Gmail não está configurado neste ambiente." },
  oauth_exchange_failed: { tone: "error", text: "O Google recusou a troca do código de autorização. Tente novamente." },
  profile_failed: { tone: "error", text: "Não foi possível validar o perfil da conta Google." },
  profile_invalid: { tone: "error", text: "A conta Google não retornou um e-mail válido." },
  scope_missing: { tone: "error", text: "As permissões de leitura e envio do Gmail não foram concedidas. Reconecte e aceite todos os escopos." },
  oauth_failed: { tone: "error", text: "Não foi possível concluir a conexão com o Gmail. Tente novamente." },
};

type SearchParams = Promise<{ gmail?: string }>;

export default async function AdminEmailPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const notice = params.gmail ? gmailNotices[params.gmail] : undefined;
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

      {notice ? (
        <p className={notice.tone === "success" ? "rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" : "rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"}>
          {notice.text}
        </p>
      ) : null}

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
              <p className="text-xs text-muted">
                Permissões: leitura de mensagens da Caixa de entrada (gmail.readonly) e envio de e-mails transacionais de redefinição de senha (gmail.send). Conectada em: {formatDate(inbox.connectedAt)}.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">Conta vinculada</span>
                <Link href="/api/admin/gmail/connect" className="text-sm font-medium text-brand underline underline-offset-2">Reconectar Gmail</Link>
                <form action={disconnectGmailAction}>
                  <button
                    type="submit"
                    className="rounded-md border border-line bg-white px-2.5 py-1 text-sm font-medium text-ink hover:bg-slate-50"
                  >
                    Desconectar Gmail
                  </button>
                </form>
              </div>
              <p className="text-xs text-muted">
                Desconectar revoga o acesso no Google (quando possível) e apaga o token cifrado deste ambiente. Enquanto não houver nova conexão, os links de redefinição de senha dependem do SMTP.
              </p>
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
          <CardBody>
            {inbox.messages.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">Nenhuma mensagem encontrada na Caixa de entrada nos últimos 30 dias.</p>
            ) : (
              <GmailInboxList messages={inbox.messages.map((message) => ({
                ...message,
                receivedAt: message.receivedAt?.toISOString() ?? null,
              }))} />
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
