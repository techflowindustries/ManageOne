import type { Metadata } from "next";
import Link from "next/link";
import { BellRing, CalendarClock, Check, Clock, RotateCcw, X } from "lucide-react";
import { requireActiveSubscription } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { formatDate, monthKey, relativeTime, toDateKey } from "@/lib/format";
import { priorityLabel, priorityTone } from "@/lib/labels";
import { cancelReminderAction, completeReminderAction, reopenReminderAction, snoozeReminderAction } from "./actions";
import { ReminderForm } from "./reminder-form";
import type { ReminderStatus, ReminderType } from "@prisma/client";

export const metadata: Metadata = { title: "Lembretes" };

type SearchParams = Promise<{ status?: string; tipo?: string; page?: string }>;

const REMINDER_TYPES: ReminderType[] = ["AGENDAMENTO", "ORCAMENTO", "CLIENTE", "ESTOQUE", "ORDEM", "ASSINATURA", "TAREFA", "GERAL"];

const typeLabel: Record<ReminderType, string> = {
  AGENDAMENTO: "Agendamento",
  ORCAMENTO: "Orçamento",
  CLIENTE: "Cliente",
  ESTOQUE: "Estoque",
  ORDEM: "Ordem",
  ASSINATURA: "Assinatura",
  TAREFA: "Tarefa",
  GERAL: "Geral",
};

export default async function RemindersPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireActiveSubscription();
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const status: ReminderStatus = params.status === "concluidos" ? "CONCLUIDO" : params.status === "todos" ? "PENDENTE" : "PENDENTE";
  const showAll = params.status === "todos";
  const today = toDateKey(new Date());
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);
  const now = new Date();

  // Valor fora do enum faria o Prisma lançar erro (500); só aceita os válidos.
  const tipo = params.tipo && (REMINDER_TYPES as string[]).includes(params.tipo) ? (params.tipo as ReminderType) : undefined;

  const where = {
    companyId,
    ...(showAll ? {} : { status }),
    ...(tipo ? { type: tipo } : {}),
  };

  const [reminders, pendingCount, overdueCount, todayCount, doneMonth] = await Promise.all([
    db.reminder.findMany({
      where,
      orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
      take: 100,
    }),
    db.reminder.count({ where: { companyId, status: "PENDENTE" } }),
    db.reminder.count({ where: { companyId, status: "PENDENTE", dueAt: { lt: now } } }),
    db.reminder.count({ where: { companyId, status: "PENDENTE", dueAt: { gte: new Date(`${today}T00:00:00-03:00`), lt: new Date(`${today}T23:59:59-03:00`) } } }),
    db.reminder.count({ where: { companyId, status: "CONCLUIDO", completedAt: { gte: monthStart } } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Lembretes"
        description="Tarefas e avisos da operação, com atrasos destacados."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Pendentes" value={String(pendingCount)} tone="brand" />
        <StatTile label="Atrasados" value={String(overdueCount)} tone={overdueCount > 0 ? "danger" : "success"} />
        <StatTile label="Para hoje" value={String(todayCount)} tone={todayCount > 0 ? "warning" : "neutral"} />
        <StatTile label="Concluídos no mês" value={String(doneMonth)} tone="success" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Novo lembrete</CardTitle>
          </CardHeader>
          <CardBody>
            <ReminderForm />
          </CardBody>
        </Card>

        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardBody className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
              {[
                { key: "", label: "Pendentes" },
                { key: "todos", label: "Todos" },
              ].map((tab) => {
                const active = tab.key === "todos" ? showAll : !showAll;
                return (
                  <Link
                    key={tab.key}
                    href={`/lembretes${tab.key ? `?status=${tab.key}` : ""}`}
                    className={
                      active
                        ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                        : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                    }
                  >
                    {tab.label}
                  </Link>
                );
              })}
              <span className="ml-auto text-[11px] text-muted">{reminders.length} registro(s)</span>
            </CardBody>
          </Card>

          {reminders.length === 0 ? (
            <Card>
              <EmptyState
                icon={BellRing}
                title={showAll ? "Nenhum lembrete" : "Tudo em dia"}
                description={
                  showAll
                    ? "Crie lembretes para acompanhar tarefas e prazos da empresa."
                    : "Não há lembretes pendentes. Novos lembretes aparecem aqui automaticamente."
                }
              />
            </Card>
          ) : (
            <div className="space-y-2">
              {reminders.map((reminder) => {
                const overdue = reminder.status === "PENDENTE" && reminder.dueAt !== null && reminder.dueAt < now;
                return (
                  <Card key={reminder.id} className={overdue ? "border-[#f0c4bf]" : undefined}>
                    <CardBody className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[13px] font-semibold text-ink">{reminder.title}</p>
                          <Badge tone={priorityTone[reminder.priority]}>{priorityLabel[reminder.priority]}</Badge>
                          <Badge tone="neutral">{typeLabel[reminder.type]}</Badge>
                          {reminder.status === "CONCLUIDO" ? <Badge tone="success">Concluído</Badge> : null}
                          {reminder.status === "CANCELADO" ? <Badge tone="neutral">Cancelado</Badge> : null}
                        </div>
                        {reminder.description ? (
                          <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted">{reminder.description}</p>
                        ) : null}
                        <p className={`mt-1.5 flex items-center gap-1 text-[11px] ${overdue ? "font-medium text-danger" : "text-muted"}`}>
                          <CalendarClock size={12} aria-hidden />
                          {reminder.dueAt ? (
                            <>
                              {overdue ? "Atrasado · " : ""}
                              {formatDate(reminder.dueAt)} · {relativeTime(reminder.dueAt)}
                            </>
                          ) : (
                            "Sem data definida"
                          )}
                          {reminder.relatedType ? ` · origem: ${reminder.relatedType}` : ""}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {reminder.status === "PENDENTE" ? (
                          <>
                            <form action={snoozeReminderAction}>
                              <input type="hidden" name="id" value={reminder.id} />
                              <button
                                type="submit"
                                className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-surface"
                                title="Adiar um dia"
                              >
                                <Clock size={12} aria-hidden /> +1 dia
                              </button>
                            </form>
                            <form action={completeReminderAction}>
                              <input type="hidden" name="id" value={reminder.id} />
                              <button
                                type="submit"
                                className="inline-flex items-center gap-1 rounded-md bg-success px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#0f7a58]"
                              >
                                <Check size={12} aria-hidden /> Concluir
                              </button>
                            </form>
                            <form action={cancelReminderAction}>
                              <input type="hidden" name="id" value={reminder.id} />
                              <button
                                type="submit"
                                className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface"
                                title="Cancelar lembrete"
                              >
                                <X size={12} aria-hidden />
                              </button>
                            </form>
                          </>
                        ) : reminder.status === "CANCELADO" ? (
                          <form action={reopenReminderAction}>
                            <input type="hidden" name="id" value={reminder.id} />
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-surface"
                            >
                              <RotateCcw size={12} aria-hidden /> Reabrir
                            </button>
                          </form>
                        ) : (
                          <form action={reopenReminderAction}>
                            <input type="hidden" name="id" value={reminder.id} />
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-surface"
                            >
                              <RotateCcw size={12} aria-hidden /> Reabrir
                            </button>
                          </form>
                        )}
                      </div>
                    </CardBody>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
