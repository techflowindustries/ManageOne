"use client";

import { useActionState, useState, useTransition } from "react";
import {
  Activity,
  AlertOctagon,
  CalendarClock,
  CheckCircle2,
  Clock,
  HeartPulse,
  History,
  ListChecks,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatTile } from "@/components/ui/page-header";
import {
  AUTONOMY_LEVEL_LABELS,
  type AutonomousDashboardStats,
  type AutonomousOperationPublicMeta,
  type AutonomousPolicyConfig,
} from "@/lib/ai/autonomous/types";
import type { AiHealthReport, AiHealthStatus } from "@/lib/ai/core/types";
import {
  cancelTaskAction,
  createScheduleAction,
  decideApprovalAction,
  deleteScheduleAction,
  submitAutonomousTaskAction,
  toggleEmergencyStopAction,
  toggleScheduleAction,
  updatePolicyAction,
  type ActionFeedback,
} from "./actions";

export type SerializedTask = {
  id: string;
  correlationId: string;
  title: string;
  originalRequest: string;
  planSummary: string | null;
  primaryAgentId: string;
  status: string;
  riskLevel: string;
  source: string;
  durationMs: number | null;
  errorMessage: string | null;
  createdAt: string;
  userName: string;
  unsupportedActions: string[];
  steps: Array<{
    id: string;
    stepOrder: number;
    operationId: string;
    agentId: string;
    description: string;
    status: string;
    riskLevel: string;
    requiresApproval: boolean;
    attempts: number;
    summary: string | null;
    errorMessage: string | null;
  }>;
};

export type SerializedApproval = {
  id: string;
  taskId: string;
  taskTitle: string;
  operationId: string;
  operationName: string;
  agentId: string;
  reason: string;
  changesSummary: string[];
  estimatedImpact: string | null;
  risks: string[];
  riskLevel: string;
  status: string;
  requestedByName: string;
  approverName: string | null;
  expiresAt: string;
  createdAt: string;
};

export type SerializedSchedule = {
  id: string;
  name: string;
  requestPrompt: string;
  agentId: string;
  frequency: string;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  runCount: number;
  maxRuns: number | null;
  ownerName: string;
};

export type SerializedAuditLog = {
  id: string;
  correlationId: string;
  action: string;
  outcome: string;
  agentId: string | null;
  operationId: string | null;
  source: string;
  policyVersion: number;
  errorMessage: string | null;
  createdAt: string;
};

type HubTab = "visao" | "tarefas" | "aprovacoes" | "automacoes" | "historico" | "saude" | "configuracoes" | "auditoria";

const AI_HEALTH_LABEL: Record<AiHealthStatus, string> = {
  OPERACIONAL: "Operacional",
  DEGRADADO: "Degradado",
  INDISPONIVEL: "Indisponível",
};

const AI_HEALTH_TONE: Record<AiHealthStatus, "success" | "warning" | "danger"> = {
  OPERACIONAL: "success",
  DEGRADADO: "warning",
  INDISPONIVEL: "danger",
};

const STATUS_BADGE: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "brand" }> = {
  PENDING: { label: "Pendente", tone: "neutral" },
  PLANNING: { label: "Planejando", tone: "brand" },
  WAITING_APPROVAL: { label: "Aguardando aprovação", tone: "warning" },
  APPROVED: { label: "Aprovada", tone: "brand" },
  RUNNING: { label: "Em execução", tone: "brand" },
  COMPLETED: { label: "Concluída", tone: "success" },
  PARTIALLY_COMPLETED: { label: "Parcial", tone: "warning" },
  FAILED: { label: "Falhou", tone: "danger" },
  REJECTED: { label: "Rejeitada", tone: "danger" },
  CANCELLED: { label: "Cancelada", tone: "neutral" },
  EXPIRED: { label: "Expirada", tone: "neutral" },
};

const QUICK_PROMPTS = [
  "Faça uma análise completa da empresa e gere um resumo operacional com os principais problemas.",
  "Verifique produtos com estoque baixo, cruze fornecedores e crie lembrete de reposição.",
  "Identifique clientes inativos há mais de 30 dias e prepare lista e rascunho de reativação.",
  "Crie um lembrete interno para revisar os orçamentos abertos desta semana.",
];

const AGENT_OPTIONS = [
  { id: "", label: "Automático (roteamento inteligente)" },
  { id: "gestao", label: "Gestão Executiva" },
  { id: "financeiro", label: "Financeiro" },
  { id: "vendas", label: "Vendas" },
  { id: "estoque", label: "Estoque" },
  { id: "clientes", label: "Clientes" },
  { id: "atendimento", label: "Atendimento" },
  { id: "operacoes", label: "Operações" },
  { id: "compras", label: "Compras" },
  { id: "rh", label: "RH / Equipe" },
  { id: "marketing", label: "Marketing" },
  { id: "fiscal", label: "Fiscal / Contábil" },
  { id: "suporte", label: "Suporte Técnico" },
];

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function AutonomousHubClient({
  initialTab,
  canManage,
  stats,
  policy,
  tasks,
  approvals,
  schedules,
  operations,
  auditLogs,
  aiHealth,
}: {
  initialTab?: string;
  canManage: boolean;
  stats: AutonomousDashboardStats;
  policy: AutonomousPolicyConfig;
  tasks: SerializedTask[];
  approvals: SerializedApproval[];
  schedules: SerializedSchedule[];
  operations: AutonomousOperationPublicMeta[];
  auditLogs: SerializedAuditLog[];
  aiHealth?: AiHealthReport | null;
}) {
  const validTabs: HubTab[] = canManage
    ? ["visao", "tarefas", "aprovacoes", "automacoes", "historico", "saude", "configuracoes", "auditoria"]
    : ["visao", "tarefas", "aprovacoes", "automacoes", "historico"];

  const defaultTab: HubTab =
    initialTab && validTabs.includes(initialTab as HubTab)
      ? (initialTab as HubTab)
      : "visao";

  const [tab, setTab] = useState<HubTab>(defaultTab);
  const [promptText, setPromptText] = useState("");
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(tasks[0]?.id ?? null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [inlineFeedback, setInlineFeedback] = useState<ActionFeedback | null>(null);
  const [isPending, startTransition] = useTransition();

  const [submitState, submitAction, isSubmitting] = useActionState(submitAutonomousTaskAction, null);
  const [scheduleState, scheduleAction, isCreatingSchedule] = useActionState(createScheduleAction, null);
  const [policyState, policyAction, isSavingPolicy] = useActionState(updatePolicyAction, null);

  const pendingApprovals = approvals.filter((a) => a.status === "PENDING");
  const activeTasks = tasks.filter((t) => ["PENDING", "PLANNING", "WAITING_APPROVAL", "APPROVED", "RUNNING"].includes(t.status));
  const finishedTasks = tasks.filter((t) => !["PENDING", "PLANNING", "WAITING_APPROVAL", "APPROVED", "RUNNING"].includes(t.status));

  const levelInfo = AUTONOMY_LEVEL_LABELS[policy.autonomyLevel];

  function handleApprovalDecision(approvalId: string, decision: "approve" | "reject") {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("approvalId", approvalId);
      fd.set("decision", decision);
      if (decision === "reject" && rejectReasons[approvalId]) {
        fd.set("reason", rejectReasons[approvalId]);
      }
      const res = await decideApprovalAction(fd);
      setInlineFeedback(res);
    });
  }

  function handleCancelTask(taskId: string) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("taskId", taskId);
      const res = await cancelTaskAction(fd);
      setInlineFeedback(res);
    });
  }

  function handleToggleSchedule(scheduleId: string, enabled: boolean) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("scheduleId", scheduleId);
      fd.set("enabled", String(enabled));
      const res = await toggleScheduleAction(fd);
      setInlineFeedback(res);
    });
  }

  function handleDeleteSchedule(scheduleId: string) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("scheduleId", scheduleId);
      const res = await deleteScheduleAction(fd);
      setInlineFeedback(res);
    });
  }

  function handleEmergencyToggle(active: boolean) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("active", String(active));
      const res = await toggleEmergencyStopAction(fd);
      setInlineFeedback(res);
    });
  }

  const tabs: Array<{ id: HubTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: "visao", label: "Visão Geral", icon: <Activity size={14} /> },
    { id: "tarefas", label: "Tarefas", icon: <ListChecks size={14} />, count: activeTasks.length },
    { id: "aprovacoes", label: "Aprovações", icon: <ShieldCheck size={14} />, count: pendingApprovals.length },
    { id: "automacoes", label: "Automações", icon: <CalendarClock size={14} />, count: stats.scheduledActive },
    { id: "historico", label: "Histórico & Catálogo", icon: <History size={14} /> },
    ...(canManage
      ? [
          { id: "saude" as HubTab, label: "Saúde da IA", icon: <HeartPulse size={14} />, count: aiHealth?.alerts.length ?? 0 },
          { id: "configuracoes" as HubTab, label: "Autonomia", icon: <SlidersHorizontal size={14} /> },
          { id: "auditoria" as HubTab, label: "Auditoria", icon: <ShieldAlert size={14} /> },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {policy.emergencyStop ? (
        <Alert tone="danger" title="Parada de emergência ativa">
          Todas as operações autônomas estão bloqueadas no momento.{" "}
          {canManage ? "Desative a parada de emergência para retomar a execução." : "Solicite a um gestor a reativação."}
        </Alert>
      ) : !policy.enabled ? (
        <Alert tone="warning" title="Operações Autônomas desativadas">
          As execuções autônomas estão desativadas nas políticas da empresa.
        </Alert>
      ) : null}

      {inlineFeedback ? (
        <Alert tone={inlineFeedback.ok ? "success" : "danger"} title={inlineFeedback.ok ? "Ação registrada" : "Atenção"}>
          {inlineFeedback.message}
        </Alert>
      ) : null}

      {/* Métricas principais */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Em execução" value={String(stats.running)} />
        <StatTile label="Aguardando aprovação" value={String(stats.waitingApproval)} />
        <StatTile label="Concluídas" value={String(stats.completed)} />
        <StatTile label="Falhas / Parciais" value={`${stats.failed} / ${stats.partiallyCompleted}`} />
        <StatTile label="Automações ativas" value={String(stats.scheduledActive)} />
        <StatTile label="Taxa de sucesso" value={`${stats.successRate}%`} />
      </div>

      {/* Navegação por abas */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-2">
        {tabs.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                active
                  ? "bg-brand-600 text-white shadow-sm"
                  : "border border-transparent bg-white text-slate-600 hover:border-line hover:bg-surface"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.count !== undefined && item.count > 0 ? (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                    active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ABA: VISÃO GERAL */}
      {tab === "visao" ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles size={16} className="text-brand-600" />
                Solicitar nova operação autônoma
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              {submitState ? (
                <Alert tone={submitState.ok ? "success" : "danger"} title={submitState.ok ? "Tarefa processada" : "Não foi possível criar"}>
                  {submitState.message}
                </Alert>
              ) : null}

              <form action={submitAction} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Descreva o objetivo operacional
                  </label>
                  <textarea
                    name="request"
                    rows={3}
                    value={promptText}
                    onChange={(e) => setPromptText(e.target.value)}
                    placeholder="Ex.: Verifique produtos com estoque baixo, consulte os fornecedores e crie um lembrete de reposição."
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-brand-500"
                    required
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    name="agentId"
                    className="h-9 rounded-lg border border-line bg-white px-3 text-xs text-slate-700"
                    defaultValue=""
                  >
                    {AGENT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="submit"
                    disabled={isSubmitting || policy.emergencyStop || !policy.enabled}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-4 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                  >
                    <Play size={13} />
                    {isSubmitting ? "Planejando e executando..." : "Planejar e executar"}
                  </button>
                </div>
              </form>

              <div className="pt-2">
                <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Sugestões rápidas
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setPromptText(q)}
                      className="rounded-md border border-line bg-surface px-2.5 py-1 text-left text-xs text-slate-700 hover:border-brand-300 hover:bg-brand-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-brand-600" />
                Política ativa da empresa
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-3 text-xs text-slate-600">
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="font-semibold text-slate-900">{levelInfo.name}</p>
                <p className="mt-1 text-slate-600">{levelInfo.summary}</p>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-slate-500">Versão da política</dt>
                  <dd className="font-medium text-slate-900">v{policy.policyVersion}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Limite diário</dt>
                  <dd className="font-medium text-slate-900">{policy.maxDailyExecutions} tarefas/dia</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Janela permitida</dt>
                  <dd className="font-medium text-slate-900">
                    {String(policy.allowedHoursStart).padStart(2, "0")}h às {String(policy.allowedHoursEnd).padStart(2, "0")}h
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Concorrência máx.</dt>
                  <dd className="font-medium text-slate-900">{policy.maxConcurrentTasks} simultâneas</dd>
                </div>
              </dl>

              {canManage ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleEmergencyToggle(!policy.emergencyStop)}
                  className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                    policy.emergencyStop
                      ? "bg-emerald-600 text-white hover:bg-emerald-700"
                      : "bg-red-600 text-white hover:bg-red-700"
                  }`}
                >
                  <AlertOctagon size={14} />
                  {policy.emergencyStop ? "Desativar parada de emergência" : "Acionar parada de emergência"}
                </button>
              ) : null}
            </CardBody>
          </Card>
        </div>
      ) : null}

      {/* ABA: TAREFAS */}
      {tab === "tarefas" ? (
        <Card>
          <CardHeader>
            <CardTitle>Tarefas autônomas ({tasks.length})</CardTitle>
          </CardHeader>
          <CardBody>
            {tasks.length === 0 ? (
              <EmptyState
                title="Nenhuma tarefa registrada"
                description="Solicite uma operação na Visão Geral para gerar um plano estruturado com etapas auditáveis."
              />
            ) : (
              <div className="space-y-3">
                {tasks.map((task) => {
                  const badge = STATUS_BADGE[task.status] ?? { label: task.status, tone: "neutral" as const };
                  const expanded = expandedTaskId === task.id;
                  const canCancel = ["PENDING", "PLANNING", "WAITING_APPROVAL", "APPROVED", "RUNNING"].includes(task.status);
                  return (
                    <div key={task.id} className="rounded-lg border border-line bg-white p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedTaskId(expanded ? null : task.id)}
                              className="text-left text-sm font-semibold text-slate-900 hover:text-brand-600"
                            >
                              {task.title}
                            </button>
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                            <Badge tone="neutral">Agente: {task.primaryAgentId}</Badge>
                            <Badge tone={task.riskLevel === "HIGH" ? "danger" : task.riskLevel === "MEDIUM" ? "warning" : "brand"}>
                              Risco {task.riskLevel}
                            </Badge>
                          </div>
                          {task.planSummary ? (
                            <p className="text-xs text-slate-600">{task.planSummary}</p>
                          ) : null}
                          <p className="text-[11px] text-slate-500">
                            Solicitado por {task.userName} em {formatDateTime(task.createdAt)} · Origem: {task.source}
                            {task.durationMs ? ` · ${task.durationMs}ms` : ""}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedTaskId(expanded ? null : task.id)}
                            className="rounded-md border border-line px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-surface"
                          >
                            {expanded ? "Ocultar etapas" : `Ver etapas (${task.steps.length})`}
                          </button>
                          {canCancel ? (
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleCancelTask(task.id)}
                              className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                            >
                              Cancelar
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {task.unsupportedActions.length > 0 ? (
                        <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                          {task.unsupportedActions.map((msg, i) => (
                            <p key={i}>• {msg}</p>
                          ))}
                        </div>
                      ) : null}

                      {expanded ? (
                        <div className="mt-3 space-y-2 border-t border-line pt-3">
                          {task.steps.map((step) => {
                            const stBadge = STATUS_BADGE[step.status] ?? { label: step.status, tone: "neutral" as const };
                            return (
                              <div
                                key={step.id}
                                className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-line bg-surface p-2.5 text-xs"
                              >
                                <div className="space-y-0.5">
                                  <p className="font-medium text-slate-800">
                                    {step.stepOrder}. {step.description}
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    Operação: <code>{step.operationId}</code> · Agente: {step.agentId} · Tentativas: {step.attempts}
                                  </p>
                                  {step.summary ? <p className="text-slate-700">{step.summary}</p> : null}
                                  {step.errorMessage ? (
                                    <p className="text-red-600">Erro: {step.errorMessage}</p>
                                  ) : null}
                                </div>
                                <Badge tone={stBadge.tone}>{stBadge.label}</Badge>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </CardBody>
        </Card>
      ) : null}

      {/* ABA: APROVAÇÕES PENDENTES */}
      {tab === "aprovacoes" ? (
        <Card>
          <CardHeader>
            <CardTitle>Fila de aprovações humanas ({pendingApprovals.length} pendente(s))</CardTitle>
          </CardHeader>
          <CardBody>
            {approvals.length === 0 ? (
              <EmptyState
                title="Nenhuma aprovação registrada"
                description="Quando uma operação exigir aprovação humana conforme o nível de autonomia da empresa, ela aparecerá aqui com impacto e riscos detalhados."
              />
            ) : (
              <div className="space-y-3">
                {approvals.map((app) => {
                  const isWaiting = app.status === "PENDING";
                  const badge = STATUS_BADGE[app.status] ?? { label: app.status, tone: "neutral" as const };
                  return (
                    <div key={app.id} className="rounded-lg border border-line bg-white p-3.5 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{app.operationName}</span>
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                            <Badge tone={app.riskLevel === "HIGH" ? "danger" : "warning"}>Risco {app.riskLevel}</Badge>
                          </div>
                          <p className="mt-0.5 text-slate-500">
                            Tarefa: {app.taskTitle} · Agente: {app.agentId} · Solicitado por {app.requestedByName}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          <Clock size={12} /> Expira em {formatDateTime(app.expiresAt)}
                        </span>
                      </div>

                      <div className="mt-2.5 space-y-1.5 rounded-md bg-surface p-2.5">
                        <p>
                          <strong className="text-slate-700">Motivo:</strong> {app.reason}
                        </p>
                        {app.estimatedImpact ? (
                          <p>
                            <strong className="text-slate-700">Impacto estimado:</strong> {app.estimatedImpact}
                          </p>
                        ) : null}
                        {app.changesSummary.length > 0 ? (
                          <div>
                            <strong className="text-slate-700">Alterações previstas:</strong>
                            <ul className="mt-0.5 list-disc pl-4 text-slate-600">
                              {app.changesSummary.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {app.risks.length > 0 ? (
                          <div>
                            <strong className="text-slate-700">Riscos:</strong>{" "}
                            <span className="text-slate-600">{app.risks.join(" • ")}</span>
                          </div>
                        ) : null}
                      </div>

                      {isWaiting ? (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleApprovalDecision(app.id, "approve")}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 size={14} /> Aprovar e executar
                          </button>
                          <input
                            type="text"
                            placeholder="Motivo da rejeição (opcional)"
                            value={rejectReasons[app.id] ?? ""}
                            onChange={(e) =>
                              setRejectReasons((prev) => ({ ...prev, [app.id]: e.target.value }))
                            }
                            className="h-8 flex-1 min-w-[180px] rounded-lg border border-line px-2.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleApprovalDecision(app.id, "reject")}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            <XCircle size={14} /> Rejeitar
                          </button>
                        </div>
                      ) : app.approverName ? (
                        <p className="mt-2 text-[11px] text-slate-500">Decidida por {app.approverName}.</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </CardBody>
        </Card>
      ) : null}

      {/* ABA: AUTOMAÇÕES RECORRENTES */}
      {tab === "automacoes" ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus size={15} /> Nova automação agendada
              </CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              {scheduleState ? (
                <Alert tone={scheduleState.ok ? "success" : "danger"} title={scheduleState.ok ? "Agendamento criado" : "Erro"}>
                  {scheduleState.message}
                </Alert>
              ) : null}

              <form action={scheduleAction} className="space-y-2.5 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Nome da automação</label>
                  <input
                    name="name"
                    required
                    placeholder="Ex.: Revisão diária de estoque baixo"
                    className="h-9 w-full rounded-lg border border-line px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Instrução executada pela IA</label>
                  <textarea
                    name="requestPrompt"
                    required
                    rows={3}
                    placeholder="Verifique produtos abaixo do mínimo e gere lembrete interno de reposição."
                    className="w-full rounded-lg border border-line p-2.5 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">Agente</label>
                    <select name="agentId" defaultValue="gestao" className="h-9 w-full rounded-lg border border-line bg-white px-2 text-xs">
                      {AGENT_OPTIONS.filter((a) => a.id).map((a) => (
                        <option key={a.id} value={a.id}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">Frequência</label>
                    <select name="frequency" defaultValue="DAILY" className="h-9 w-full rounded-lg border border-line bg-white px-2 text-xs">
                      <option value="ONCE">Execução única</option>
                      <option value="DAILY">Diária</option>
                      <option value="WEEKLY">Semanal</option>
                      <option value="MONTHLY">Mensal</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Limite de execuções (opcional)</label>
                  <input
                    name="maxRuns"
                    type="number"
                    min={1}
                    max={365}
                    placeholder="Sem limite"
                    className="h-9 w-full rounded-lg border border-line px-3 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isCreatingSchedule}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  <CalendarClock size={14} />
                  {isCreatingSchedule ? "Agendando..." : "Salvar automação persistente"}
                </button>
              </form>
            </CardBody>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Automações cadastradas ({schedules.length})</CardTitle>
            </CardHeader>
            <CardBody>
              {schedules.length === 0 ? (
                <EmptyState
                  title="Nenhuma automação agendada"
                  description="Crie rotinas recorrentes persistidas no banco e disparadas com segurança pelo cron /api/cron/autonomous."
                />
              ) : (
                <div className="space-y-2.5">
                  {schedules.map((sc) => (
                    <div key={sc.id} className="rounded-lg border border-line bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{sc.name}</span>
                            <Badge tone={sc.enabled ? "success" : "neutral"}>
                              {sc.enabled ? "Ativa" : "Pausada"}
                            </Badge>
                            <Badge tone="brand">{sc.frequency}</Badge>
                            <Badge tone="neutral">{sc.agentId}</Badge>
                          </div>
                          <p className="text-slate-600">{sc.requestPrompt}</p>
                          <p className="text-[11px] text-slate-500">
                            Próxima: {formatDateTime(sc.nextRunAt)} · Última: {formatDateTime(sc.lastRunAt)} · Execuções: {sc.runCount}
                            {sc.maxRuns ? `/${sc.maxRuns}` : ""} · Responsável: {sc.ownerName}
                          </p>
                          {sc.lastError ? <p className="text-red-600">Último erro: {sc.lastError}</p> : null}
                        </div>

                        {canManage ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleToggleSchedule(sc.id, !sc.enabled)}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs font-medium text-slate-700 hover:bg-surface"
                            >
                              {sc.enabled ? <Pause size={12} /> : <Play size={12} />}
                              {sc.enabled ? "Pausar" : "Retomar"}
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleDeleteSchedule(sc.id)}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 text-xs text-red-700 hover:bg-red-100"
                              title="Remover automação"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      ) : null}

      {/* ABA: HISTÓRICO & CATÁLOGO REAL DE OPERAÇÕES */}
      {tab === "historico" ? (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Histórico de execuções encerradas ({finishedTasks.length})</CardTitle>
            </CardHeader>
            <CardBody>
              {finishedTasks.length === 0 ? (
                <EmptyState title="Sem histórico ainda" description="As tarefas concluídas, rejeitadas ou canceladas aparecerão aqui." />
              ) : (
                <div className="divide-y divide-line text-xs">
                  {finishedTasks.map((t) => {
                    const badge = STATUS_BADGE[t.status] ?? { label: t.status, tone: "neutral" as const };
                    return (
                      <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div>
                          <p className="font-medium text-slate-900">{t.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateTime(t.createdAt)} · Agente {t.primaryAgentId} · {t.steps.length} etapa(s)
                            {t.durationMs ? ` · ${t.durationMs}ms` : ""}
                          </p>
                        </div>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Catálogo real de operações disponíveis ({operations.filter((o) => o.available).length}/{operations.length})</CardTitle>
            </CardHeader>
            <CardBody>
              <div className="grid gap-2.5 md:grid-cols-2">
                {operations.map((op) => (
                  <div key={op.id} className="rounded-lg border border-line bg-surface p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-slate-900">{op.name}</span>
                      <div className="flex items-center gap-1">
                        <Badge tone={op.available ? "success" : "neutral"}>
                          {op.available ? "Disponível" : "Indisponível"}
                        </Badge>
                        <Badge tone={op.riskLevel === "HIGH" ? "danger" : op.riskLevel === "MEDIUM" ? "warning" : "brand"}>
                          {op.riskLevel}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1 text-slate-600">{op.description}</p>
                    {!op.available && op.unavailableReason ? (
                      <p className="mt-1 text-[11px] text-amber-700">{op.unavailableReason}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>
        </div>
      ) : null}

      {/* ABA: CONFIGURAÇÕES DE AUTONOMIA (SOMENTE GESTORES) */}
      {tab === "configuracoes" && canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Configurações de autonomia e limites da empresa</CardTitle>
          </CardHeader>
          <CardBody className="space-y-4">
            {policyState ? (
              <Alert tone={policyState.ok ? "success" : "danger"} title={policyState.ok ? "Configurações salvas" : "Erro"}>
                {policyState.message}
              </Alert>
            ) : null}

            <form action={policyAction} className="space-y-4 text-xs">
              <div className="grid gap-3 md:grid-cols-2">
                {([0, 1, 2, 3] as const).map((lvl) => (
                  <label
                    key={lvl}
                    className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-white p-3 hover:border-brand-400"
                  >
                    <input
                      type="radio"
                      name="autonomyLevel"
                      value={lvl}
                      defaultChecked={policy.autonomyLevel === lvl}
                      className="mt-0.5"
                    />
                    <div>
                      <p className="font-semibold text-slate-900">{AUTONOMY_LEVEL_LABELS[lvl].name}</p>
                      <p className="mt-0.5 text-slate-600">{AUTONOMY_LEVEL_LABELS[lvl].summary}</p>
                    </div>
                  </label>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Limite financeiro por operação (R$, 0 = bloqueia limite)</label>
                  <input
                    name="maxFinancialReais"
                    type="number"
                    min={0}
                    step="0.01"
                    defaultValue={(policy.maxFinancialCents / 100).toFixed(2)}
                    className="h-9 w-full rounded-lg border border-line px-3"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Limite de quantidade por operação</label>
                  <input
                    name="maxQuantityPerOperation"
                    type="number"
                    min={1}
                    max={500}
                    defaultValue={policy.maxQuantityPerOperation}
                    className="h-9 w-full rounded-lg border border-line px-3"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Execuções diárias máximas</label>
                  <input
                    name="maxDailyExecutions"
                    type="number"
                    min={1}
                    max={200}
                    defaultValue={policy.maxDailyExecutions}
                    className="h-9 w-full rounded-lg border border-line px-3"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Tarefas simultâneas máximas</label>
                  <input
                    name="maxConcurrentTasks"
                    type="number"
                    min={1}
                    max={10}
                    defaultValue={policy.maxConcurrentTasks}
                    className="h-9 w-full rounded-lg border border-line px-3"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Horário inicial permitido (0–23h)</label>
                  <input
                    name="allowedHoursStart"
                    type="number"
                    min={0}
                    max={23}
                    defaultValue={policy.allowedHoursStart}
                    className="h-9 w-full rounded-lg border border-line px-3"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Horário final permitido (0–23h)</label>
                  <input
                    name="allowedHoursEnd"
                    type="number"
                    min={0}
                    max={23}
                    defaultValue={policy.allowedHoursEnd}
                    className="h-9 w-full rounded-lg border border-line px-3"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 rounded-lg border border-line bg-surface p-3">
                <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                  <input type="checkbox" name="enabled" defaultChecked={policy.enabled} />
                  Operações Autônomas ativas
                </label>
                <label className="inline-flex items-center gap-2 font-medium text-red-700">
                  <input type="checkbox" name="emergencyStop" defaultChecked={policy.emergencyStop} />
                  Parada de emergência (bloqueio imediato)
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input type="checkbox" name="notifyOnApproval" defaultChecked={policy.notifyOnApproval} />
                  Notificar aprovações pendentes
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input type="checkbox" name="notifyOnCompletion" defaultChecked={policy.notifyOnCompletion} />
                  Notificar tarefas concluídas
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700">
                  <input type="checkbox" name="notifyOnFailure" defaultChecked={policy.notifyOnFailure} />
                  Notificar falhas
                </label>
              </div>

              <button
                type="submit"
                disabled={isSavingPolicy}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-4 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {isSavingPolicy ? "Salvando..." : "Salvar política de autonomia"}
              </button>
            </form>
          </CardBody>
        </Card>
      ) : null}

      {/* ABA: SAÚDE DA IA (SOMENTE GESTORES) */}
      {tab === "saude" && canManage ? (
        !aiHealth ? (
          <Alert tone="warning" title="Saúde da IA indisponível">
            Não foi possível carregar o relatório de saúde da IA neste momento. Tente novamente em instantes.
          </Alert>
        ) : (
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <HeartPulse size={16} className="text-brand-600" />
                  Saúde da IA
                  <Badge tone={AI_HEALTH_TONE[aiHealth.status]}>
                    {AI_HEALTH_LABEL[aiHealth.status]}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardBody className="space-y-4">
                <p className="text-xs text-slate-500">
                  Período analisado: últimos {aiHealth.periodDays} dias · gerado em {formatDateTime(aiHealth.generatedAt)}
                </p>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {(
                    [
                      ["Banco de dados", aiHealth.components.database],
                      ["Provedor de IA", aiHealth.components.provider],
                      ["Agentes", aiHealth.components.agents],
                      ["Operações autônomas", aiHealth.components.autonomousOperations],
                      ["Scheduler", aiHealth.components.scheduler],
                    ] as const
                  ).map(([label, component]) => (
                    <div key={label} className="rounded-lg border border-line bg-white p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                        <Badge tone={AI_HEALTH_TONE[component.status]}>
                          {AI_HEALTH_LABEL[component.status]}
                        </Badge>
                      </div>
                      <p className="mt-2 text-xs text-slate-600">{component.detail}</p>
                    </div>
                  ))}
                </div>
              </CardBody>
            </Card>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <StatTile label="Requisições" value={String(aiHealth.metrics.totalRequests)} hint={`${aiHealth.metrics.successCount} com sucesso`} />
              <StatTile label="Erros" value={String(aiHealth.metrics.errorCount)} hint={`Taxa ${(aiHealth.metrics.errorRate * 100).toFixed(1)}%`} tone={aiHealth.metrics.errorCount > 0 ? "danger" : "neutral"} />
              <StatTile label="Latência média" value={`${aiHealth.metrics.averageDurationMs} ms`} hint={`p95 ${aiHealth.metrics.p95DurationMs} ms`} />
              <StatTile label="Tokens" value={String(aiHealth.metrics.totalTokens)} />
              <StatTile
                label="Custo estimado"
                value={
                  aiHealth.metrics.estimatedCost.configured && aiHealth.metrics.estimatedCost.estimatedUsd !== null
                    ? `US$ ${aiHealth.metrics.estimatedCost.estimatedUsd.toFixed(4)}`
                    : "Não configurado"
                }
                hint="Tarifas por 1M de tokens no servidor"
              />
              <StatTile
                label="Cota mensal"
                value={`${aiHealth.metrics.quota.used}/${aiHealth.metrics.quota.limit}`}
                hint={`${aiHealth.metrics.quota.usagePercent}% utilizada`}
                tone={aiHealth.metrics.quota.usagePercent >= 90 ? "danger" : aiHealth.metrics.quota.usagePercent >= 70 ? "warning" : "neutral"}
              />
            </div>

            {aiHealth.alerts.length > 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle>Alertas internos ({aiHealth.alerts.length})</CardTitle>
                </CardHeader>
                <CardBody className="space-y-2">
                  {aiHealth.alerts.map((alert) => (
                    <Alert
                      key={alert.kind}
                      tone={alert.severity === "ALTA" ? "danger" : "warning"}
                      title={alert.title}
                    >
                      {alert.message}
                    </Alert>
                  ))}
                </CardBody>
              </Card>
            ) : (
              <Alert tone="success" title="Nenhum alerta ativo">
                Todos os componentes monitorados estão operacionais no período analisado.
              </Alert>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Resiliência do provedor</CardTitle>
                </CardHeader>
                <CardBody className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                  <p>Estado do circuit breaker: <strong>{aiHealth.resilience.circuits[0]?.state ?? "closed"}</strong></p>
                  <p>Requisições em andamento: <strong>{aiHealth.resilience.inFlight}/{aiHealth.resilience.maxConcurrentRequests}</strong></p>
                  <p>Tentativas extras: <strong>{aiHealth.resilience.maxRetries}</strong></p>
                  <p>Backoff base / teto: <strong>{aiHealth.resilience.retryBaseDelayMs} ms / {aiHealth.resilience.retryMaxDelayMs} ms</strong></p>
                  <p>Limiar de falhas: <strong>{aiHealth.resilience.circuitFailureThreshold}</strong></p>
                  <p>Cooldown do circuito: <strong>{Math.round(aiHealth.resilience.circuitCooldownMs / 1000)} s</strong></p>
                </CardBody>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Falhas do provedor e erros recentes</CardTitle>
                </CardHeader>
                <CardBody className="space-y-2 text-xs text-slate-600">
                  <p>
                    429: <strong>{aiHealth.metrics.providerFailures.rateLimited}</strong> · Timeout: <strong>{aiHealth.metrics.providerFailures.timeout}</strong> · Indisponível: <strong>{aiHealth.metrics.providerFailures.unavailable}</strong> · Outros: <strong>{aiHealth.metrics.providerFailures.other}</strong>
                  </p>
                  {aiHealth.metrics.recentErrors.length === 0 ? (
                    <p className="text-slate-500">Nenhum erro recente registrado.</p>
                  ) : (
                    <ul className="space-y-1">
                      {aiHealth.metrics.recentErrors.slice(0, 6).map((err, idx) => (
                        <li key={`${err.createdAt}-${idx}`} className="flex flex-wrap items-center gap-1.5">
                          <Clock size={11} aria-hidden />
                          <span>{formatDateTime(err.createdAt)}</span>
                          <span className="font-medium text-slate-800">{err.errorCode ?? err.status}</span>
                          <span>· {err.agentDomain}</span>
                          {err.endpoint ? <span>· {err.endpoint}</span> : null}
                          <span>· {err.durationMs} ms</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>
            </div>
          </div>
        )
      ) : null}

      {/* ABA: AUDITORIA (SOMENTE GESTORES) */}
      {tab === "auditoria" && canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Trilha imutável de auditoria ({auditLogs.length})</CardTitle>
          </CardHeader>
          <CardBody>
            {auditLogs.length === 0 ? (
              <EmptyState title="Nenhum evento registrado" description="Todas as decisões, aprovações, rejeições e execuções são gravadas aqui com correlationId." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Data</th>
                      <th className="py-2 pr-3">Ação</th>
                      <th className="py-2 pr-3">Resultado</th>
                      <th className="py-2 pr-3">Agente / Operação</th>
                      <th className="py-2 pr-3">Política</th>
                      <th className="py-2">Correlação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 whitespace-nowrap text-slate-600">{formatDateTime(log.createdAt)}</td>
                        <td className="py-2 pr-3 font-medium text-slate-900">{log.action}</td>
                        <td className="py-2 pr-3">
                          <Badge tone={log.outcome === "SUCCESS" || log.outcome === "COMPLETED" || log.outcome === "APPROVED" ? "success" : log.outcome === "FAILED" || log.outcome === "REJECTED" || log.outcome === "FORBIDDEN" ? "danger" : "brand"}>
                            {log.outcome}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3 text-slate-600">
                          {log.agentId ?? "—"} {log.operationId ? `/ ${log.operationId}` : ""}
                          {log.errorMessage ? <p className="text-red-600">{log.errorMessage}</p> : null}
                        </td>
                        <td className="py-2 pr-3 text-slate-500">v{log.policyVersion}</td>
                        <td className="py-2 font-mono text-[11px] text-slate-500">{log.correlationId.slice(0, 12)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
