import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, Clock3, Phone, UserRound } from "lucide-react";
import { requireModule, canManage } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatCurrency, formatDate, formatTime, toDateKey } from "@/lib/format";
import { appointmentStatusLabel, appointmentStatusTone } from "@/lib/labels";
import { AppointmentForm } from "../appointment-form";
import { AppointmentStatusActions } from "../appointment-status-actions";
import { updateAppointmentAction, updateAppointmentStatusAction } from "../actions";

export const metadata: Metadata = { title: "Agendamento" };

export default async function AppointmentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ salvo?: string }>;
}) {
  const session = await requireModule("AGENDA");
  const { id } = await params;
  const { salvo } = await searchParams;
  const companyId = session.membership.companyId;

  const appointment = await db.appointment.findFirst({
    where: { id, companyId },
    include: { customer: true, service: true, employee: { select: { name: true, id: true } } },
  });

  if (!appointment) notFound();

  const [customers, services, memberships] = await Promise.all([
    db.customer.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
    db.service.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true, durationMin: true, priceCents: true } }),
    db.membership.findMany({
      where: { companyId, active: true },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 500,
    }),
  ]);

  const editable =
    canManage(session) ||
    appointment.createdById === session.user.id ||
    appointment.employeeId === session.user.id;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title={appointment.customer.name}
        description={appointment.service?.name ?? appointment.title}
        breadcrumb={[
          { href: "/agenda", label: "Agenda" },
          { href: `/agenda/${appointment.id}`, label: "Agendamento" },
        ]}
        actions={<Badge tone={appointmentStatusTone[appointment.status]}>{appointmentStatusLabel[appointment.status]}</Badge>}
      />

      {salvo ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Agendamento atualizado.
        </div>
      ) : null}

      <Card>
        <CardBody className="grid gap-4 sm:grid-cols-3">
          <div className="flex items-start gap-2.5">
            <CalendarDays size={15} className="mt-0.5 text-muted" aria-hidden />
            <div>
              <p className="text-[10.5px] uppercase tracking-wide text-muted">Data</p>
              <p className="text-[13px] font-medium text-ink">{formatDate(appointment.startsAt)}</p>
              <p className="text-[11.5px] text-muted">
                {formatTime(appointment.startsAt)} – {formatTime(appointment.endsAt)}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <UserRound size={15} className="mt-0.5 text-muted" aria-hidden />
            <div>
              <p className="text-[10.5px] uppercase tracking-wide text-muted">Responsável</p>
              <p className="text-[13px] font-medium text-ink">{appointment.employee?.name ?? "Não definido"}</p>
              <p className="text-[11.5px] text-muted">{formatCurrency(appointment.priceCents)}</p>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            <Phone size={15} className="mt-0.5 text-muted" aria-hidden />
            <div>
              <p className="text-[10.5px] uppercase tracking-wide text-muted">Contato</p>
              <p className="text-[13px] font-medium text-ink">{appointment.customer.phone || "Sem telefone"}</p>
              <Link href={`/clientes/${appointment.customerId}`} className="text-[11.5px] font-medium text-brand hover:text-brand-strong">
                Ver histórico
              </Link>
            </div>
          </div>
        </CardBody>
        {appointment.notes ? (
          <div className="border-t border-line px-5 py-3">
            <p className="text-[10.5px] uppercase tracking-wide text-muted">Observações</p>
            <p className="mt-0.5 whitespace-pre-line text-[12.5px] text-slate-700">{appointment.notes}</p>
          </div>
        ) : null}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Atualizar status</CardTitle>
          <span className="text-[11.5px] text-muted">Ações registradas na auditoria</span>
        </CardHeader>
        <CardBody>
          <AppointmentStatusActions
            id={appointment.id}
            current={appointment.status}
            isManager={canManage(session)}
            action={updateAppointmentStatusAction}
          />
          <p className="mt-2 flex items-center gap-1.5 text-[10.5px] text-muted">
            <Clock3 size={11} aria-hidden />
            Concluir atualiza o último atendimento do cliente. Registrar falta mantém o histórico para análise.
          </p>
        </CardBody>
      </Card>

      {editable ? (
        <Card>
          <CardHeader>
            <CardTitle>Editar agendamento</CardTitle>
          </CardHeader>
          <CardBody>
            <AppointmentForm
              action={updateAppointmentAction}
              customers={customers}
              services={services}
              employees={memberships.map((membership) => ({ id: membership.userId, name: membership.user.name }))}
              defaults={{
                id: appointment.id,
                customerId: appointment.customerId,
                serviceId: appointment.serviceId ?? "",
                employeeId: appointment.employeeId ?? "",
                date: toDateKey(appointment.startsAt),
                time: formatTime(appointment.startsAt),
                durationMin: Math.round((appointment.endsAt.getTime() - appointment.startsAt.getTime()) / 60_000),
                priceCents: appointment.priceCents,
                notes: appointment.notes ?? "",
              }}
              submitLabel="Salvar alterações"
            />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
