import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Bot, Gauge, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import { requireManager } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format";
import { moduleLabel, roleLabel } from "@/lib/labels";
import { aiContextFromSession } from "@/lib/services/ai";
import {
  defaultSpecializedAgentRegistry,
  getCompanyAgentMetrics,
  loadCompanyAgentOverrides,
} from "@/lib/ai/agents";
import { AI_PERMISSION_ROLES } from "@/lib/validation/ai-governance";
import { AgentConfigForm, AiAvailabilityForm, RolePermissionForm } from "./ai-governance-forms";

export const metadata: Metadata = { title: "Governança de IA" };

export default async function AiGovernancePage() {
  const session = await requireManager();
  const companyId = session.membership.companyId;
  const ctx = aiContextFromSession(session);

  const [aiSettings, permissionSettings, agentOverrides, metrics] = await Promise.all([
    db.aiSettings.findUnique({
      where: { companyId },
      select: { enabled: true, updatedAt: true },
    }),
    db.aiPermissionSetting.findMany({
      where: { companyId },
      select: { role: true, canUseAi: true },
    }),
    loadCompanyAgentOverrides(companyId),
    getCompanyAgentMetrics(companyId, 30),
  ]);

  const companyEnabled = aiSettings?.enabled ?? true;
  const permissionByRole = new Map(permissionSettings.map((row) => [row.role, row.canUseAi]));
  const overrideByAgent = new Map(agentOverrides.map((override) => [override.agentId, override]));
  const agents = defaultSpecializedAgentRegistry.listForContext(ctx, agentOverrides);
  const agentNames = new Map<string, string>(
    defaultSpecializedAgentRegistry.listAll().map((agent) => [agent.id, agent.shortName]),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Governança de IA"
        description="Controle o uso da IA na empresa, as permissões por perfil e os 12 agentes especializados, com métricas reais de execução."
        actions={
          <Link
            href="/configuracoes"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-strong hover:underline"
          >
            <ArrowLeft size={13} aria-hidden /> Configurações
          </Link>
        }
      />

      {!companyEnabled ? (
        <Alert tone="warning" title="Uso da IA desativado para a empresa">
          Enquanto estiver desativado, o orquestrador bloqueia novas perguntas para todos os perfis.
          As análises automáticas com dados reais (sem IA externa) continuam disponíveis.
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck size={15} className="text-muted" aria-hidden /> Uso da IA na empresa
            </CardTitle>
            <Badge tone={companyEnabled ? "success" : "danger"}>
              {companyEnabled ? "Ativa" : "Desativada"}
            </Badge>
          </CardHeader>
          <CardBody className="space-y-3">
            <p className="text-[12px] leading-relaxed text-muted">
              {aiSettings
                ? `Configuração registrada${aiSettings.updatedAt ? ` em ${formatDateTime(aiSettings.updatedAt)}` : ""}.`
                : "Nenhuma configuração registrada: a IA é considerada habilitada por padrão, desde que o provedor esteja configurado no servidor."}
            </p>
            <p className="text-[12px] leading-relaxed text-muted">
              Desativar aqui impede todas as perguntas à IA na empresa, inclusive para proprietário e
              administradores. O limite mensal de mensagens continua sendo ajustado em Configurações → Dados da empresa.
            </p>
            <AiAvailabilityForm enabled={companyEnabled} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users size={15} className="text-muted" aria-hidden /> Permissões por perfil
            </CardTitle>
            <span className="text-[11.5px] text-muted">CompanyRole</span>
          </CardHeader>
          <CardBody className="space-y-3">
            <p className="text-[12px] leading-relaxed text-muted">
              Sem registro, a IA é permitida para o perfil, respeitando o módulo IA e o acesso do perfil.
              Bloquear um perfil vale para todos os usuários daquela função na empresa.
            </p>
            <div className="divide-y divide-line rounded-lg border border-line">
              {AI_PERMISSION_ROLES.map((role) => {
                const canUseAi = permissionByRole.get(role) ?? true;
                return (
                  <div
                    key={role}
                    className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-ink">
                        {roleLabel[role]}
                        <Badge tone={canUseAi ? "success" : "neutral"}>
                          {canUseAi ? "IA permitida" : "IA bloqueada"}
                        </Badge>
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {role === "FUNCIONARIO"
                          ? "Funcionários também precisam do módulo IA liberado no acesso."
                          : "Proprietário e administradores também dependem do módulo IA habilitado na empresa."}
                      </p>
                    </div>
                    <RolePermissionForm role={role} canUseAi={canUseAi} />
                  </div>
                );
              })}
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot size={15} className="text-muted" aria-hidden /> Agentes especializados
            </CardTitle>
            <p className="mt-0.5 text-[12px] text-muted">
              Catálogo real aplicado ao roteamento da IA. Desativar um agente ou mudar seus limites altera
              a execução para toda a empresa; ferramentas continuam somente leitura.
            </p>
          </div>
          <Badge tone="brand">
            {agents.filter((agent) => agent.available).length}/{agents.length} disponíveis
          </Badge>
        </CardHeader>
        <CardBody className="space-y-2.5">
          {agents.map((agent) => {
            const base = defaultSpecializedAgentRegistry.resolveForCompany(agent.agentId);
            if (!base) return null;
            const override = overrideByAgent.get(agent.agentId) ?? null;
            const disabledByCompany = override?.enabled === false;
            const modulesText =
              agent.requiredModules.length > 0
                ? agent.requiredModules
                    .map((key) => moduleLabel[key as keyof typeof moduleLabel] ?? key)
                    .join(", ")
                : "Nenhum módulo específico";
            const rolesText = agent.requiredRoles
              .map((role) => roleLabel[role as keyof typeof roleLabel] ?? role)
              .join(", ");

            return (
              <details key={agent.agentId} className="group rounded-lg border border-line">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 marker:content-none">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">
                      {agent.shortName}
                      <span className="ml-1.5 text-[11px] font-normal text-muted">{agent.name}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">{agent.specialty}</p>
                  </div>
                  <span className="ml-auto flex flex-wrap items-center gap-1.5">
                    {disabledByCompany ? <Badge tone="neutral">Desativado pela empresa</Badge> : null}
                    <Badge tone={agent.available ? "success" : "neutral"}>
                      {agent.available ? "Disponível" : "Indisponível"}
                    </Badge>
                  </span>
                </summary>
                <div className="space-y-3 border-t border-line px-3 py-3">
                  <p className="text-[12px] leading-relaxed text-muted">{agent.description}</p>
                  <dl className="grid gap-1.5 text-[11.5px] sm:grid-cols-2">
                    <div>
                      <dt className="text-muted">Módulos exigidos</dt>
                      <dd className="font-medium text-ink">{modulesText}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">Perfis permitidos</dt>
                      <dd className="font-medium text-ink">{rolesText}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-muted">Ferramentas permitidas ({agent.allowedToolIds.length})</dt>
                      <dd className="font-mono text-[10.5px] text-slate-600">
                        {agent.allowedToolIds.length > 0 ? agent.allowedToolIds.join(", ") : "Nenhuma"}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-muted">Limitações de dados</dt>
                      <dd className="text-slate-600">{agent.dataLimitations}</dd>
                    </div>
                  </dl>
                  {!agent.available && agent.unavailableReason ? (
                    <p className="text-[11.5px] text-warning">{agent.unavailableReason}</p>
                  ) : null}
                  <AgentConfigForm
                    agentId={agent.agentId}
                    enabled={override?.enabled ?? base.active}
                    baseActive={base.active}
                    override={override}
                    defaults={{
                      maxTokens: base.executionConfig.maxTokens,
                      temperature: base.executionConfig.temperature,
                      contextLimit: base.executionConfig.contextLimit,
                    }}
                  />
                </div>
              </details>
            );
          })}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Gauge size={15} className="text-muted" aria-hidden /> Métricas dos últimos 30 dias
            </CardTitle>
            <p className="mt-0.5 text-[12px] text-muted">
              Agregado real de `AiAgentExecution` por empresa. Nenhum conteúdo de pergunta ou resposta é exibido aqui.
            </p>
          </div>
          <span className="text-[11.5px] text-muted">{metrics.multiAgentExecutions} multiagente</span>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Execuções" value={String(metrics.totalExecutions)} tone="brand" />
            <StatTile label="Taxa de sucesso" value={`${metrics.successRate}%`} tone={metrics.successRate >= 90 ? "success" : "warning"} />
            <StatTile label="Duração média" value={`${metrics.averageDurationMs} ms`} />
            <StatTile label="Tokens totais" value={String(metrics.totalTokens)} />
          </div>

          {metrics.totalExecutions === 0 ? (
            <EmptyState
              icon={SlidersHorizontal}
              title="Sem execuções nos últimos 30 dias"
              description="As execuções dos agentes aparecem aqui conforme a IA é utilizada na empresa."
            />
          ) : (
            <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
              <div className="overflow-x-auto">
                <Table className="min-w-[520px]">
                  <THead>
                    <TR>
                      <TH>Agente</TH>
                      <TH className="text-right">Execuções</TH>
                      <TH className="text-right">Sucessos</TH>
                      <TH className="text-right">Duração média</TH>
                      <TH className="text-right">Tokens</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {metrics.byAgent.map((row) => (
                      <TR key={row.agentId}>
                        <TD className="font-medium text-ink">{agentNames.get(row.agentId) ?? row.agentId}</TD>
                        <TD className="text-right tabular-nums">{row.executions}</TD>
                        <TD className="text-right tabular-nums">{row.successCount}</TD>
                        <TD className="text-right tabular-nums">{row.averageDurationMs} ms</TD>
                        <TD className="text-right tabular-nums">{row.totalTokens}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
              <div>
                <p className="mb-1.5 text-[12px] font-semibold text-ink">Ferramentas mais usadas</p>
                {metrics.topTools.length === 0 ? (
                  <p className="text-[11.5px] text-muted">Nenhuma ferramenta registrada no período.</p>
                ) : (
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {metrics.topTools.map((tool) => (
                      <li key={tool.toolId} className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]">
                        <span className="font-mono text-[11px] text-slate-700">{tool.toolId}</span>
                        <span className="font-medium tabular-nums text-ink">{tool.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
