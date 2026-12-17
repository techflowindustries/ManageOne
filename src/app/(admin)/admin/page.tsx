import type { Metadata } from "next";
import Link from "next/link";
import { Building2, CreditCard, Search, Users, Wallet } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { FilterForm } from "@/components/ui/filter-form";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";
import { formatCurrency, formatDate, relativeTime } from "@/lib/format";
import { subscriptionStatusLabel, subscriptionStatusTone } from "@/lib/labels";
import { parsePage } from "@/lib/pagination";
import type { Prisma, SubscriptionStatus } from "@prisma/client";

export const metadata: Metadata = { title: "Empresas" };

const ADMIN_PAGE_SIZE = 25;

type SearchParams = Promise<{ q?: string; status?: string; page?: string }>;

export default async function AdminHomePage({ searchParams }: { searchParams: SearchParams }) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 100) ?? "";
  const status = params.status ?? "";
  const page = parsePage(params.page);
  const SUBSCRIPTION_STATUSES: SubscriptionStatus[] = ["AGUARDANDO_PAGAMENTO", "ATIVA", "VENCIDA", "SUSPENSA", "CANCELADA"];
  // Valor fora do enum faria o Prisma lançar erro (500); só aceita os válidos.
  const validStatus = (SUBSCRIPTION_STATUSES as string[]).includes(status) ? (status as SubscriptionStatus) : null;

  const baseWhere: Prisma.CompanyWhereInput = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { memberships: { some: { user: { email: { contains: q, mode: "insensitive" } } } } },
          { memberships: { some: { user: { name: { contains: q, mode: "insensitive" } } } } },
        ],
      }
    : {};

  const where: Prisma.CompanyWhereInput = {
    ...baseWhere,
    ...(status === "sem"
      ? { subscription: null }
      : validStatus
        ? { subscription: { status: validStatus } }
        : {}),
  };

  const now = new Date();
  const [companies, totalCompanies, activeCount, pendingCount, usersCount, activeRevenue, pendingPayments] = await Promise.all([
    db.company.findMany({
      where,
      include: {
        subscription: true,
        memberships: {
          where: { role: "PROPRIETARIO" },
          include: { user: { select: { name: true, email: true } } },
          take: 1,
        },
        _count: {
          select: {
            memberships: true,
            customers: true,
            appointments: true,
            quotes: true,
            products: true,
            workOrders: true,
            payments: { where: { status: "PENDENTE" } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * ADMIN_PAGE_SIZE,
      take: ADMIN_PAGE_SIZE,
    }),
    db.company.count({ where }),
    db.subscription.count({ where: { status: "ATIVA", currentPeriodEnd: { gt: now } } }),
    db.payment.count({ where: { status: "PENDENTE" } }),
    db.user.count(),
    db.subscription.aggregate({ where: { status: "ATIVA", currentPeriodEnd: { gt: now } }, _sum: { amountCents: true } }),
    db.payment.findMany({
      where: { status: "PENDENTE" },
      include: { company: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
      take: 10,
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Empresas"
        description="Visão global das contas, assinaturas e pagamentos em processamento no Mercado Pago."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Empresas" value={String(totalCompanies)} icon={<Building2 size={15} />} />
        <StatTile label="Assinaturas ativas" value={String(activeCount)} tone="success" icon={<CreditCard size={15} />} />
        <StatTile label="Receita recorrente" value={formatCurrency(activeRevenue._sum.amountCents ?? 0)} hint="assinaturas ativas" icon={<Wallet size={15} />} />
        <StatTile label="Pagamentos pendentes" value={String(pendingCount)} tone={pendingCount > 0 ? "warning" : "success"} />
      </div>

      {pendingPayments.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Aguardando confirmação do Mercado Pago</CardTitle>
            <span className="text-[11.5px] text-muted">{pendingCount} pagamento(s) pendente(s)</span>
          </CardHeader>
          <Table className="min-w-0">
            <THead>
              <TR>
                <TH>Empresa</TH>
                <TH>Valor</TH>
                <TH>Referência</TH>
                <TH>Criado</TH>
                <TH className="text-right">Ação</TH>
              </TR>
            </THead>
            <TBody>
              {pendingPayments.map((payment) => (
                <TR key={payment.id}>
                  <TD>{payment.company.name}</TD>
                  <TD className="tabular-nums">{formatCurrency(payment.amountCents)}</TD>
                  <TD className="text-[12px] text-muted">{payment.reference ?? "—"}</TD>
                  <TD className="text-[12px] text-muted">{relativeTime(payment.createdAt)}</TD>
                  <TD className="text-right">
                    <Link
                      href={`/admin/empresas/${payment.company.id}`}
                      className="text-[11.5px] font-medium text-brand hover:text-brand-strong"
                    >
                      Ver detalhes
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      ) : null}

      <Card>
        <CardBody className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-1.5 text-[12px] text-muted">
            <Users size={13} aria-hidden /> {usersCount} usuário(s) na plataforma
          </p>
          <FilterForm className="gap-1.5">
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Empresa, dono ou e-mail"
                aria-label="Buscar empresas"
                className="h-8 w-56 rounded-md border border-line bg-white pl-8 pr-2 text-[12px] text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none"
              />
            </div>
            <select
              name="status"
              defaultValue={status}
              aria-label="Filtrar por assinatura"
              className="h-8 rounded-md border border-line bg-white px-2 text-[11.5px] text-slate-600"
            >
              <option value="">Todas</option>
              <option value="ATIVA">Ativas</option>
              <option value="AGUARDANDO_PAGAMENTO">Aguardando pagamento</option>
              <option value="VENCIDA">Vencidas</option>
              <option value="SUSPENSA">Suspensas</option>
              <option value="CANCELADA">Canceladas</option>
              <option value="sem">Sem assinatura</option>
            </select>
          </FilterForm>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Contas cadastradas</CardTitle>
          <span className="text-[11.5px] text-muted">
            {companies.length} exibida(s) de {totalCompanies}
          </span>
        </CardHeader>
        {companies.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="Nenhuma empresa encontrada"
            description="Ajuste a busca ou o filtro de assinatura."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Empresa</TH>
                <TH>Responsável</TH>
                <TH>Cadastro</TH>
                <TH>Assinatura</TH>
                <TH>Uso</TH>
                <TH className="text-right">Ações</TH>
              </TR>
            </THead>
            <TBody>
              {companies.map((company) => {
                const sub = company.subscription;
                const expired = sub?.status === "ATIVA" && (!sub.currentPeriodEnd || sub.currentPeriodEnd < now);
                return (
                  <TR key={company.id}>
                    <TD>
                      <Link href={`/admin/empresas/${company.id}`} className="font-medium text-ink hover:text-brand">
                        {company.name}
                      </Link>
                      <p className="mt-0.5 text-[11px] text-muted">{company.businessType}</p>
                    </TD>
                    <TD className="text-[12px] text-muted">
                      {company.memberships[0]?.user.name ?? "—"}
                      <br />
                      <span className="text-[11px]">{company.memberships[0]?.user.email ?? ""}</span>
                    </TD>
                    <TD className="whitespace-nowrap text-[12px] text-muted">{formatDate(company.createdAt)}</TD>
                    <TD>
                      {sub ? (
                        <div className="space-y-1">
                          <Badge tone={expired ? "danger" : subscriptionStatusTone[sub.status]}>
                            {expired ? "Vencida" : subscriptionStatusLabel[sub.status]}
                          </Badge>
                          <p className="text-[11px] text-muted">
                            até {sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd) : "—"}
                          </p>
                        </div>
                      ) : (
                        <Badge tone="neutral">Sem assinatura</Badge>
                      )}
                      {company._count.payments > 0 ? (
                        <p className="mt-1 text-[11px] font-medium text-warning">{company._count.payments} pagamento(s) pendente(s)</p>
                      ) : null}
                    </TD>
                    <TD className="text-[11px] text-muted">
                      {company._count.memberships} usuário(s)
                      <br />
                      {company._count.customers} clientes · {company._count.appointments} ag.
                    </TD>
                    <TD className="text-right">
                      <Link
                        href={`/admin/empresas/${company.id}`}
                        className="text-[11.5px] font-medium text-brand hover:text-brand-strong"
                      >
                        Gerenciar
                      </Link>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
        <Pagination
          page={page}
          pageSize={ADMIN_PAGE_SIZE}
          total={totalCompanies}
          basePath="/admin"
          params={{ q: q || undefined, status: status || undefined }}
        />
      </Card>

      <p className="text-[11.5px] leading-relaxed text-muted">
        A ativação acontece automaticamente quando o Mercado Pago confirma o pagamento via Pix ou
        cartão. Não há confirmação manual de pagamentos.
      </p>
    </div>
  );
}
