import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarClock, Pencil, UserRound } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { priorityLabel, priorityTone, workOrderStatusLabel, workOrderStatusTone } from "@/lib/labels";
import { WorkOrderStatusActions } from "../work-order-status-actions";

export const metadata: Metadata = { title: "Ordem de serviço" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ criado?: string; salvo?: string }>;

export default async function WorkOrderDetailPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const session = await requireModule("ORDENS");
  const { id } = await params;
  const query = await searchParams;
  const companyId = session.membership.companyId;

  const order = await db.workOrder.findFirst({
    where: { id, companyId },
    include: {
      customer: true,
      assignee: { select: { name: true } },
      createdBy: { select: { name: true } },
    },
  });
  if (!order) notFound();

  const manager = isManager(session.membership.role);
  const editable = order.status !== "CONCLUIDA" && order.status !== "CANCELADA";
  const late =
    order.dueAt !== null &&
    order.dueAt < new Date() &&
    (order.status === "ABERTA" || order.status === "EM_ANDAMENTO" || order.status === "AGUARDANDO");

  return (
    <div className="space-y-4">
      <PageHeader
        title={`OS #${String(order.number).padStart(4, "0")}`}
        description={`${order.customer.name} · aberta em ${formatDate(order.openedAt)} por ${order.createdBy.name}`}
        breadcrumb={[
          { href: "/ordens", label: "Ordens de Serviço" },
          { href: `/ordens/${order.id}`, label: `#${String(order.number).padStart(4, "0")}` },
        ]}
        actions={
          <>
            <Link
              href="/ordens"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted hover:text-ink"
            >
              <ArrowLeft size={14} aria-hidden /> Voltar
            </Link>
            {editable ? (
              <ButtonLink href={`/ordens/${order.id}/editar`} size="sm" variant="outline">
                <Pencil size={14} aria-hidden /> Editar
              </ButtonLink>
            ) : null}
          </>
        }
      />

      {query.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Ordem de serviço aberta com sucesso.
        </div>
      ) : null}
      {query.salvo ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Ordem atualizada.
        </div>
      ) : null}
      {late ? (
        <div className="rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-2.5 text-[12.5px] text-[#8d231b]">
          Prazo vencido em {formatDate(order.dueAt)}. Atualize o status ou combine um novo prazo com o cliente.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Serviço</CardTitle>
              <div className="flex items-center gap-1.5">
                <Badge tone={priorityTone[order.priority]}>{priorityLabel[order.priority]}</Badge>
                <Badge tone={workOrderStatusTone[order.status]}>{workOrderStatusLabel[order.status]}</Badge>
              </div>
            </CardHeader>
            <CardBody>
              <p className="whitespace-pre-line text-[13.5px] leading-relaxed text-slate-700">{order.description}</p>
            </CardBody>
          </Card>

          {order.notes ? (
            <Card>
              <CardHeader>
                <CardTitle>Observações internas</CardTitle>
              </CardHeader>
              <CardBody>
                <p className="whitespace-pre-line text-[13px] leading-relaxed text-slate-700">{order.notes}</p>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
            </CardHeader>
            <CardBody>
              <WorkOrderStatusActions orderId={order.id} status={order.status} canManage={manager} />
            </CardBody>
          </Card>
        </div>

        <div className="space-y-3">
          <Card>
            <CardHeader>
              <CardTitle>Detalhes</CardTitle>
            </CardHeader>
            <CardBody className="space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted">
                  <CalendarClock size={13} aria-hidden /> Prazo
                </span>
                <span className={late ? "font-medium text-danger" : "text-ink"}>
                  {order.dueAt ? formatDate(order.dueAt) : "Sem prazo"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted">
                  <UserRound size={13} aria-hidden /> Responsável
                </span>
                <span className="text-ink">{order.assignee?.name ?? "Não atribuído"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Valor</span>
                <span className="font-semibold tabular-nums text-ink">{formatCurrency(order.valueCents)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Concluída em</span>
                <span className="text-ink">{order.completedAt ? formatDateTime(order.completedAt) : "—"}</span>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Cliente</CardTitle>
            </CardHeader>
            <CardBody className="space-y-1.5 text-[12.5px]">
              <Link href={`/clientes/${order.customer.id}`} className="font-medium text-ink hover:text-brand">
                {order.customer.name}
              </Link>
              <p className="text-muted">{order.customer.phone ?? "Telefone não informado"}</p>
              <p className="break-all text-muted">{order.customer.email ?? "E-mail não informado"}</p>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
