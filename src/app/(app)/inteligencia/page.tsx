import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  BellRing,
  BrainCircuit,
  FileText,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { canAccessModule, isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import {
  biActionLabel,
  biMetricLabel,
  biOperatorLabel,
  priorityLabel,
  priorityTone,
} from "@/lib/labels";
import { BI_METRIC_UNITS } from "@/lib/bi/analytics";
import { getBiSnapshot } from "@/lib/bi/service";
import { BI_PRESETS } from "@/lib/validation/intelligence";
import {
  BiAutomationActions,
  BiAutomationForm,
  BiReportActions,
  CreateBiReportForm,
} from "./intelligence-forms";

export const metadata: Metadata = { title: "Inteligência" };

type SearchParams = Promise<{ periodo?: string; r?: string }>;

const PERIODS = [
  { key: "mes", label: "Mês atual" },
  { key: "30", label: "30 dias" },
  { key: "90", label: "90 dias" },
  { key: "ano", label: "Ano" },
] as const;

const SEVERITY_TONE: Record<string, Tone> = {
  critical: "danger",
  warning: "warning",
  info: "brand",
};

const SEVERITY_LABEL: Record<string, string> = {
  critical: "Crítico",
  warning: "Atenção",
  info: "Informativo",
};

const CONFIDENCE_TONE: Record<string, Tone> = {
  alta: "success",
  media: "warning",
  baixa: "neutral",
};

const CONFIDENCE_LABEL: Record<string, string> = {
  alta: "Confiança alta",
  media: "Confiança média",
  baixa: "Confiança baixa",
};

const TREND_LABEL: Record<string, string> = {
  alta: "Tendência de alta",
  queda: "Tendência de queda",
  estavel: "Tendência estável",
  indefinida: "Tendência indefinida",
};

const TREND_TONE: Record<string, Tone> = {
  alta: "success",
  queda: "danger",
  estavel: "neutral",
  indefinida: "neutral",
};

function parseHighlights(value: unknown): Array<{ id: string; severity: string; title: string; evidence: string }> {
  if (!Array.isArray(value)) return [];
  const result: Array<{ id: string; severity: string; title: string; evidence: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.title !== "string") continue;
    const severity =
      record.severity === "critical" || record.severity === "warning" ? record.severity : "info";
    result.push({
      id: typeof record.id === "string" ? record.id : record.title,
      severity,
      title: record.title,
      evidence: typeof record.evidence === "string" ? record.evidence : "",
    });
  }
  return result;
}

function formatMetricValue(metric: string, value: number): string {
  return BI_METRIC_UNITS[metric] === "cents" ? formatCurrency(value) : String(value);
}

export default async function IntelligencePage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("RELATORIOS");
  const membership = session.membership;
  const companyId = membership.companyId;
  const canManage = isManager(membership.role);
  const includeFinance = canAccessModule(membership, "FINANCEIRO");
  const includeCrm = canAccessModule(membership, "CRM");

  const params = await searchParams;
  const presetRaw = typeof params.periodo === "string" ? params.periodo : undefined;
  const preset = (BI_PRESETS as readonly string[]).includes(presetRaw ?? "") ? presetRaw! : "mes";
  const selectedId =
    typeof params.r === "string" && params.r.length > 0 && params.r.length <= 80 ? params.r : null;

  const snapshot = await getBiSnapshot(companyId, preset, { includeFinance, includeCrm });

  const [reports, selectedReport, rules, runs] = await Promise.all([
    db.biReport.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        title: true,
        preset: true,
        periodFrom: true,
        periodTo: true,
        createdAt: true,
        narrative: true,
      },
    }),
    selectedId
      ? db.biReport.findFirst({
          where: { id: selectedId, companyId },
          select: {
            id: true,
            title: true,
            preset: true,
            periodFrom: true,
            periodTo: true,
            createdAt: true,
            narrative: true,
            highlights: true,
            createdBy: { select: { name: true } },
          },
        })
      : Promise.resolve(null),
    canManage
      ? db.biAutomationRule.findMany({
          where: { companyId },
          orderBy: [{ active: "desc" }, { createdAt: "desc" }],
          take: 50,
          select: {
            id: true,
            name: true,
            metric: true,
            operator: true,
            threshold: true,
            action: true,
            priority: true,
            message: true,
            cooldownHours: true,
            active: true,
            lastRunAt: true,
            lastTriggeredAt: true,
            lastValue: true,
            lastResult: true,
          },
        })
      : Promise.resolve([]),
    canManage
      ? db.biAutomationRun.findMany({
          where: { companyId },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: {
            id: true,
            value: true,
            action: true,
            result: true,
            createdAt: true,
            rule: { select: { name: true, metric: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const { metrics, forecast, history, insights, copilot } = snapshot;
  const activeRules = rules.filter((rule) => rule.active).length;
  const selectedHighlights = selectedReport ? parseHighlights(selectedReport.highlights) : [];
  const maxHistory = Math.max(...history.map((point) => point.revenueCents), 1);
  const nextMonth = forecast.points[0] ?? null;
  const lastForecast = forecast.points.at(-1) ?? null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inteligência"
        description={`BI, previsões, copiloto de decisões, relatórios inteligentes e construtor de automações · ${snapshot.range.label} (${formatDate(snapshot.range.from)} a ${formatDate(snapshot.range.to)})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-line p-0.5">
              {PERIODS.map((period) => (
                <Link
                  key={period.key}
                  href={`/inteligencia?periodo=${period.key}`}
                  className={
                    snapshot.range.preset === period.key
                      ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                      : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                  }
                >
                  {period.label}
                </Link>
              ))}
            </div>
            <Link
              href="/relatorios"
              className="text-[12px] font-medium text-brand-strong hover:underline"
            >
              Relatórios operacionais
            </Link>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Receita do período"
          value={formatCurrency(metrics.revenueCents)}
          hint={`${metrics.completedCount} atendimento(s) concluído(s)`}
          tone="success"
          icon={<TrendingUp size={15} aria-hidden />}
        />
        <StatTile
          label="Ticket médio"
          value={formatCurrency(metrics.ticketCents)}
          hint="por atendimento concluído"
          icon={<BarChart3 size={15} aria-hidden />}
        />
        <StatTile
          label="Receita prevista (próximo mês)"
          value={nextMonth ? formatCurrency(nextMonth.revenueCents) : "Sem dados"}
          hint={nextMonth ? `${nextMonth.label} · regressão linear` : "Aguardando histórico"}
          tone="brand"
          icon={<BrainCircuit size={15} aria-hidden />}
        />
        <StatTile
          label="Confiança da projeção"
          value={CONFIDENCE_LABEL[forecast.confidence] ?? forecast.confidence}
          hint={`R² ${forecast.r2.toFixed(2)} · ${forecast.historyMonths} mês(es) de histórico`}
          tone={
            forecast.confidence === "alta"
              ? "success"
              : forecast.confidence === "media"
                ? "warning"
                : "neutral"
          }
          icon={<Sparkles size={15} aria-hidden />}
        />
      </div>

      {metrics.finance || metrics.crm ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.finance ? (
            <>
              <StatTile
                label="A receber em aberto"
                value={formatCurrency(metrics.finance.receivableOpenCents)}
                hint={`Recebido no período: ${formatCurrency(metrics.finance.receivedCents)}`}
                icon={<Wallet size={15} aria-hidden />}
              />
              <StatTile
                label="A pagar em aberto"
                value={formatCurrency(metrics.finance.payableOpenCents)}
                hint={`Pago no período: ${formatCurrency(metrics.finance.paidCents)}`}
                icon={<Wallet size={15} aria-hidden />}
              />
              <StatTile
                label="Contas vencidas"
                value={String(metrics.finance.overdueCount)}
                hint={`Total vencido: ${formatCurrency(metrics.finance.overdueCents)}`}
                tone={metrics.finance.overdueCount > 0 ? "danger" : "success"}
                icon={<AlertTriangle size={15} aria-hidden />}
              />
            </>
          ) : null}
          {metrics.crm ? (
            <StatTile
              label="Oportunidades abertas"
              value={String(metrics.crm.openCount)}
              hint={`Valor em aberto: ${formatCurrency(metrics.crm.openValueCents)} · ganhas no período: ${formatCurrency(metrics.crm.wonValueCents)}`}
              tone="brand"
              icon={<Target size={15} aria-hidden />}
            />
          ) : null}
        </div>
      ) : null}

      <div className="rounded-card border border-line bg-surface px-4 py-3">
        <div className="flex items-start gap-2.5">
          <BrainCircuit size={16} className="mt-0.5 shrink-0 text-brand-strong" aria-hidden />
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">Narrativa do período</p>
            <p className="mt-1 text-[13px] leading-relaxed text-ink">{snapshot.narrative}</p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp size={15} className="text-muted" aria-hidden /> Receita dos últimos 6 meses
            </CardTitle>
            <span className="text-[11.5px] text-muted">Atendimentos concluídos por mês</span>
          </CardHeader>
          <CardBody>
            <div className="flex h-40 items-end gap-2">
              {history.map((point) => {
                const height = Math.max(4, Math.round((point.revenueCents / maxHistory) * 100));
                return (
                  <div key={point.period} className="group flex flex-1 flex-col items-center gap-1.5">
                    <div className="flex w-full flex-1 items-end">
                      <div
                        className="w-full rounded-t bg-brand/75 transition-colors group-hover:bg-brand"
                        style={{ height: `${height}%`, minHeight: 4 }}
                        title={`${point.label}: ${formatCurrency(point.revenueCents)} (${point.completedCount} atendimento(s))`}
                      />
                    </div>
                    <span className="text-[10px] text-muted">{point.label}</span>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
              Meses sem atendimento concluído entram como zero para não distorcer a série histórica.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles size={15} className="text-muted" aria-hidden /> Previsão de receita
            </CardTitle>
            <Badge tone={TREND_TONE[forecast.trend] ?? "neutral"}>
              {TREND_LABEL[forecast.trend] ?? forecast.trend}
            </Badge>
          </CardHeader>
          {forecast.points.length === 0 ? (
            <EmptyState
              icon={TrendingUp}
              title="Sem histórico para projetar"
              description="Conclua atendimentos para construir a série mensal usada na previsão."
            />
          ) : (
            <CardBody className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                {forecast.points.map((point) => (
                  <div key={point.period} className="rounded-lg border border-line bg-surface px-3 py-2.5">
                    <p className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">{point.label}</p>
                    <p className="mt-1 text-[15px] font-semibold tabular-nums text-ink">
                      {formatCurrency(point.revenueCents)}
                    </p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={CONFIDENCE_TONE[forecast.confidence] ?? "neutral"}>
                  {CONFIDENCE_LABEL[forecast.confidence] ?? forecast.confidence}
                </Badge>
                {forecast.trendPercent !== null ? (
                  <span className="text-[11.5px] text-muted">
                    variação média estimada de {forecast.trendPercent.toFixed(1)}% ao mês
                  </span>
                ) : null}
              </div>
              <p className="border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
                Ressalva metodológica: projeção estatística por regressão linear sobre até 6 meses de receita
                concluída (R² {forecast.r2.toFixed(2)}; horizonte de {forecast.horizon} meses). Não considera
                sazonalidade, mudanças de preço ou campanhas e não é garantia de resultado.
                {lastForecast ? ` Último mês projetado: ${lastForecast.label} (${formatCurrency(lastForecast.revenueCents)}).` : ""}
              </p>
            </CardBody>
          )}
        </Card>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle size={15} className="text-muted" aria-hidden /> Insights dos indicadores
            </CardTitle>
            <span className="text-[11.5px] text-muted">Determinísticos, gerados a partir dos dados reais</span>
          </CardHeader>
          <div className="divide-y divide-line">
            {insights.map((insight) => (
              <div key={insight.id} className="flex flex-col gap-1.5 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={SEVERITY_TONE[insight.severity] ?? "neutral"}>
                    {SEVERITY_LABEL[insight.severity] ?? insight.severity}
                  </Badge>
                  <p className="text-[13px] font-semibold text-ink">{insight.title}</p>
                </div>
                <p className="text-[12.5px] leading-relaxed text-muted">{insight.description}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11.5px] text-muted">{insight.evidence}</span>
                  <Link href={insight.href} className="text-[11.5px] font-medium text-brand-strong hover:underline">
                    {insight.linkLabel}
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles size={15} className="text-muted" aria-hidden /> Copiloto de decisões
            </CardTitle>
            <span className="text-[11.5px] text-muted">Prioridades sugeridas</span>
          </CardHeader>
          {copilot.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="Sem prioridades no momento"
              description="Os indicadores atuais não geraram ações sugeridas."
            />
          ) : (
            <ul className="divide-y divide-line">
              {copilot.map((item) => (
                <li key={item.id} className="space-y-1.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={item.priority === "alta" ? "danger" : item.priority === "media" ? "warning" : "neutral"}>
                      Prioridade {item.priority}
                    </Badge>
                    <p className="text-[12.5px] font-semibold text-ink">{item.title}</p>
                  </div>
                  <p className="text-[12px] leading-relaxed text-muted">{item.detail}</p>
                  <Link href={item.href} className="text-[11.5px] font-medium text-brand-strong hover:underline">
                    {item.actionLabel}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText size={15} className="text-muted" aria-hidden /> Relatórios inteligentes salvos
            </CardTitle>
            <span className="text-[11.5px] text-muted">Snapshots do período selecionado</span>
          </CardHeader>
          <CardBody className="space-y-4">
            {canManage ? (
              <CreateBiReportForm preset={snapshot.range.preset} />
            ) : (
              <p className="text-[12px] text-muted">
                Seu perfil pode visualizar os relatórios salvos. Salvar e remover relatórios é restrito a
                proprietário ou administrador.
              </p>
            )}

            {reports.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="Nenhum relatório salvo"
                description="Salve um snapshot do período para consultar a narrativa e os destaques depois."
              />
            ) : (
              <div className="divide-y divide-line border-t border-line">
                {reports.map((report) => (
                  <div key={report.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-ink">{report.title}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        {formatDate(report.periodFrom)} a {formatDate(report.periodTo)} · salvo em {formatDateTime(report.createdAt)}
                      </p>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted">{report.narrative}</p>
                      <Link
                        href={`/inteligencia?periodo=${snapshot.range.preset}&r=${report.id}`}
                        className="mt-1 inline-block text-[11.5px] font-medium text-brand-strong hover:underline"
                      >
                        Abrir relatório
                      </Link>
                    </div>
                    {canManage ? (
                      <div className="shrink-0">
                        <BiReportActions reportId={report.id} />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText size={15} className="text-muted" aria-hidden /> Detalhe do relatório
            </CardTitle>
          </CardHeader>
          {selectedReport ? (
            <CardBody className="space-y-3">
              <div>
                <p className="text-[14px] font-semibold text-ink">{selectedReport.title}</p>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  {formatDate(selectedReport.periodFrom)} a {formatDate(selectedReport.periodTo)} · por{" "}
                  {selectedReport.createdBy.name} em {formatDateTime(selectedReport.createdAt)}
                </p>
              </div>
              <p className="text-[12.5px] leading-relaxed text-ink">{selectedReport.narrative}</p>
              {selectedHighlights.length > 0 ? (
                <ul className="space-y-2 border-t border-line pt-3">
                  {selectedHighlights.map((highlight) => (
                    <li key={highlight.id} className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={SEVERITY_TONE[highlight.severity] ?? "neutral"}>
                          {SEVERITY_LABEL[highlight.severity] ?? highlight.severity}
                        </Badge>
                        <span className="text-[12.5px] font-medium text-ink">{highlight.title}</span>
                      </div>
                      {highlight.evidence ? (
                        <span className="text-[11.5px] text-muted">{highlight.evidence}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardBody>
          ) : (
            <EmptyState
              icon={FileText}
              title="Nenhum relatório selecionado"
              description="Use “Abrir relatório” em um item da lista para ver o snapshot salvo."
            />
          )}
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BellRing size={15} className="text-muted" aria-hidden /> Construtor de automações
          </CardTitle>
          <span className="text-[11.5px] text-muted">
            {canManage
              ? `${activeRules} ativa(s) de ${rules.length} regra(s)`
              : "Restrito a proprietário ou administrador"}
          </span>
        </CardHeader>
        <CardBody className="space-y-4">
          {!canManage ? (
            <p className="text-[12px] text-muted">
              As automações monitoram indicadores reais e criam lembretes ou notificações internas. A configuração é
              restrita a proprietário ou administrador.
            </p>
          ) : (
            <>
              <BiAutomationForm />

              {rules.length === 0 ? (
                <EmptyState
                  icon={BellRing}
                  title="Nenhuma automação configurada"
                  description="Crie uma regra para ser avisado quando um indicador passar do limite definido."
                />
              ) : (
                <div className="overflow-x-auto border-t border-line">
                  <Table className="min-w-[760px]">
                    <THead>
                      <TR>
                        <TH>Regra</TH>
                        <TH>Condição</TH>
                        <TH>Ação</TH>
                        <TH>Última avaliação</TH>
                        <TH>Status</TH>
                        <TH>Ações</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {rules.map((rule) => (
                        <TR key={rule.id}>
                          <TD>
                            <p className="font-medium text-ink">{rule.name}</p>
                            <p className="mt-0.5 max-w-xs text-[11.5px] text-muted">{rule.message}</p>
                            <div className="mt-1">
                              <Badge tone={priorityTone[rule.priority]}>{priorityLabel[rule.priority]}</Badge>
                            </div>
                          </TD>
                          <TD className="text-[12px]">
                            {biMetricLabel[rule.metric]} {biOperatorLabel[rule.operator]}{" "}
                            <span className="font-medium tabular-nums">
                              {formatMetricValue(rule.metric, rule.threshold)}
                            </span>
                            <p className="mt-0.5 text-[11px] text-muted">Cooldown: {rule.cooldownHours}h</p>
                          </TD>
                          <TD className="text-[12px]">
                            {biActionLabel[rule.action]}
                            {rule.lastValue !== null ? (
                              <p className="mt-0.5 text-[11px] text-muted">
                                Último valor: {formatMetricValue(rule.metric, rule.lastValue)}
                              </p>
                            ) : null}
                          </TD>
                          <TD className="text-[11.5px] text-muted">
                            {rule.lastRunAt ? formatDateTime(rule.lastRunAt) : "Ainda não avaliada"}
                            {rule.lastResult ? <p className="mt-0.5">{rule.lastResult}</p> : null}
                            {rule.lastTriggeredAt ? (
                              <p className="mt-0.5">Último disparo: {formatDateTime(rule.lastTriggeredAt)}</p>
                            ) : null}
                          </TD>
                          <TD>
                            <Badge tone={rule.active ? "success" : "neutral"}>
                              {rule.active ? "Ativa" : "Pausada"}
                            </Badge>
                          </TD>
                          <TD>
                            <BiAutomationActions ruleId={rule.id} active={rule.active} />
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              )}

              {runs.length > 0 ? (
                <div className="space-y-2 border-t border-line pt-3">
                  <p className="text-[12px] font-semibold text-ink">Histórico de disparos</p>
                  <div className="overflow-x-auto">
                    <Table className="min-w-[520px]">
                      <THead>
                        <TR>
                          <TH>Quando</TH>
                          <TH>Regra</TH>
                          <TH>Valor</TH>
                          <TH>Ação</TH>
                          <TH>Resultado</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {runs.map((run) => (
                          <TR key={run.id}>
                            <TD className="text-[11.5px] text-muted">{formatDateTime(run.createdAt)}</TD>
                            <TD className="text-[12px]">{run.rule.name}</TD>
                            <TD className="text-[12px] tabular-nums">
                              {formatMetricValue(run.rule.metric, run.value)}
                            </TD>
                            <TD className="text-[12px]">{biActionLabel[run.action]}</TD>
                            <TD className="text-[12px]">{run.result}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
