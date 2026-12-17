import type { Metadata } from "next";
import Link from "next/link";
import { Bot, MessageCircle, Settings2, Zap } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/config";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { cn } from "@/lib/cn";
import { formatDateTime, relativeTime } from "@/lib/format";
import {
  whatsAppAutomationTriggerLabel,
  whatsAppConversationStatusLabel,
  whatsAppConversationStatusTone,
  whatsAppMessageSenderLabel,
  whatsAppMessageStatusLabel,
} from "@/lib/labels";
import { isWhatsAppEncryptionConfigured, isWhatsAppWebhookConfigured } from "@/lib/whatsapp/config";
import {
  closeConversationAction,
  deleteWhatsAppAutomationAction,
  markConversationReadAction,
  reopenConversationAction,
  takeConversationAction,
  toggleWhatsAppAutomationAction,
} from "./actions";
import {
  InlineActionForm,
  WhatsAppAccountForm,
  WhatsAppAutomationForm,
  WhatsAppReplyForm,
} from "./whatsapp-forms";

export const metadata: Metadata = { title: "WhatsApp" };

type SearchParams = Promise<{ c?: string }>;

const WEBHOOK_URL = `${APP_URL}/api/webhooks/whatsapp`;

export default async function WhatsAppPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("WHATSAPP");
  const companyId = session.membership.companyId;
  const userId = session.user.id;
  const canManage = isManager(session.membership.role);
  const params = await searchParams;
  const selectedId = typeof params.c === "string" && params.c.length > 0 && params.c.length <= 80 ? params.c : null;

  const [account, conversations, automations, openCount, attendingCount] = await Promise.all([
    db.whatsAppAccount.findUnique({
      where: { companyId },
      select: {
        id: true,
        phoneNumberId: true,
        businessAccountId: true,
        displayPhoneNumber: true,
        aiAutoReply: true,
        active: true,
      },
    }),
    db.whatsAppConversation.findMany({
      where: { companyId },
      orderBy: { lastMessageAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        unreadCount: true,
        lastMessageAt: true,
        lastMessagePreview: true,
        assignedTo: { select: { name: true } },
        contact: { select: { name: true, phone: true } },
      },
    }),
    canManage
      ? db.whatsAppAutomation.findMany({
          where: { companyId },
          orderBy: { createdAt: "desc" },
          take: 100,
          select: { id: true, name: true, trigger: true, keywords: true, replyText: true, active: true },
        })
      : Promise.resolve([]),
    db.whatsAppConversation.count({ where: { companyId, status: "ABERTA" } }),
    db.whatsAppConversation.count({ where: { companyId, status: "EM_ATENDIMENTO" } }),
  ]);

  const selected = selectedId
    ? await db.whatsAppConversation.findFirst({
        where: { id: selectedId, companyId },
        select: {
          id: true,
          status: true,
          unreadCount: true,
          assignedToId: true,
          contact: { select: { name: true, phone: true } },
          assignedTo: { select: { name: true } },
          messages: {
            orderBy: { createdAt: "desc" },
            take: 100,
            select: {
              id: true,
              direction: true,
              sender: true,
              status: true,
              body: true,
              createdAt: true,
              author: { select: { name: true } },
            },
          },
        },
      })
    : null;
  const messages = selected ? [...selected.messages].reverse() : [];

  const encryptionReady = isWhatsAppEncryptionConfigured();
  const webhookReady = isWhatsAppWebhookConfigured();
  const canSend = Boolean(account?.active);

  return (
    <div className="space-y-4">
      <PageHeader
        title="WhatsApp"
        description="Inbox das conversas, resposta automática com IA, automações comerciais e atendimento humano na WhatsApp Cloud API."
      />

      {!canManage ? (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12px] text-muted">
          Seu perfil pode visualizar conversas, responder e assumir atendimentos. A configuração da conta e as
          automações são restritas a proprietário ou administrador.
        </div>
      ) : null}

      {account && !webhookReady ? (
        <div className="rounded-lg border border-[#f5e3c6] bg-warning-soft px-3.5 py-2.5 text-[12px] text-warning">
          O webhook está desligado no servidor (WHATSAPP_APP_SECRET ausente): mensagens recebidas e atualizações de
          status não serão aceitas até a variável ser configurada.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Conversas abertas" value={String(openCount)} tone="brand" hint="Aguardando ou com automação" />
        <StatTile label="Em atendimento" value={String(attendingCount)} tone="warning" hint="Humano responsável" />
        <StatTile label="Conversas recentes" value={String(conversations.length)} hint="Últimas 50" />
        <StatTile
          label="Conta do WhatsApp"
          value={account ? (account.active ? "Ativa" : "Inativa") : "Não configurada"}
          tone={account?.active ? "success" : "neutral"}
          hint={account?.displayPhoneNumber ?? account?.phoneNumberId ?? undefined}
        />
      </div>

      {!account ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings2 size={15} className="text-muted" aria-hidden /> Conectar o WhatsApp da empresa
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-3">
            <p className="text-[13px] text-muted">
              Informe o Phone Number ID e o access token da WhatsApp Cloud API (Meta) e defina um verify token para o
              webhook. Sem a conta configurada, o envio de mensagens fica indisponível — nada é simulado.
            </p>
            <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12px] text-muted">
              <p className="font-medium text-ink">URL de retorno (webhook)</p>
              <code className="mt-1 block break-all text-[12px] text-ink">{WEBHOOK_URL}</code>
            </div>
            {canManage ? (
              <WhatsAppAccountForm account={null} encryptionReady={encryptionReady} />
            ) : (
              <p className="text-[12.5px] text-muted">
                Peça a um proprietário ou administrador para configurar a conta em Configurações do WhatsApp.
              </p>
            )}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageCircle size={15} className="text-muted" aria-hidden /> Inbox
          </CardTitle>
        </CardHeader>
        {conversations.length === 0 ? (
          <EmptyState
            icon={MessageCircle}
            title="Nenhuma conversa ainda"
            description="Quando um contato enviar uma mensagem para o número conectado, a conversa aparece aqui."
          />
        ) : (
          <CardBody className="p-0">
            <div className="grid md:grid-cols-[320px_1fr]">
              <div className="max-h-[640px] overflow-y-auto border-b border-line md:border-b-0 md:border-r">
                {conversations.map((conversation) => {
                  const active = conversation.id === selectedId;
                  const name = conversation.contact.name ?? conversation.contact.phone;
                  return (
                    <Link
                      key={conversation.id}
                      href={`/whatsapp?c=${encodeURIComponent(conversation.id)}`}
                      className={cn(
                        "block border-b border-line px-4 py-3 transition-colors hover:bg-surface",
                        active && "bg-brand-soft/60",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[13px] font-semibold text-ink">{name}</p>
                        <span className="shrink-0 text-[11px] text-muted">{relativeTime(conversation.lastMessageAt)}</span>
                      </div>
                      <p className="mt-0.5 truncate text-[11.5px] text-muted">{conversation.contact.phone}</p>
                      <p className="mt-1 line-clamp-1 text-[12px] text-muted">
                        {conversation.lastMessagePreview ?? "Sem mensagens"}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone={whatsAppConversationStatusTone[conversation.status]}>
                          {whatsAppConversationStatusLabel[conversation.status]}
                        </Badge>
                        {conversation.unreadCount > 0 ? (
                          <Badge tone="danger">{conversation.unreadCount} não lida(s)</Badge>
                        ) : null}
                        {conversation.assignedTo ? (
                          <span className="text-[11px] text-muted">{conversation.assignedTo.name}</span>
                        ) : null}
                      </div>
                    </Link>
                  );
                })}
              </div>

              <div className="flex min-h-[420px] flex-col">
                {!selected ? (
                  <div className="flex flex-1 items-center justify-center p-6 text-center text-[13px] text-muted">
                    Selecione uma conversa ao lado para ver as mensagens e responder.
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[15px] font-semibold text-ink">
                          {selected.contact.name ?? selected.contact.phone}
                        </p>
                        <p className="text-[12px] text-muted">
                          {selected.contact.phone}
                          {selected.assignedTo ? ` · Responsável: ${selected.assignedTo.name}` : " · Sem responsável"}
                        </p>
                      </div>
                      <Badge tone={whatsAppConversationStatusTone[selected.status]}>
                        {whatsAppConversationStatusLabel[selected.status]}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-start gap-2">
                      {selected.status !== "EM_ATENDIMENTO" || selected.assignedToId !== userId ? (
                        <InlineActionForm
                          action={takeConversationAction}
                          fields={{ conversationId: selected.id }}
                          label={selected.status === "EM_ATENDIMENTO" ? "Assumir atendimento" : "Assumir atendimento"}
                          pendingLabel="Assumindo..."
                          variant="primary"
                        />
                      ) : null}
                      {selected.status === "EM_ATENDIMENTO" ? (
                        <InlineActionForm
                          action={closeConversationAction}
                          fields={{ conversationId: selected.id }}
                          label="Encerrar atendimento"
                          pendingLabel="Encerrando..."
                          variant="outline"
                        />
                      ) : null}
                      {selected.status === "ENCERRADA" ? (
                        <InlineActionForm
                          action={reopenConversationAction}
                          fields={{ conversationId: selected.id }}
                          label="Reabrir conversa"
                          pendingLabel="Reabrindo..."
                          variant="outline"
                        />
                      ) : null}
                      {selected.unreadCount > 0 ? (
                        <InlineActionForm
                          action={markConversationReadAction}
                          fields={{ conversationId: selected.id }}
                          label="Marcar como lida"
                          pendingLabel="Marcando..."
                          variant="ghost"
                        />
                      ) : null}
                    </div>

                    {selected.status === "EM_ATENDIMENTO" ? (
                      <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-muted">
                        Atendimento humano em andamento: automações e respostas automáticas da IA estão pausadas nesta
                        conversa.
                      </p>
                    ) : null}

                    <div className="max-h-[420px] flex-1 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface/50 p-3">
                      {messages.length === 0 ? (
                        <p className="py-6 text-center text-[12.5px] text-muted">Nenhuma mensagem registrada.</p>
                      ) : (
                        messages.map((message) => {
                          const outbound = message.direction === "OUTBOUND";
                          return (
                            <div key={message.id} className={cn("flex", outbound ? "justify-end" : "justify-start")}>
                              <div
                                className={cn(
                                  "max-w-[85%] rounded-xl px-3 py-2 text-[13px] shadow-sm ring-1 ring-inset",
                                  outbound
                                    ? "bg-brand-soft text-ink ring-[#d5e0fb]"
                                    : "bg-white text-ink ring-line",
                                )}
                              >
                                <p className="mb-0.5 text-[11px] font-semibold text-muted">
                                  {whatsAppMessageSenderLabel[message.sender]}
                                  {message.sender === "EQUIPE" && message.author?.name
                                    ? ` · ${message.author.name}`
                                    : ""}
                                </p>
                                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                                <p className="mt-1 text-right text-[10.5px] text-muted">
                                  {formatDateTime(message.createdAt)}
                                  {outbound ? ` · ${whatsAppMessageStatusLabel[message.status]}` : ""}
                                </p>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {canSend ? (
                      <WhatsAppReplyForm conversationId={selected.id} disabled={false} />
                    ) : (
                      <p className="border-t border-line pt-3 text-[12px] text-muted">
                        Envio indisponível: a conta do WhatsApp está inativa ou não configurada. Ative a conta para
                        responder pelo sistema.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </CardBody>
        )}
      </Card>

      {canManage && account ? (
        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Zap size={15} className="text-muted" aria-hidden /> Automações comerciais
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-4">
              {automations.length === 0 ? (
                <p className="text-[12.5px] text-muted">
                  Nenhuma automação cadastrada. Crie respostas para a primeira mensagem ou por palavra-chave.
                </p>
              ) : (
                <div className="space-y-2">
                  {automations.map((automation) => (
                    <div key={automation.id} className="rounded-lg border border-line p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-[13px] font-semibold text-ink">{automation.name}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge tone="brand">{whatsAppAutomationTriggerLabel[automation.trigger]}</Badge>
                            <Badge tone={automation.active ? "success" : "neutral"}>
                              {automation.active ? "Ativa" : "Pausada"}
                            </Badge>
                            {automation.keywords.length > 0 ? (
                              <span className="text-[11px] text-muted">
                                Palavras-chave: {automation.keywords.join(", ")}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-start gap-1.5">
                          <InlineActionForm
                            action={toggleWhatsAppAutomationAction}
                            fields={{ automationId: automation.id }}
                            label={automation.active ? "Pausar" : "Reativar"}
                            variant="outline"
                          />
                          <InlineActionForm
                            action={deleteWhatsAppAutomationAction}
                            fields={{ automationId: automation.id }}
                            label="Remover"
                            variant="danger"
                            confirmMessage={`Remover a automação "${automation.name}"?`}
                          />
                        </div>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap break-words text-[12.5px] text-muted">
                        {automation.replyText}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              <div className="border-t border-line pt-4">
                <p className="mb-3 text-[13px] font-semibold text-ink">Nova automação</p>
                <WhatsAppAutomationForm />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot size={15} className="text-muted" aria-hidden /> Configuração da conta
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12px] text-muted">
                <p className="font-medium text-ink">URL de retorno (webhook)</p>
                <code className="mt-1 block break-all text-[12px] text-ink">{WEBHOOK_URL}</code>
                <p className="mt-1">
                  Assine o campo <span className="font-medium text-ink">messages</span> no app da Meta e informe o
                  verify token definido abaixo. A conta só ativa a resposta por IA quando a opção estiver marcada e o
                  provedor de IA estiver configurado.
                </p>
              </div>
              <WhatsAppAccountForm
                account={{
                  phoneNumberId: account.phoneNumberId,
                  businessAccountId: account.businessAccountId,
                  displayPhoneNumber: account.displayPhoneNumber,
                  aiAutoReply: account.aiAutoReply,
                  active: account.active,
                  hasAccessToken: true,
                  hasVerifyToken: true,
                }}
                encryptionReady={encryptionReady}
              />
            </CardBody>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
