import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Bot, Lightbulb, RotateCcw, ShieldCheck, Sparkles, UserRound, Users, Wrench } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { formatCurrency } from "@/lib/format";
import { aiConfigured, aiContextFromSession, buildSnapshot, getAiUsage, getConversation } from "@/lib/services/ai";
import { analyzeCompany } from "@/lib/services/insights";
import {
  defaultSpecializedAgentRegistry,
  loadCompanyAgentOverrides,
} from "@/lib/ai/agents";
import { ChatForm } from "./chat-form";
import { resetConversationAction } from "./actions";

export const metadata: Metadata = { title: "ManageOne IA" };

type StoredMultiAgentMeta = {
  primaryAgentId?: string;
  primaryAgentName?: string;
  participatingAgents?: Array<{ id: string; name: string; specialty?: string }>;
  isMultiAgent?: boolean;
  toolsUsed?: string[];
};

function parseMessageMultiAgent(metadata: unknown): StoredMultiAgentMeta | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const raw = (metadata as Record<string, unknown>).multiAgent;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as StoredMultiAgentMeta;
}

export default async function AiPage() {
  const session = await requireModule("IA");
  const companyId = session.membership.companyId;
  const configured = aiConfigured();
  const ctx = aiContextFromSession(session);

  const [usage, conversation, snapshot, analysis, agentOverrides] = await Promise.all([
    getAiUsage(companyId),
    getConversation(companyId, session.user.id),
    buildSnapshot(ctx),
    analyzeCompany(companyId),
    loadCompanyAgentOverrides(companyId),
  ]);

  const specializedAgents = defaultSpecializedAgentRegistry.listForContext(ctx, agentOverrides);
  const availableAgentsCount = specializedAgents.filter((a) => a.available).length;

  const limitReached = usage.limit <= 0 || usage.used >= usage.limit;
  const disabled = !configured || limitReached;
  const usagePercent = usage.limit > 0 ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 100;

  return (
    <div className="space-y-4">
      <PageHeader
        title="ManageOne IA"
        description="Consultas e análises inteligentes sobre os dados reais da sua empresa. Para executar ações com aprovação e automações, acesse Operações Autônomas."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isManager(session.membership.role) ? (
              <Link
                href="/configuracoes/ia"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-medium text-slate-600 hover:bg-surface"
              >
                <ShieldCheck size={13} aria-hidden /> Governança de IA
              </Link>
            ) : null}
            <Link
              href="/operacoes-autonomas"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 text-[13px] font-medium text-brand-700 hover:bg-brand-100"
            >
              <Sparkles size={13} aria-hidden /> Operações Autônomas
            </Link>
            {conversation && configured ? (
              <form action={resetConversationAction}>
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-medium text-slate-600 hover:bg-surface"
                >
                  <RotateCcw size={13} aria-hidden /> Nova conversa
                </button>
              </form>
            ) : null}
          </div>
        }
      />

      {!configured ? (
        <Alert tone="warning" title="IA não ativada">
          O assistente de linguagem ainda não está configurado neste ambiente. Enquanto isso, a análise automática
          abaixo continua funcionando com dados reais e regras determinísticas. Para ativar, o responsável pelo servidor
          deve definir <code className="rounded bg-white/70 px-1">AI_BASE_URL</code>,{" "}
          <code className="rounded bg-white/70 px-1">AI_API_KEY</code> e <code className="rounded bg-white/70 px-1">AI_MODEL</code>.
          Nenhuma chave é exposta ao navegador.
        </Alert>
      ) : limitReached ? (
        <Alert tone="warning" title="Limite de uso atingido">
          {usage.limit <= 0
            ? "O uso da IA está desativado nas configurações da empresa."
            : `Você usou ${usage.used} de ${usage.limit} mensagens neste mês. O limite reinicia no próximo mês ou pode ser ajustado em Configurações.`}
        </Alert>
      ) : (
        <Alert tone="success" title="IA ativa">
          {usage.remaining} de {usage.limit} mensagens disponíveis neste mês. A IA recebe apenas um resumo operacional,
          sem senhas, tokens ou dados de pagamento.
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Agendamentos hoje" value={String(snapshot.indicadores.appointmentsToday)} hint={`${snapshot.indicadores.confirmedToday} confirmado(s)`} />
        <StatTile
          label="Orçamentos parados"
          value={String(snapshot.indicadores.staleQuotes)}
          hint={formatCurrency(snapshot.indicadores.staleQuoteValueCents)}
          tone={snapshot.indicadores.staleQuotes > 0 ? "warning" : "success"}
        />
        <StatTile
          label="Estoque baixo"
          value={String(snapshot.indicadores.lowStock)}
          hint="produtos no mínimo"
          tone={snapshot.indicadores.lowStock > 0 ? "warning" : "success"}
        />
        <StatTile
          label="Ordens atrasadas"
          value={String(snapshot.indicadores.overdueOrders)}
          hint={`${snapshot.indicadores.openOrders} em aberto`}
          tone={snapshot.indicadores.overdueOrders > 0 ? "danger" : "success"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot size={16} className="text-muted" aria-hidden /> Conversa
              </CardTitle>
              {configured ? (
                <Badge tone={limitReached ? "warning" : "success"}>
                  {usage.used}/{usage.limit} mensagens
                </Badge>
              ) : (
                <Badge tone="neutral">não ativada</Badge>
              )}
            </CardHeader>
            <CardBody className="space-y-3">
              {conversation && conversation.messages.length > 0 ? (
                <div className="max-h-[430px] space-y-3 overflow-y-auto pr-1">
                  {conversation.messages.map((message) =>
                    message.role === "USER" ? (
                      <div key={message.id} className="flex justify-end gap-2">
                        <div className="max-w-[85%] rounded-lg rounded-br-sm bg-brand px-3 py-2 text-[12.5px] leading-relaxed text-white">
                          {message.content}
                        </div>
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-muted">
                          <UserRound size={12} aria-hidden />
                        </span>
                      </div>
                    ) : (
                      (() => {
                        const agentMeta = parseMessageMultiAgent(message.metadata);
                        return (
                          <div key={message.id} className="flex gap-2">
                            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                              <Sparkles size={12} aria-hidden />
                            </span>
                            <div className="max-w-[85%] space-y-1.5 rounded-lg rounded-bl-sm border border-line bg-[#fbfcfe] px-3 py-2 text-[12.5px] leading-relaxed text-slate-700">
                              {agentMeta?.primaryAgentName ? (
                                <div className="flex flex-wrap items-center gap-1.5 border-b border-line/70 pb-1.5 text-[11px]">
                                  <Badge tone="brand">{agentMeta.primaryAgentName}</Badge>
                                  {agentMeta.isMultiAgent &&
                                  agentMeta.participatingAgents &&
                                  agentMeta.participatingAgents.length > 1 ? (
                                    <Badge tone="neutral">
                                      Colaboração ({agentMeta.participatingAgents.length} agentes)
                                    </Badge>
                                  ) : null}
                                </div>
                              ) : null}
                              <div className="whitespace-pre-line">{message.content}</div>
                              {agentMeta?.isMultiAgent &&
                              agentMeta.participatingAgents &&
                              agentMeta.participatingAgents.length > 1 ? (
                                <p className="flex flex-wrap items-center gap-1 pt-1 text-[10.5px] text-muted">
                                  <Users size={11} aria-hidden />
                                  <span>
                                    Participaram:{" "}
                                    {agentMeta.participatingAgents.map((a) => a.name).join(", ")}
                                  </span>
                                </p>
                              ) : null}
                              {agentMeta?.toolsUsed && agentMeta.toolsUsed.length > 0 ? (
                                <p className="flex flex-wrap items-center gap-1 text-[10.5px] text-muted">
                                  <Wrench size={11} aria-hidden />
                                  <span>Consultas reais: {agentMeta.toolsUsed.join(", ")}</span>
                                </p>
                              ) : null}
                            </div>
                          </div>
                        );
                      })()
                    ),
                  )}
                </div>
              ) : (
                <EmptyState
                  icon={Sparkles}
                  title={configured ? "Pergunte sobre a sua operação" : "Assistente ainda não ativado"}
                  description={
                    configured
                      ? "Ex.: “O que devo priorizar hoje?”, “Quais orçamentos estão parados?”, “Como está o estoque?”"
                      : "A análise automática ao lado já mostra os pontos de atenção reais da empresa."
                  }
                />
              )}

              <div className="border-t border-line pt-3">
                <ChatForm
                  disabled={disabled}
                  disabledReason={
                    !configured
                      ? "IA não ativada neste ambiente."
                      : "Limite mensal atingido. Ajuste em Configurações."
                  }
                  agents={specializedAgents.map((a) => ({
                    agentId: a.agentId,
                    shortName: a.shortName,
                    specialty: a.specialty,
                    available: a.available,
                  }))}
                />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lightbulb size={15} className="text-muted" aria-hidden /> Análise automática (dados reais)
              </CardTitle>
              <span className="text-[11.5px] text-muted">sem uso de IA externa</span>
            </CardHeader>
            <CardBody className="space-y-2">
              {analysis.insights.length === 0 ? (
                <p className="text-[12.5px] text-muted">
                  Nenhum ponto crítico identificado com os dados atuais. Continue registrando a operação para gerar análises.
                </p>
              ) : (
                analysis.insights.slice(0, 6).map((insight) => (
                  <div key={insight.id} className="flex flex-col gap-1 rounded-lg border border-line px-3 py-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={insight.severity === "critical" ? "danger" : insight.severity === "warning" ? "warning" : "brand"}>
                          {insight.count}
                        </Badge>
                        <p className="text-[12.5px] font-semibold text-ink">{insight.title}</p>
                      </div>
                      <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{insight.description}</p>
                    </div>
                    <Link href={insight.href} className="shrink-0 text-[11.5px] font-medium text-brand hover:text-brand-strong">
                      {insight.linkLabel}
                    </Link>
                  </div>
                ))
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-3">
          <Card>
            <CardHeader>
              <CardTitle>Uso mensal</CardTitle>
            </CardHeader>
            <CardBody className="space-y-2">
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                <div
                  className={usagePercent >= 90 ? "h-full rounded-full bg-danger" : usagePercent >= 70 ? "h-full rounded-full bg-warning" : "h-full rounded-full bg-brand"}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>
              <p className="text-[12px] text-muted">
                {usage.used} de {usage.limit} mensagens em {snapshot.usoIa.periodo}.
              </p>
              <p className="text-[11px] leading-relaxed text-muted">
                O limite é definido em Configurações → empresa. Cada pergunta respondida pelo provedor consome uma mensagem
                do limite mensal.
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users size={15} className="text-muted" aria-hidden /> Agentes Especializados
              </CardTitle>
              <Badge tone="brand">
                {availableAgentsCount}/{specializedAgents.length} ativos
              </Badge>
            </CardHeader>
            <CardBody className="space-y-2">
              <p className="text-[11px] leading-relaxed text-muted">
                O roteamento inteligente aciona automaticamente o especialista ideal (ou múltiplos agentes em
                colaboração) usando apenas consultas reais somente leitura.
              </p>
              <div className="max-h-[320px] space-y-1.5 overflow-y-auto pr-1">
                {specializedAgents.map((agent) => (
                  <div
                    key={agent.agentId}
                    className="rounded-lg border border-line px-2.5 py-2 text-[11.5px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">{agent.shortName}</span>
                      <Badge tone={agent.available ? "success" : "neutral"}>
                        {agent.available ? "Ativo" : "Restrito"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">{agent.specialty}</p>
                    {!agent.available && agent.unavailableReason ? (
                      <p className="mt-0.5 text-[10.5px] text-warning">{agent.unavailableReason}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Como a IA funciona</CardTitle>
            </CardHeader>
            <CardBody className="space-y-2 text-[11.5px] leading-relaxed text-muted">
              <p className="flex gap-2">
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-warning" aria-hidden />
                Recebe um resumo com contagens, valores e nomes de clientes/produtos em atenção.
              </p>
              <p>Não recebe senhas, tokens de sessão, chaves Pix ou dados de cartão.</p>
              <p>Não escreve no banco. Toda alteração continua sendo feita manualmente pelos módulos, com sua autorização.</p>
              <p>
                Precisa de mais mensagens?{" "}
                <Link href="/configuracoes" className="font-medium text-brand hover:text-brand-strong">
                  Ajuste o limite
                </Link>
                .
              </p>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
