import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, Plus, Search } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { FilterForm } from "@/components/ui/filter-form";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";
import { formatCurrency, formatDate, monthKey } from "@/lib/format";
import { priorityLabel, priorityTone, workOrderStatusLabel, workOrderStatusTone } from "@/lib/labels";
import { parsePage, sanitizeSearch } from "@/lib/pagination";
import type { Prisma, WorkOrderStatus } from "@prisma/client";

export const metadata: Metadata = { title: "Ordens de Serviço" };

type SearchParams = Promise<{ q?: string; status?: string; page?: string; criado?: string }>;

const PAGE_SIZE = 20;
const STATUSES: WorkOrderStatus[] = ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO", "CONCLUIDA", "CANCELADA"];

export default async function WorkOrdersPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("ORDENS");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const q = sanitizeSearch(params.q);
  const status = params.status && (STATUSES as string[]).includes(params.status) ? (params.status as WorkOrderStatus) : undefined;
  const page = parsePage(params.page);
  const now = new Date();
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);

  const where: Prisma.WorkOrderWhereInput = {
    companyId,
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { customer: { name: { contains: q, mode: "insensitive" } } },
            { description: { contains: q, mode: "insensitive" } },
            ...(Number.isFinite(Number(q)) ? [{ number: Number(q) }] : []),
          ],
        }
      : {}),
  };

  const [orders, total, openCount, runningCount, lateCount, doneMonth] = await Promise.all([
    db.workOrder.findMany({
      where,
      include: { customer: { select: { name: true } }, assignee: { select: { name: true } } },
      orderBy: [{ status: "asc" }, { dueAt: "asc" }, { openedAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.workOrder.count({ where }),
    db.workOrder.count({ where: { companyId, status: "ABERTA" } }),
    db.workOrder.count({ where: { companyId, status: "EM_ANDAMENTO" } }),
    db.workOrder.count({
      where: { companyId, status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] }, dueAt: { lt: now } },
    }),
    db.workOrder.count({ where: { companyId, status: "CONCLUIDA", completedAt: { gte: monthStart } } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Ordens de Serviço"
        description="Ordens de serviço com prazo, prioridade, responsável e conclusão."
        actions={
          <ButtonLink href="/ordens/nova" size="sm">
            <Plus size={14} aria-hidden /> Nova ordem
          </ButtonLink>
        }
      />

      {params.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Ordem de serviço aberta com sucesso.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Abertas" value={String(openCount)} tone="brand" />
        <StatTile label="Em andamento" value={String(runningCount)} />
        <StatTile label="Atrasadas" value={String(lateCount)} hint="prazo vencido" tone={lateCount > 0 ? "danger" : "success"} />
        <StatTile label="Concluídas no mês" value={String(doneMonth)} tone="success" />
      </div>

      <Card>
        <CardBody className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12px] text-muted">Ordens atrasadas aparecem com destaque vermelho.</p>
          <FilterForm className="gap-1.5">
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Cliente, descrição ou número"
                aria-label="Buscar ordens"
                className="h-8 w-56 rounded-md border border-line bg-white pl-8 pr-2 text-[12px] text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none"
              />
            </div>
            <select
              name="status"
              defaultValue={params.status ?? ""}
              aria-label="Filtrar por status"
              className="h-8 rounded-md border border-line bg-white px-2 text-[11.5px] text-slate-600"
            >
              <option value="">Todos os status</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {workOrderStatusLabel[value]}
                </option>
              ))}
            </select>
          </FilterForm>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Ordens de serviço</CardTitle>
          <span className="text-[11.5px] text-muted">{total} registro(s)</span>
        </CardHeader>

        {orders.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={q || status ? "Nenhuma ordem encontrada" : "Abra a primeira ordem de serviço"}
            description={
              q || status
                ? "Ajuste a busca ou remova o filtro de status."
                : "Registre o serviço, o prazo e o responsável para acompanhar a execução."
            }
            action={<ButtonLink href="/ordens/nova" size="sm">Nova ordem</ButtonLink>}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>OS</TH>
                  <TH>Cliente</TH>
                  <TH>Responsável</TH>
                  <TH>Prazo</TH>
                  <TH className="text-right">Valor</TH>
                  <TH>Prioridade</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {orders.map((order) => {
                  const late =
                    order.dueAt !== null &&
                    order.dueAt < now &&
                    (order.status === "ABERTA" || order.status === "EM_ANDAMENTO" || order.status === "AGUARDANDO");
                  return (
                    <TR key={order.id}>
                      <TD>
                        <Link href={`/ordens/${order.id}`} className="font-medium text-ink hover:text-brand">
                          #{String(order.number).padStart(4, "0")}
                        </Link>
                        <p className="mt-0.5 max-w-44 truncate text-[11px] text-muted" title={order.description}>
                          {order.description}
                        </p>
                      </TD>
                      <TD>{order.customer.name}</TD>
                      <TD className="text-muted">{order.assignee?.name ?? "—"}</TD>
                      <TD className={late ? "whitespace-nowrap font-medium text-danger" : "whitespace-nowrap text-muted"}>
                        {order.dueAt ? formatDate(order.dueAt) : "Sem prazo"}
                        {late ? <span className="ml-1 text-[10px] font-semibold uppercase">atrasada</span> : null}
                      </TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatCurrency(order.valueCents)}</TD>
                      <TD>
                        <Badge tone={priorityTone[order.priority]}>{priorityLabel[order.priority]}</Badge>
                      </TD>
                      <TD>
                        <Badge tone={workOrderStatusTone[order.status]}>{workOrderStatusLabel[order.status]}</Badge>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/ordens" params={{ q, status: params.status }} />
          </>
        )}
      </Card>
    </div>
  );
}
