import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Search, Users } from "lucide-react";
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
import { formatDate, relativeTime } from "@/lib/format";
import { monthKey } from "@/lib/format";
import { parsePage, sanitizeSearch } from "@/lib/pagination";
import { registerContactAction } from "./actions";
import type { Prisma } from "@prisma/client";

export const metadata: Metadata = { title: "Clientes" };

type SearchParams = Promise<{ q?: string; segmento?: string; page?: string; criado?: string }>;

const PAGE_SIZE = 20;
const RETURN_AFTER_DAYS = 30;

export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("CLIENTES");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const q = sanitizeSearch(params.q);
  const segment = params.segmento === "retorno" || params.segmento === "em-dia" ? params.segmento : "todos";
  const page = parsePage(params.page);

  const cutoff = new Date(Date.now() - RETURN_AFTER_DAYS * 86_400_000);
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);

  const baseWhere: Prisma.CustomerWhereInput = {
    companyId,
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { phone: { contains: q } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const where: Prisma.CustomerWhereInput = {
    ...baseWhere,
    ...(segment === "retorno"
      ? { OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: cutoff } }] }
      : segment === "em-dia"
        ? { lastInteractionAt: { gte: cutoff } }
        : {}),
  };

  const [customers, total, totalActive, returnCount, newThisMonth, optInCount] = await Promise.all([
    db.customer.findMany({
      where,
      orderBy: [{ lastInteractionAt: "asc" }, { name: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { _count: { select: { appointments: true, quotes: true, workOrders: true } } },
    }),
    db.customer.count({ where }),
    db.customer.count({ where: { companyId } }),
    db.customer.count({ where: { companyId, OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: cutoff } }] } }),
    db.customer.count({ where: { companyId, createdAt: { gte: monthStart } } }),
    db.customer.count({ where: { companyId, marketingOptIn: true } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Clientes"
        description="Base de clientes, histórico de contato e oportunidades de retorno."
        actions={
          <ButtonLink href="/clientes/novo" size="sm">
            <Plus size={14} aria-hidden /> Novo cliente
          </ButtonLink>
        }
      />

      {params.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Cliente cadastrado com sucesso.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Clientes" value={String(totalActive)} hint="na sua empresa" />
        <StatTile label="Para retornar" value={String(returnCount)} hint={`sem contato há ${RETURN_AFTER_DAYS}+ dias`} tone={returnCount > 0 ? "warning" : "success"} />
        <StatTile label="Novos no mês" value={String(newThisMonth)} tone="brand" />
        <StatTile label="Aceitam contato" value={String(optInCount)} hint="com consentimento registrado" />
      </div>

      <Card>
        <CardBody className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex rounded-lg border border-line p-0.5">
            {[
              { key: "todos", label: "Todos" },
              { key: "retorno", label: "Para retornar" },
              { key: "em-dia", label: "Em dia" },
            ].map((option) => (
              <Link
                key={option.key}
                href={`/clientes?segmento=${option.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={
                  segment === option.key
                    ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                }
              >
                {option.label}
              </Link>
            ))}
          </div>

          <FilterForm className="gap-1.5">
            <input type="hidden" name="segmento" value={segment} />
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Nome, telefone ou e-mail"
                aria-label="Buscar clientes"
                className="h-8 w-56 rounded-md border border-line bg-white pl-8 pr-2 text-[12px] text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none"
              />
            </div>
            <button type="submit" className="h-8 rounded-md border border-line px-2.5 text-[11.5px] font-medium text-slate-600 hover:bg-surface">
              Buscar
            </button>
          </FilterForm>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{segment === "retorno" ? "Clientes para retornar" : "Clientes cadastrados"}</CardTitle>
          <span className="text-[11.5px] text-muted">{total} registro(s)</span>
        </CardHeader>

        {customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={q ? "Nenhum cliente encontrado" : "Sua base começa aqui"}
            description={
              q
                ? "Ajuste a busca ou remova os filtros para ver outros clientes."
                : "Cadastre o primeiro cliente para vincular agendamentos, orçamentos e ordens."
            }
            action={<ButtonLink href="/clientes/novo" size="sm">Cadastrar cliente</ButtonLink>}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Cliente</TH>
                  <TH>Contato</TH>
                  <TH>Último contato</TH>
                  <TH>Histórico</TH>
                  <TH>Retorno</TH>
                  <TH className="text-right">Ações</TH>
                </TR>
              </THead>
              <TBody>
                {customers.map((customer) => {
                  const needsReturn = !customer.lastInteractionAt || customer.lastInteractionAt < cutoff;
                  return (
                    <TR key={customer.id}>
                      <TD>
                        <Link href={`/clientes/${customer.id}`} className="font-medium text-ink hover:text-brand">
                          {customer.name}
                        </Link>
                        {customer.email ? <p className="mt-0.5 text-[11.5px] text-muted">{customer.email}</p> : null}
                      </TD>
                      <TD className="text-muted">{customer.phone ?? "—"}</TD>
                      <TD className="whitespace-nowrap text-muted">
                        {customer.lastInteractionAt ? relativeTime(customer.lastInteractionAt) : "Nunca"}
                      </TD>
                      <TD className="whitespace-nowrap text-[12px] text-muted">
                        {customer._count.appointments} ag. · {customer._count.quotes} orç.
                      </TD>
                      <TD>
                        {needsReturn ? <Badge tone="warning">Retornar</Badge> : <Badge tone="success">Em dia</Badge>}
                      </TD>
                      <TD>
                        <div className="flex items-center justify-end gap-2">
                          <form action={registerContactAction}>
                            <input type="hidden" name="id" value={customer.id} />
                            <button
                              type="submit"
                              className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-surface"
                            >
                              Registrar contato
                            </button>
                          </form>
                          <Link
                            href={`/clientes/${customer.id}/editar`}
                            className="text-[11.5px] font-medium text-brand hover:text-brand-strong"
                          >
                            Editar
                          </Link>
                        </div>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/clientes" params={{ q, segmento: segment }} />
          </>
        )}
      </Card>

      <p className="text-[11.5px] text-muted">
        Clientes sem interação registrada há mais de {RETURN_AFTER_DAYS} dias aparecem como “Retornar”. Use “Registrar contato”
        após falar com o cliente para manter a fila de retorno confiável. Última atualização da base: {formatDate(new Date())}.
      </p>
    </div>
  );
}
