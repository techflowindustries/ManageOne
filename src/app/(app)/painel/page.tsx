import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileText,
  Inbox,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
import { requireActiveSubscription, canAccessModule } from "@/lib/auth/session";
import { getDashboardData } from "@/lib/services/dashboard";
import { analyzeCompany } from "@/lib/services/insights";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ButtonLink } from "@/components/ui/button";
import { StatTile } from "@/components/ui/page-header";
import { RevenueBars, HorizontalBars } from "@/components/charts/simple-charts";
import { cn } from "@/lib/cn";
import {
  appointmentStatusLabel,
  appointmentStatusTone,
  priorityLabel,
  priorityTone,
  workOrderStatusLabel,
  workOrderStatusTone,
} from "@/lib/labels";
import { actionLabel, actionTone } from "@/lib/activity";
import { formatCurrency, formatDate, formatDateShort, formatDateTime, formatTime, monthLabel, relativeTime, truncate } from "@/lib/format";

export const metadata: Metadata = { title: "Dashboard" };

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(new Date()),
  );
  if (hour < 12) return "Bom dia";
  if (hour < 18) return "Boa tarde";
  return "Boa noite";
}

export default async function DashboardPage() {
  const session = await requireActiveSubscription();
  const companyId = session.membership.companyId;

  const canAccessFinance = canAccessModule(session.membership, "FINANCEIRO");
  const canAccessCrm = canAccessModule(session.membership, "CRM");

  const [data, analysis, manager] = await Promise.all([
    getDashboardData(companyId, { includeFinance: canAccessFinance, includeCrm: canAccessCrm }),
    analyzeCompany(companyId),
    db.membership.findUnique({
      where: { id: session.membership.id },
      select: { role: true },
    }),
  ]);

  const firstName = session.user.name.split(" ")[0] ?? session.user.name;
  const revenueDelta =
    data.revenue.previous > 0
      ? Math.round(((data.revenue.current - data.revenue.previous) / data.revenue.previous) * 100)
      : null;

  const canCreate = manager?.role !== "FUNCIONARIO";
  // Atalhos e CTAs só aparecem para módulos liberados ao perfil/empresa.
  const canAccessAgenda = canAccessModule(session.membership, "AGENDA");
  const canAccessQuotes = canAccessModule(session.membership, "ORCAMENTOS");
  const canAccessOrders = canAccessModule(session.membership, "ORDENS");
  const statusRows = [
    { label: "Confirmados", value: data.appointmentsLast30.byStatus.CONFIRMADO ?? 0, tone: "brand" as const },
    { label: "Concluídos", value: data.appointmentsLast30.byStatus.CONCLUIDO ?? 0, tone: "success" as const },
    { label: "Agendados", value: data.appointmentsLast30.byStatus.AGENDADO ?? 0, tone: "neutral" as const },
    { label: "Cancelados", value: data.appointmentsLast30.byStatus.CANCELADO ?? 0, tone: "warning" as const },
    { label: "Não compareceu", value: data.appointmentsLast30.byStatus.NAO_COMPARECEU ?? 0, tone: "danger" as const },
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11.5px] font-medium uppercase tracking-[0.12em] text-muted">
            {formatDate(new Date())} · {monthLabel()}
          </p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink sm:text-[24px]">
            {greeting()}, {firstName}.
          </h1>
          <p className="mt-0.5 text-[13px] text-muted">
            Visão da operação de {session.membership.company.name}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canCreate && canAccessAgenda ? (
            <ButtonLink href="/agenda/novo" size="sm">
              <CalendarDays size={14} aria-hidden /> Novo agendamento
            </ButtonLink>
          ) : null}
          {canCreate && canAccessQuotes ? (
            <ButtonLink href="/orcamentos/novo" size="sm" variant="outline">
              <FileText size={14} aria-hidden /> Novo orçamento
            </ButtonLink>
          ) : null}
          {!(canCreate && (canAccessAgenda || canAccessQuotes)) && canAccessAgenda ? (
            <ButtonLink href="/agenda" size="sm" variant="outline">
              Ver agenda
            </ButtonLink>
          ) : null}
        </div>
      </header>

      {data.counts.totalRecords === 0 ? (
        <WelcomeChecklist companyName={session.membership.company.name} canCreate={canCreate} />
      ) : null}

      <section aria-label="Indicadores principais" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Faturamento do mês"
          value={formatCurrency(data.revenue.current)}
          hint="Agendamentos concluídos + orçamentos aprovados + ordens concluídas"
          icon={TrendingUp}
          tone="brand"
          footer={
            revenueDelta === null ? (
              <span className="text-muted">Sem base de comparação no mês anterior</span>
            ) : (
              <span className={cn("inline-flex items-center gap-1", revenueDelta >= 0 ? "text-success" : "text-danger")}>
                {revenueDelta >= 0 ? <TrendingUp size={12} aria-hidden /> : <TrendingDown size={12} aria-hidden />}
                {Math.abs(revenueDelta)}% vs. mês anterior
              </span>
            )
          }
        />

        <KpiCard
          label="Agendamentos hoje"
          value={String((data.todayByStatus.AGENDADO ?? 0) + (data.todayByStatus.CONFIRMADO ?? 0))}
          hint={`${data.todayByStatus.CONFIRMADO ?? 0} confirmado(s) · ${data.todayByStatus.CONCLUIDO ?? 0} concluído(s)`}
          icon={CalendarClock}
          tone="navy"
          footer={
            <Link href="/agenda" className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong">
              Abrir agenda <ArrowRight size={11} aria-hidden />
            </Link>
          }
        />

        <KpiCard
          label="Orçamentos pendentes"
          value={String(data.pendingQuoteCount)}
          hint={`${formatCurrency(data.pendingQuoteTotal)} em propostas`}
          icon={FileText}
          tone="accent"
          footer={
            <Link href="/orcamentos?status=AGUARDANDO" className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong">
              Revisar propostas <ArrowRight size={11} aria-hidden />
            </Link>
          }
        />

        <KpiCard
          label="Estoque em alerta"
          value={String(data.lowStockCount)}
          hint={data.lowStockCount > 0 ? "Produtos no limite ou abaixo do mínimo" : "Nenhum produto abaixo do mínimo"}
          icon={Boxes}
          tone={data.lowStockCount > 0 ? "danger" : "success"}
          footer={
            <Link href="/estoque?status=baixo" className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong">
              Ver estoque <ArrowRight size={11} aria-hidden />
            </Link>
          }
        />
      </section>

      {data.finance || data.crm ? (
        <section aria-label="Gestão empresarial" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.finance ? (
            <>
              <StatTile
                label="A receber (pendente)"
                value={formatCurrency(data.finance.receivableCents)}
                hint="Contas a receber em aberto"
                tone="success"
              />
              <StatTile
                label="A pagar (pendente)"
                value={formatCurrency(data.finance.payableCents)}
                hint="Contas a pagar em aberto"
                tone="warning"
              />
              <StatTile
                label="Contas vencidas"
                value={formatCurrency(data.finance.overdueCents)}
                hint={`${data.finance.overdueCount} conta(s) em atraso`}
                tone={data.finance.overdueCount > 0 ? "danger" : "success"}
              />
            </>
          ) : null}
          {data.crm ? (
            <StatTile
              label="Oportunidades abertas"
              value={String(data.crm.openCount)}
              hint={`${formatCurrency(data.crm.openValueCents)} em negociação`}
              tone="brand"
            />
          ) : null}
        </section>
      ) : null}

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-[1.45fr_1fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Agenda de hoje</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted">
                {data.todayAppointments.length === 0
                  ? "Nenhum atendimento registrado para hoje."
                  : `${data.todayAppointments.length} atendimento(s) no dia`}
              </p>
            </div>
            <Link href="/agenda" className="text-[12px] font-medium text-brand hover:text-brand-strong">
              Ver agenda
            </Link>
          </CardHeader>

          {data.todayAppointments.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="Agenda livre hoje"
              description="Crie um agendamento para organizar o dia e reduzir faltas com confirmação."
              action={
                canCreate && canAccessAgenda ? (
                  <ButtonLink href="/agenda/novo" size="sm">
                    Novo agendamento
                  </ButtonLink>
                ) : null
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {data.todayAppointments.map((appointment) => (
                <li key={appointment.id} className="flex items-center gap-3 px-5 py-3">
                  <div className="w-12 shrink-0">
                    <p className="text-[13px] font-semibold tabular-nums text-ink">{formatTime(appointment.startsAt)}</p>
                    <p className="text-[10px] text-muted">{formatTime(appointment.endsAt)}</p>
                  </div>
                  <span
                    className={cn(
                      "h-8 w-0.5 shrink-0 rounded-full",
                      appointment.status === "CONFIRMADO"
                        ? "bg-success"
                        : appointment.status === "NAO_COMPARECEU"
                          ? "bg-danger"
                          : "bg-brand/50",
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{appointment.customer.name}</p>
                    <p className="truncate text-[11px] text-muted">
                      {appointment.service?.name ?? appointment.title}
                      {appointment.employee ? ` · ${appointment.employee.name}` : ""}
                    </p>
                  </div>
                  <div className="hidden text-right sm:block">
                    <p className="text-[12px] font-medium tabular-nums text-ink">{formatCurrency(appointment.priceCents)}</p>
                  </div>
                  <Badge tone={appointmentStatusTone[appointment.status]}>{appointmentStatusLabel[appointment.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="border-[#f0dfd3]">
          <CardHeader className="border-[#f5e6da] bg-[#fdf8f4]">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-accent/15 text-accent">
                <Sparkles size={13} aria-hidden />
              </span>
              <div>
                <CardTitle>Análise automática</CardTitle>
                <p className="text-[10.5px] text-muted">Regras sobre os dados registrados · {formatTime(analysis.generatedAt)}</p>
              </div>
            </div>
          </CardHeader>

          <CardBody className="space-y-3">
            {analysis.insights.length === 0 ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[#c9ecdd] bg-success-soft px-3 py-3">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-success" aria-hidden />
                <div>
                  <p className="text-[12.5px] font-medium text-[#0a5c40]">Nada crítico no momento.</p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#0a5c40]/80">
                    Nenhuma ordem atrasada, estoque abaixo do mínimo ou orçamento parado foi identificado.
                  </p>
                </div>
              </div>
            ) : (
              analysis.insights.slice(0, 3).map((insight) => (
                <Link
                  key={insight.id}
                  href={insight.href}
                  className="block rounded-lg border border-line bg-white p-3 transition-colors hover:border-[#d5deea] hover:bg-[#fbfcfe]"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={cn(
                        "mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full",
                        insight.severity === "critical"
                          ? "bg-danger"
                          : insight.severity === "warning"
                            ? "bg-warning"
                            : "bg-brand",
                      )}
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-medium leading-snug text-ink">{insight.title}</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{insight.description}</p>
                    </div>
                    <ArrowUpRight size={13} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                  </div>
                </Link>
              ))
            )}

            <div className="flex items-center justify-between border-t border-line pt-3">
              <p className="text-[10.5px] text-muted">
                {analysis.insights.length} ponto(s) de atenção identificado(s)
              </p>
              <Link href="/ia" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-brand hover:text-brand-strong">
                Abrir ManageOne IA <ArrowRight size={11} aria-hidden />
              </Link>
            </div>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-[1.45fr_1fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Faturamento registrado</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted">Últimos 6 meses · valores efetivamente concluídos</p>
            </div>
            <Badge tone="neutral">BRL</Badge>
          </CardHeader>
          <CardBody>
            <RevenueBars data={data.monthlyRevenue} />
            <p className="mt-3 text-[10.5px] leading-relaxed text-muted">
              Soma de agendamentos concluídos, orçamentos aprovados e ordens concluídas no mês.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Agendamentos · últimos 30 dias</CardTitle>
            <span className="text-[11.5px] text-muted">{data.appointmentsLast30.total} no total</span>
          </CardHeader>
          <CardBody>
            {data.appointmentsLast30.total === 0 ? (
              <EmptyState icon={CalendarDays} title="Sem agendamentos no período" description="Os status aparecem aqui conforme os atendimentos forem registrados." />
            ) : (
              <HorizontalBars data={statusRows} />
            )}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Ordens de serviço em aberto</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted">
                {data.openOrders.length} listada(s)
                {data.overdueOrdersCount > 0 ? ` · ${data.overdueOrdersCount} atrasada(s)` : ""}
              </p>
            </div>
            {canAccessOrders ? (
              <Link href="/ordens" className="text-[12px] font-medium text-brand hover:text-brand-strong">
                Ver todas
              </Link>
            ) : null}
          </CardHeader>

          {data.openOrders.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="Nenhuma ordem em aberto"
              description="Ordens abertas, em andamento ou aguardando aparecem aqui."
              action={canAccessOrders ? <ButtonLink href="/ordens/nova" size="sm" variant="outline">Nova ordem</ButtonLink> : null}
            />
          ) : (
            <ul className="divide-y divide-line">
              {data.openOrders.map((order) => {
                const overdue = order.dueAt && order.dueAt.getTime() < Date.now();
                return (
                  <li key={order.id}>
                    <Link href={`/ordens/${order.id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-[#fbfcfe]">
                      <span className="w-14 shrink-0 font-mono text-[10.5px] text-muted">#{String(order.number).padStart(4, "0")}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium text-ink">{truncate(order.description, 46)}</p>
                        <p className="truncate text-[10.5px] text-muted">
                          {order.customer.name}
                          {order.assignee ? ` · ${order.assignee.name}` : ""}
                        </p>
                      </div>
                      <div className="hidden text-right sm:block">
                        <p className={cn("text-[10.5px]", overdue ? "font-medium text-danger" : "text-muted")}>
                          {order.dueAt ? `Prazo ${formatDateShort(order.dueAt)}` : "Sem prazo"}
                        </p>
                        <Badge tone={priorityTone[order.priority]} className="mt-0.5">
                          {priorityLabel[order.priority]}
                        </Badge>
                      </div>
                      <Badge tone={workOrderStatusTone[order.status]}>{workOrderStatusLabel[order.status]}</Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Clientes para retorno</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted">Sem atendimento nos últimos 30 dias</p>
            </div>
            <Link href="/clientes?segmento=retorno" className="text-[12px] font-medium text-brand hover:text-brand-strong">
              Ver clientes
            </Link>
          </CardHeader>

          {data.customersToReturn.length === 0 ? (
            <EmptyState icon={Users} title="Nenhum cliente pendente" description="Quando um cliente ficar 30 dias sem atendimento, ele aparece aqui." />
          ) : (
            <ul className="divide-y divide-line">
              {data.customersToReturn.map((customer) => (
                <li key={customer.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[10px] font-semibold text-brand-strong">
                    {customer.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-ink">{customer.name}</p>
                    <p className="text-[10.5px] text-muted">
                      {customer.lastInteractionAt ? `Último contato ${relativeTime(customer.lastInteractionAt)}` : "Sem registro de contato"}
                    </p>
                  </div>
                  <span className="text-[10.5px] text-muted">{customer._count.appointments} atend.</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Atividades recentes</CardTitle>
            <span className="text-[11.5px] text-muted">Registro de auditoria</span>
          </CardHeader>
          {data.recentActivity.length === 0 ? (
            <EmptyState icon={Clock3} title="Nenhuma atividade registrada" description="As ações importantes da equipe ficam registradas aqui." />
          ) : (
            <ul className="divide-y divide-line">
              {data.recentActivity.map((entry) => (
                <li key={entry.id} className="flex items-start gap-3 px-5 py-2.5">
                  <span
                    className={cn(
                      "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                      actionTone(entry.action) === "success"
                        ? "bg-success"
                        : actionTone(entry.action) === "danger"
                          ? "bg-danger"
                          : actionTone(entry.action) === "warning"
                            ? "bg-warning"
                            : "bg-brand/60",
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] leading-snug text-slate-700">
                      <span className="font-medium text-ink">{entry.actor?.name ?? "Sistema"}</span>{" "}
                      {actionLabel(entry.action)}
                    </p>
                  </div>
                  <span className="shrink-0 text-[10px] text-muted">{relativeTime(entry.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Lembretes</CardTitle>
            <Link href="/lembretes" className="text-[12px] font-medium text-brand hover:text-brand-strong">
              Abrir central
            </Link>
          </CardHeader>
          {data.reminders.length === 0 ? (
            <EmptyState icon={Inbox} title="Nenhum lembrete pendente" description="Crie lembretes ou gere alertas automáticos a partir da análise." />
          ) : (
            <ul className="divide-y divide-line">
              {data.reminders.map((reminder) => (
                <li key={reminder.id} className="flex items-start gap-2.5 px-5 py-2.5">
                  <span
                    className={cn(
                      "mt-0.5 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase",
                      reminder.priority === "URGENTE" || reminder.priority === "ALTA"
                        ? "bg-accent-soft text-accent"
                        : "bg-surface text-muted",
                    )}
                  >
                    {priorityLabel[reminder.priority]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-ink">{reminder.title}</p>
                    <p className="text-[10.5px] text-muted">
                      {reminder.dueAt ? `Para ${formatDateTime(reminder.dueAt)}` : "Sem prazo definido"}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
  footer,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof CalendarDays;
  tone: "brand" | "navy" | "accent" | "danger" | "success";
  footer?: React.ReactNode;
}) {
  const toneClasses = {
    brand: "bg-brand-soft text-brand-strong",
    navy: "bg-[#eef2f8] text-navy",
    accent: "bg-accent-soft text-accent",
    danger: "bg-danger-soft text-danger",
    success: "bg-success-soft text-success",
  }[tone];

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">{label}</p>
        <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md", toneClasses)}>
          <Icon size={14} strokeWidth={1.9} aria-hidden />
        </span>
      </div>
      <p className="mt-2 text-[24px] font-semibold leading-none tracking-tight tabular-nums text-ink">{value}</p>
      <p className="mt-1.5 text-[11px] leading-snug text-muted">{hint}</p>
      {footer ? <div className="mt-2.5 border-t border-line pt-2 text-[10.5px]">{footer}</div> : null}
    </Card>
  );
}

function WelcomeChecklist({ companyName, canCreate }: { companyName: string; canCreate: boolean }) {
  const steps = [
    { done: true, label: "Conta criada e empresa cadastrada" },
    { done: false, label: "Cadastrar primeiro cliente", href: "/clientes/novo" },
    { done: false, label: "Cadastrar serviços oferecidos", href: "/agenda/servicos" },
    { done: false, label: "Criar primeiro agendamento", href: "/agenda/novo" },
    { done: false, label: "Adicionar produtos ao estoque", href: "/estoque/novo" },
  ];

  return (
    <Card className="overflow-hidden border-brand/20">
      <div className="grid gap-4 bg-brand-soft/50 p-5 sm:grid-cols-[1.2fr_1fr] sm:items-center">
        <div>
          <Badge tone="brand">Primeiros passos</Badge>
          <h2 className="mt-2 text-[16px] font-semibold text-ink">Vamos colocar {companyName} no sistema</h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Ainda não há registros de operação. Comece pelos passos abaixo — o dashboard passa a mostrar
            dados reais assim que você cadastrar.
          </p>
        </div>
        <div className="rounded-lg border border-line bg-white p-3">
          <ul className="space-y-1.5">
            {steps.map((step) => (
              <li key={step.label} className="flex items-center gap-2 text-[12px]">
                <CheckCircle2 size={13} className={step.done ? "text-success" : "text-[#d3dbe7]"} aria-hidden />
                {step.href && canCreate ? (
                  <Link href={step.href} className="text-slate-700 hover:text-brand">
                    {step.label}
                  </Link>
                ) : (
                  <span className={step.done ? "text-slate-600" : "text-slate-500"}>{step.label}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}
