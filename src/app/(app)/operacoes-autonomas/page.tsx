import type { Metadata } from "next";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { autonomousOperationsEngine } from "@/lib/ai/autonomous";
import { aiContextFromSession } from "@/lib/services/ai";
import { getAiHealthReport } from "@/lib/ai/core/health";
import {
  AutonomousHubClient,
  type SerializedApproval,
  type SerializedAuditLog,
  type SerializedSchedule,
  type SerializedTask,
} from "./autonomous-hub-client";

export const metadata: Metadata = {
  title: "Operações Autônomas",
};

export const dynamic = "force-dynamic";

export default async function AutonomousOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requireModule("IA");
  const companyId = session.membership.companyId;
  const canManage = isManager(session.membership.role);
  const { tab } = await searchParams;

  const [stats, policy, taskPage, approvalPage, schedulePage, auditPage] = await Promise.all([
    autonomousOperationsEngine.getDashboardStats(companyId),
    autonomousOperationsEngine.getCompanyPolicy(companyId),
    autonomousOperationsEngine.listTasks(companyId, { limit: 30 }),
    autonomousOperationsEngine.listApprovals(companyId),
    autonomousOperationsEngine.listSchedules(companyId),
    canManage
      ? autonomousOperationsEngine.listAuditLogs(companyId, { limit: 60 })
      : Promise.resolve({ items: [], pagination: { limit: 60, offset: 0, hasMore: false, nextOffset: null } }),
  ]);
  const rawTasks = taskPage.items;
  const rawApprovals = approvalPage.items;
  const rawSchedules = schedulePage.items;
  const rawAuditLogs = auditPage.items;

  // "Saúde da IA": relatório operacional restrito a gestores (sem segredos).
  const aiHealth = canManage
    ? await getAiHealthReport({ ctx: aiContextFromSession(session), periodDays: 30 }).catch(
        () => null,
      )
    : null;

  const operations = autonomousOperationsEngine.listOperations();

  const tasks: SerializedTask[] = rawTasks.map((t) => {
    const resObj = (t.result ?? {}) as Record<string, unknown>;
    const unsupportedActions = Array.isArray(resObj.unsupportedActions)
      ? resObj.unsupportedActions.filter((x): x is string => typeof x === "string")
      : [];
    return {
      id: t.id,
      correlationId: t.correlationId,
      title: t.title,
      originalRequest: t.originalRequest,
      planSummary: t.planSummary,
      primaryAgentId: t.primaryAgentId,
      status: t.status,
      riskLevel: t.riskLevel,
      source: t.source,
      durationMs: t.durationMs,
      errorMessage: t.errorMessage,
      createdAt: t.createdAt.toISOString(),
      userName: t.user.name,
      unsupportedActions,
      steps: t.steps.map((s) => {
        const sRes = (s.result ?? {}) as Record<string, unknown>;
        return {
          id: s.id,
          stepOrder: s.stepOrder,
          operationId: s.operationId,
          agentId: s.agentId,
          description: s.description,
          status: s.status,
          riskLevel: s.riskLevel,
          requiresApproval: s.requiresApproval,
          attempts: s.attempts,
          summary: typeof sRes.summary === "string" ? sRes.summary : null,
          errorMessage: s.errorMessage,
        };
      }),
    };
  });

  const approvals: SerializedApproval[] = rawApprovals.map((a) => ({
    id: a.id,
    taskId: a.taskId,
    taskTitle: a.task.title,
    operationId: a.operationId,
    operationName: a.operationName,
    agentId: a.agentId,
    reason: a.reason,
    changesSummary: a.changesSummary,
    estimatedImpact: a.estimatedImpact,
    risks: a.risks,
    riskLevel: a.riskLevel,
    status: a.status,
    requestedByName: a.requestedBy.name,
    approverName: a.approver?.name ?? null,
    expiresAt: a.expiresAt.toISOString(),
    createdAt: a.createdAt.toISOString(),
  }));

  const schedules: SerializedSchedule[] = rawSchedules.map((s) => ({
    id: s.id,
    name: s.name,
    requestPrompt: s.requestPrompt,
    agentId: s.agentId,
    frequency: s.frequency,
    enabled: s.enabled,
    nextRunAt: s.nextRunAt ? s.nextRunAt.toISOString() : null,
    lastRunAt: s.lastRunAt ? s.lastRunAt.toISOString() : null,
    lastStatus: s.lastStatus,
    lastError: s.lastError,
    runCount: s.runCount,
    maxRuns: s.maxRuns,
    ownerName: s.user.name,
  }));

  const auditLogs: SerializedAuditLog[] = rawAuditLogs.map((l) => ({
    id: l.id,
    correlationId: l.correlationId,
    action: l.action,
    outcome: l.outcome,
    agentId: l.agentId,
    operationId: l.operationId,
    source: l.source,
    policyVersion: l.policyVersion,
    errorMessage: l.errorMessage,
    createdAt: l.createdAt.toISOString(),
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operações Autônomas"
        description="Planejamento estruturado, execuções reais com aprovação humana, automações recorrentes e trilha auditável para a sua empresa."
        actions={
          <Link
            href="/ia"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-medium text-slate-600 hover:bg-surface"
          >
            <Sparkles size={13} aria-hidden /> Abrir Chat IA
          </Link>
        }
      />

      <AutonomousHubClient
        initialTab={tab}
        canManage={canManage}
        stats={stats}
        policy={policy}
        tasks={tasks}
        approvals={approvals}
        schedules={schedules}
        operations={operations}
        auditLogs={auditLogs}
        aiHealth={aiHealth}
      />
    </div>
  );
}
