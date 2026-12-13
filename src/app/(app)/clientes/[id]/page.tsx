import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, ClipboardList, FileText, Mail, MessageSquare, Pencil, Phone, Plus } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatCurrency, formatDate, formatDateTime, relativeTime } from "@/lib/format";
import {
  appointmentStatusLabel,
  appointmentStatusTone,
  quoteStatusLabel,
  quoteStatusTone,
  workOrderStatusLabel,
  workOrderStatusTone,
} from "@/lib/labels";
import { registerContactAction, toggleMarketingAction } from "../actions";

export const metadata: Metadata = { title: "Cliente" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ criado?: string; salvo?: string }>;

export default async function CustomerDetailPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const session = await requireModule("CLIENTES");
  const { id } = await params;
  const query = await searchParams;
  const companyId = session.membership.companyId;

  const customer = await db.customer.findFirst({
    where: { id, companyId },
    include: {
      appointments: { orderBy: { startsAt: "desc" }, take: 6, include: { service: { select: { name: true } } } },
      quotes: { orderBy: { createdAt: "desc" }, take: 5 },
      workOrders: { orderBy: { openedAt: "desc" }, take: 5 },
      _count: { select: { appointments: true, quotes: true, workOrders: true } },
    },
  });

  if (!customer) notFound();

  const spent = await db.appointment.aggregate({
    where: { companyId, customerId: id, status: "CONCLUIDO" },
    _sum: { priceCents: true },
    _count: { _all: true },
  });

  const approvedQuotes = await db.quote.aggregate({
    where: { companyId, customerId: id, status: "APROVADO" },
    _sum: { totalCents: true },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={customer.name}
        description={`Cliente desde ${formatDate(customer.createdAt)} · ${customer._count.appointments} agendamento(s) · ${customer._count.quotes} orçamento(s)`}
        breadcrumb={[
          { href: "/clientes", label: "RetornoPro" },
          { href: `/clientes/${customer.id}`, label: customer.name },
        ]}
        actions={
          <>
            <ButtonLink href={`/clientes/${customer.id}/editar`} size="sm" variant="outline">
              <Pencil size={14} aria-hidden /> Editar
            </ButtonLink>
            <ButtonLink href={`/agenda/novo?customer=${customer.id}`} size="sm">
              <Plus size={14} aria-hidden /> Agendar
            </ButtonLink>
          </>
        }
      />

      {query.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Cliente cadastrado com sucesso.
        </div>
      ) : null}
      {query.salvo ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Dados atualizados.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Contato</CardTitle>
            {customer.marketingOptIn ? <Badge tone="success">Contato autorizado</Badge> : <Badge tone="neutral">Sem opt-in</Badge>}
          </CardHeader>
          <CardBody className="space-y-3">
            <div className="flex items-start gap-2.5">
              <Phone size={15} className="mt-0.5 text-muted" aria-hidden />
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Telefone</p>
                <p className="text-[13px] text-ink">{customer.phone ?? "Não informado"}</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Mail size={15} className="mt-0.5 text-muted" aria-hidden />
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">E-mail</p>
                <p className="break-all text-[13px] text-ink">{customer.email ?? "Não informado"}</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <MessageSquare size={15} className="mt-0.5 text-muted" aria-hidden />
              <div>
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Último contato</p>
                <p className="text-[13px] text-ink">
                  {customer.lastInteractionAt ? relativeTime(customer.lastInteractionAt) : "Nenhum registro"}
                </p>
              </div>
            </div>

            {customer.notes ? (
              <div className="rounded-lg bg-surface px-3 py-2.5">
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Observações</p>
                <p className="mt-1 whitespace-pre-line text-[12.5px] leading-relaxed text-slate-700">{customer.notes}</p>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              <form action={registerContactAction}>
                <input type="hidden" name="id" value={customer.id} />
                <button type="submit" className="rounded-md bg-ink px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-navy">
                  Registrar contato agora
                </button>
              </form>
              <form action={toggleMarketingAction}>
                <input type="hidden" name="id" value={customer.id} />
                <button type="submit" className="rounded-md border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-slate-600 hover:bg-surface">
                  {customer.marketingOptIn ? "Revogar opt-in" : "Registrar opt-in"}
                </button>
              </form>
            </div>
          </CardBody>
        </Card>

        <div className="space-y-3 lg:col-span-2">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Faturamento concluído</p>
              <p className="mt-1.5 text-[19px] font-semibold tabular-nums text-ink">{formatCurrency(spent._sum.priceCents ?? 0)}</p>
              <p className="mt-1 text-[10.5px] text-muted">{spent._count._all} atendimento(s)</p>
            </Card>
            <Card className="p-4">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Orçamentos aprovados</p>
              <p className="mt-1.5 text-[19px] font-semibold tabular-nums text-ink">{formatCurrency(approvedQuotes._sum.totalCents ?? 0)}</p>
              <p className="mt-1 text-[10.5px] text-muted">soma dos aprovados</p>
            </Card>
            <Card className="p-4">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Ordens de serviço</p>
              <p className="mt-1.5 text-[19px] font-semibold tabular-nums text-ink">{customer._count.workOrders}</p>
              <p className="mt-1 text-[10.5px] text-muted">registradas</p>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarDays size={15} className="text-muted" aria-hidden /> Agendamentos recentes
              </CardTitle>
              <Link href={`/agenda?q=${encodeURIComponent(customer.name)}`} className="text-[11.5px] font-medium text-brand hover:text-brand-strong">
                Ver na agenda
              </Link>
            </CardHeader>
            <CardBody className="space-y-2">
              {customer.appointments.length === 0 ? (
                <p className="text-[12.5px] text-muted">Nenhum agendamento registrado.</p>
              ) : (
                customer.appointments.map((appointment) => (
                  <Link
                    key={appointment.id}
                    href={`/agenda/${appointment.id}`}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2 hover:bg-surface/60"
                  >
                    <span className="text-[12.5px] font-medium text-ink">
                      {formatDateTime(appointment.startsAt)}
                    </span>
                    <span className="text-[12px] text-muted">{appointment.service?.name ?? appointment.title}</span>
                    <span className="ml-auto flex items-center gap-2">
                      <span className="text-[11.5px] tabular-nums text-muted">{formatCurrency(appointment.priceCents)}</span>
                      <Badge tone={appointmentStatusTone[appointment.status]}>{appointmentStatusLabel[appointment.status]}</Badge>
                    </span>
                  </Link>
                ))
              )}
            </CardBody>
          </Card>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText size={15} className="text-muted" aria-hidden /> Orçamentos
            </CardTitle>
            <Link href={`/orcamentos/novo?customer=${customer.id}`} className="text-[11.5px] font-medium text-brand hover:text-brand-strong">
              Novo orçamento
            </Link>
          </CardHeader>
          <CardBody className="space-y-2">
            {customer.quotes.length === 0 ? (
              <p className="text-[12.5px] text-muted">Nenhum orçamento para este cliente.</p>
            ) : (
              customer.quotes.map((quote) => (
                <Link
                  key={quote.id}
                  href={`/orcamentos/${quote.id}`}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2 hover:bg-surface/60"
                >
                  <span className="text-[12.5px] font-medium text-ink">#{String(quote.number).padStart(4, "0")}</span>
                  <span className="text-[11.5px] text-muted">{formatDate(quote.createdAt)}</span>
                  <span className="ml-auto flex items-center gap-2">
                    <span className="text-[11.5px] tabular-nums">{formatCurrency(quote.totalCents)}</span>
                    <Badge tone={quoteStatusTone[quote.status]}>{quoteStatusLabel[quote.status]}</Badge>
                  </span>
                </Link>
              ))
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList size={15} className="text-muted" aria-hidden /> Ordens de serviço
            </CardTitle>
            <Link href={`/ordens/nova?customer=${customer.id}`} className="text-[11.5px] font-medium text-brand hover:text-brand-strong">
              Nova ordem
            </Link>
          </CardHeader>
          <CardBody className="space-y-2">
            {customer.workOrders.length === 0 ? (
              <p className="text-[12.5px] text-muted">Nenhuma ordem de serviço para este cliente.</p>
            ) : (
              customer.workOrders.map((order) => (
                <Link
                  key={order.id}
                  href={`/ordens/${order.id}`}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2 hover:bg-surface/60"
                >
                  <span className="text-[12.5px] font-medium text-ink">OS #{String(order.number).padStart(4, "0")}</span>
                  <span className="truncate text-[11.5px] text-muted">{order.description}</span>
                  <span className="ml-auto">
                    <Badge tone={workOrderStatusTone[order.status]}>{workOrderStatusLabel[order.status]}</Badge>
                  </span>
                </Link>
              ))
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
