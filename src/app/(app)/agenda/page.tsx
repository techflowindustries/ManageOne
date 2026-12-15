import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, ListChecks, Plus, Settings2 } from "lucide-react";
import { requireModule, canManage } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { FilterForm } from "@/components/ui/filter-form";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";
import {
  addDaysKey,
  formatDateKey,
  isValidDateKey,
  monthMatrix,
  monthRangeKeys,
  parseDateKey,
  shiftMonthKey,
  startOfWeekKey,
  todayKey,
  weekDays,
} from "@/lib/calendar";
import { formatCurrency, formatDateShort, formatTime, zonedDateTimeToUtc } from "@/lib/format";
import { appointmentStatusLabel, appointmentStatusTone } from "@/lib/labels";
import { parsePage, sanitizeSearch } from "@/lib/pagination";
import { cn } from "@/lib/cn";
import type { AppointmentStatus, Prisma } from "@prisma/client";

export const metadata: Metadata = { title: "Agenda" };

type SearchParams = Promise<{
  view?: string;
  date?: string;
  status?: string;
  q?: string;
  page?: string;
  criado?: string;
  erro?: string;
}>;

const VALID_STATUS = ["AGENDADO", "CONFIRMADO", "CONCLUIDO", "CANCELADO", "NAO_COMPARECEU"] as const;
const PAGE_SIZE = 20;

function rangeFor(view: string, dateKey: string): { start: Date; end: Date; label: string } {
  if (view === "mes") {
    const { start, end } = monthRangeKeys(dateKey);
    return {
      start: zonedDateTimeToUtc(start, "00:00"),
      end: zonedDateTimeToUtc(addDaysKey(end, 1), "00:00"),
      label: new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", month: "long", year: "numeric" }).format(parseDateKey(dateKey)),
    };
  }
  if (view === "semana") {
    const days = weekDays(dateKey);
    const start = days[0]!;
    const end = addDaysKey(days[6]!, 1);
    return {
      start: zonedDateTimeToUtc(start, "00:00"),
      end: zonedDateTimeToUtc(end, "00:00"),
      label: `${formatDateShort(zonedDateTimeToUtc(start, "12:00"))} – ${formatDateShort(zonedDateTimeToUtc(days[6]!, "12:00"))}`,
    };
  }
  return {
    start: zonedDateTimeToUtc(dateKey, "00:00"),
    end: zonedDateTimeToUtc(addDaysKey(dateKey, 1), "00:00"),
    label: new Intl.DateTimeFormat("pt-BR", {
      timeZone: "UTC",
      weekday: "long",
      day: "2-digit",
      month: "long",
    }).format(parseDateKey(dateKey)),
  };
}

export default async function AgendaPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("AGENDA");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const manager = canManage(session);

  const view = params.view === "semana" || params.view === "mes" || params.view === "lista" ? params.view : "dia";
  const dateKey = isValidDateKey(params.date) ? params.date : todayKey();
  const status = params.status && (VALID_STATUS as readonly string[]).includes(params.status) ? (params.status as AppointmentStatus) : undefined;
  const q = sanitizeSearch(params.q);
  const page = parsePage(params.page);

  const where: Prisma.AppointmentWhereInput = {
    companyId,
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { customer: { name: { contains: q, mode: "insensitive" } } },
            { title: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const { start, end, label } = rangeFor(view === "lista" ? "mes" : view, dateKey);

  const [appointments, total, counts, employees, servicesCount] = await Promise.all([
    view === "lista"
      ? db.appointment.findMany({
          where,
          include: { customer: true, service: true, employee: { select: { name: true } } },
          orderBy: { startsAt: "desc" },
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
        })
      : db.appointment.findMany({
          where: { ...where, startsAt: { gte: start, lt: end } },
          include: { customer: true, service: true, employee: { select: { name: true } } },
          orderBy: { startsAt: "asc" },
          take: 400,
        }),
    view === "lista" ? db.appointment.count({ where }) : Promise.resolve(0),
    db.appointment.groupBy({
      by: ["status"],
      where: { companyId, startsAt: { gte: start, lt: end } },
      _count: { _all: true },
    }),
    db.membership.findMany({
      where: { companyId, active: true },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 500,
    }),
    db.service.count({ where: { companyId, active: true } }),
  ]);

  const countByStatus = Object.fromEntries(counts.map((row) => [row.status, row._count._all])) as Record<string, number>;
  const dayTotals = {
    total: counts.reduce((sum, row) => sum + row._count._all, 0),
    confirmed: countByStatus.CONFIRMADO ?? 0,
    noShow: countByStatus.NAO_COMPARECEU ?? 0,
    done: countByStatus.CONCLUIDO ?? 0,
  };

  const baseParams = { view, date: dateKey, status: params.status, q: params.q };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Agenda"
        description="Agenda, confirmação e histórico de faltas da sua empresa."
        actions={
          <>
            <ButtonLink href="/agenda/servicos" size="sm" variant="outline">
              <Settings2 size={14} aria-hidden /> Serviços
            </ButtonLink>
            <ButtonLink href="/agenda/novo" size="sm">
              <Plus size={14} aria-hidden /> Novo agendamento
            </ButtonLink>
          </>
        }
      />

      {params.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Agendamento criado com sucesso.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="No período" value={String(dayTotals.total)} hint={label} />
        <StatTile label="Confirmados" value={String(dayTotals.confirmed)} tone="success" />
        <StatTile label="Concluídos" value={String(dayTotals.done)} tone="brand" />
        <StatTile label="Faltas registradas" value={String(dayTotals.noShow)} tone={dayTotals.noShow > 0 ? "danger" : "neutral"} />
      </div>

      <Card>
        <CardBody className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1.5">
            <Link
              href={`/agenda?view=${view}&date=${prevKey(view, dateKey)}`}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-line text-slate-600 hover:bg-surface"
              aria-label="Período anterior"
            >
              <ChevronLeft size={15} aria-hidden />
            </Link>
            <Link
              href={`/agenda?view=${view}&date=${nextKey(view, dateKey)}`}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-line text-slate-600 hover:bg-surface"
              aria-label="Próximo período"
            >
              <ChevronRight size={15} aria-hidden />
            </Link>
            <Link
              href="/agenda"
              className="ml-1 rounded-md border border-line px-2.5 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-surface"
            >
              Hoje
            </Link>
            <p className="ml-2 truncate text-[13px] font-medium capitalize text-ink">{label}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-line p-0.5">
              {(["dia", "semana", "mes", "lista"] as const).map((option) => (
                <Link
                  key={option}
                  href={`/agenda?view=${option}&date=${dateKey}`}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11.5px] font-medium capitalize transition-colors",
                    view === option ? "bg-ink text-white" : "text-muted hover:text-ink",
                  )}
                >
                  {option === "mes" ? "mês" : option}
                </Link>
              ))}
            </div>

            <FilterForm className="gap-1.5">
              <input type="hidden" name="view" value={view} />
              <input type="hidden" name="date" value={dateKey} />
              <select
                name="status"
                defaultValue={params.status ?? ""}
                aria-label="Filtrar por status"
                className="h-8 rounded-md border border-line bg-white px-2 text-[11.5px] text-slate-600"
              >
                <option value="">Todos os status</option>
                {VALID_STATUS.map((value) => (
                  <option key={value} value={value}>
                    {appointmentStatusLabel[value]}
                  </option>
                ))}
              </select>
            </FilterForm>
          </div>
        </CardBody>
      </Card>

      {view === "dia" ? (
        <DayView
          appointments={appointments}
          dateKey={dateKey}
          empty={appointments.length === 0}
        />
      ) : view === "semana" ? (
        <WeekView dateKey={dateKey} appointments={appointments} />
      ) : view === "mes" ? (
        <MonthView dateKey={dateKey} appointments={appointments} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Todos os agendamentos</CardTitle>
            <span className="text-[11.5px] text-muted">{total} registro(s)</span>
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Data</TH>
                <TH>Cliente</TH>
                <TH>Serviço</TH>
                <TH>Funcionário</TH>
                <TH>Valor</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {appointments.length === 0 ? (
                <TableEmpty colSpan={6}>Nenhum agendamento encontrado.</TableEmpty>
              ) : (
                appointments.map((appointment) => (
                  <TR key={appointment.id}>
                    <TD className="whitespace-nowrap">
                      <Link href={`/agenda/${appointment.id}`} className="font-medium text-ink hover:text-brand">
                        {formatDateShort(appointment.startsAt)} · {formatTime(appointment.startsAt)}
                      </Link>
                    </TD>
                    <TD>{appointment.customer.name}</TD>
                    <TD className="text-muted">{appointment.service?.name ?? appointment.title}</TD>
                    <TD className="text-muted">{appointment.employee?.name ?? "—"}</TD>
                    <TD className="tabular-nums">{formatCurrency(appointment.priceCents)}</TD>
                    <TD>
                      <Badge tone={appointmentStatusTone[appointment.status]}>{appointmentStatusLabel[appointment.status]}</Badge>
                    </TD>
                  </TR>
                ))
              )}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/agenda" params={baseParams} />
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Card className="p-4">
          <p className="text-[12px] font-semibold text-ink">Serviços cadastrados</p>
          <p className="mt-1 text-[12px] text-muted">
            {servicesCount} serviço(s) ativo(s).{" "}
            <Link href="/agenda/servicos" className="font-medium text-brand hover:text-brand-strong">
              Gerenciar serviços
            </Link>
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[12px] font-semibold text-ink">Equipe</p>
          <p className="mt-1 text-[12px] text-muted">
            {employees.length} pessoa(s) podem receber agendamentos.{" "}
            {manager ? (
              <Link href="/equipe" className="font-medium text-brand hover:text-brand-strong">
                Gerenciar equipe
              </Link>
            ) : null}
          </p>
        </Card>
      </div>
    </div>
  );
}

function prevKey(view: string, dateKey: string): string {
  if (view === "mes") return shiftMonthKey(dateKey, -1);
  if (view === "semana") return addDaysKey(dateKey, -7);
  return addDaysKey(dateKey, -1);
}

function nextKey(view: string, dateKey: string): string {
  if (view === "mes") return shiftMonthKey(dateKey, 1);
  if (view === "semana") return addDaysKey(dateKey, 7);
  return addDaysKey(dateKey, 1);
}

type AppointmentRow = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  priceCents: number;
  customer: { name: string };
  service: { name: string } | null;
  employee: { name: string } | null;
};

function DayView({ appointments, dateKey, empty }: { appointments: AppointmentRow[]; dateKey: string; empty: boolean }) {
  const slots: string[] = [];
  for (let minutes = 8 * 60; minutes < 18 * 60; minutes += 30) {
    slots.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <CalendarDays size={16} className="text-muted" aria-hidden />
          <CardTitle>
            {new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "2-digit", month: "long", weekday: "long" }).format(parseDateKey(dateKey))}
          </CardTitle>
        </div>
        <span className="text-[11.5px] text-muted">{appointments.length} atendimento(s)</span>
      </CardHeader>

      {empty ? (
        <EmptyState
          icon={CalendarDays}
          title="Nenhum agendamento neste dia"
          description="Crie um agendamento para ocupar a agenda ou navegue para outro dia."
          action={<ButtonLink href="/agenda/novo" size="sm">Novo agendamento</ButtonLink>}
        />
      ) : (
        <div className="divide-y divide-line">
          {slots.map((slot) => {
            const start = zonedDateTimeToUtc(dateKey, slot);
            const end = new Date(start.getTime() + 30 * 60_000);
            const items = appointments.filter(
              (appointment) => appointment.startsAt < end && appointment.endsAt > start,
            );
            if (items.length === 0) {
              return (
                <div key={slot} className="flex items-center gap-3 px-4 py-[5px]">
                  <span className="w-10 shrink-0 text-[10.5px] tabular-nums text-[#b3bfd0]">{slot}</span>
                  <span className="h-px flex-1 bg-[#f2f5f9]" aria-hidden />
                  <span className="text-[9.5px] text-[#c3cddb]">livre</span>
                </div>
              );
            }
            return (
              <div key={slot} className="flex items-start gap-3 bg-[#fbfcfe] px-4 py-2">
                <span className="w-10 shrink-0 pt-1 text-[10.5px] font-medium tabular-nums text-muted">{slot}</span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  {items.map((appointment) => (
                    <Link
                      key={appointment.id}
                      href={`/agenda/${appointment.id}`}
                      className={cn(
                        "block rounded-md border-l-2 bg-white px-3 py-2 shadow-[0_1px_2px_rgba(11,27,51,0.05)] transition-colors hover:bg-white/70",
                        appointment.status === "CONFIRMADO"
                          ? "border-success"
                          : appointment.status === "NAO_COMPARECEU"
                            ? "border-danger"
                            : appointment.status === "CONCLUIDO"
                              ? "border-brand"
                              : "border-[#c3cddb]",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] font-medium text-ink">{appointment.customer.name}</span>
                        <span className="text-[10.5px] text-muted">
                          {formatTime(appointment.startsAt)}–{formatTime(appointment.endsAt)}
                        </span>
                        <Badge tone={appointmentStatusTone[appointment.status]} className="ml-auto">
                          {appointmentStatusLabel[appointment.status]}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted">
                        {appointment.service?.name ?? appointment.title}
                        {appointment.employee ? ` · ${appointment.employee.name}` : ""} ·{" "}
                        {formatCurrency(appointment.priceCents)}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function WeekView({ dateKey, appointments }: { dateKey: string; appointments: AppointmentRow[] }) {
  const days = weekDays(dateKey);

  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      {days.map((day) => {
        const items = appointments.filter((appointment) => formatDateKey(appointment.startsAt) === day);
        const isToday = day === todayKey();
        return (
          <Card key={day} className={cn("flex min-h-40 flex-col", isToday && "border-brand/40 ring-1 ring-brand/10")}>
            <Link
              href={`/agenda?view=dia&date=${day}`}
              className="flex items-center justify-between border-b border-line px-3 py-2 hover:bg-surface/60"
            >
              <div>
                <p className="text-[9.5px] font-medium uppercase tracking-wide text-muted">
                  {new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" }).format(parseDateKey(day)).replace(".", "")}
                </p>
                <p className={cn("text-[13px] font-semibold", isToday ? "text-brand" : "text-ink")}>
                  {parseDateKey(day).getUTCDate()}
                </p>
              </div>
              <span className="text-[10px] text-muted">{items.length}</span>
            </Link>

            <div className="flex-1 space-y-1 p-2">
              {items.length === 0 ? (
                <p className="px-1 py-2 text-[10px] text-[#c3cddb]">livre</p>
              ) : (
                items.slice(0, 4).map((appointment) => (
                  <Link
                    key={appointment.id}
                    href={`/agenda/${appointment.id}`}
                    className="block rounded border-l-2 border-brand/40 bg-[#f8fafd] px-2 py-1 hover:bg-surface"
                  >
                    <p className="text-[9.5px] font-medium tabular-nums text-muted">{formatTime(appointment.startsAt)}</p>
                    <p className="truncate text-[10.5px] font-medium text-ink">{appointment.customer.name}</p>
                  </Link>
                ))
              )}
              {items.length > 4 ? (
                <Link href={`/agenda?view=dia&date=${day}`} className="block px-1 text-[9.5px] font-medium text-brand">
                  +{items.length - 4} mais
                </Link>
              ) : null}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function MonthView({ dateKey, appointments }: { dateKey: string; appointments: AppointmentRow[] }) {
  const weeks = monthMatrix(dateKey);
  const currentMonth = parseDateKey(dateKey).getUTCMonth();

  return (
    <Card className="overflow-hidden">
      <div className="grid grid-cols-7 border-b border-line bg-[#fafbfd]">
        {["seg", "ter", "qua", "qui", "sex", "sáb", "dom"].map((label) => (
          <div key={label} className="px-2 py-2 text-center text-[9.5px] font-semibold uppercase tracking-wide text-muted">
            {label}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {weeks.flat().map((day) => {
          const dayAppointments = appointments.filter((appointment) => formatDateKey(appointment.startsAt) === day);
          const inMonth = parseDateKey(day).getUTCMonth() === currentMonth;
          const isToday = day === todayKey();
          return (
            <Link
              key={day}
              href={`/agenda?view=dia&date=${day}`}
              className={cn(
                "min-h-[74px] border-b border-r border-line p-1.5 transition-colors hover:bg-[#fbfcfe]",
                !inMonth && "bg-[#fbfcfe]/60",
              )}
            >
              <span
                className={cn(
                  "inline-flex h-5 w-5 items-center justify-center rounded text-[10.5px]",
                  isToday ? "bg-brand font-semibold text-white" : inMonth ? "text-ink" : "text-[#b3bfd0]",
                )}
              >
                {parseDateKey(day).getUTCDate()}
              </span>
              {dayAppointments.length > 0 ? (
                <div className="mt-1 space-y-0.5">
                  {dayAppointments.slice(0, 2).map((appointment) => (
                    <p key={appointment.id} className="truncate rounded bg-brand-soft px-1 py-0.5 text-[8.5px] text-brand-strong">
                      {formatTime(appointment.startsAt)} {appointment.customer.name}
                    </p>
                  ))}
                  {dayAppointments.length > 2 ? (
                    <p className="text-[8.5px] font-medium text-muted">+{dayAppointments.length - 2}</p>
                  ) : null}
                </div>
              ) : null}
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
