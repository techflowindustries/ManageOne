import type { Metadata } from "next";
import Link from "next/link";
import { FileText, Plus, Search } from "lucide-react";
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
import { quoteStatusLabel, quoteStatusTone } from "@/lib/labels";
import { parsePage, sanitizeSearch } from "@/lib/pagination";
import type { Prisma, QuoteStatus } from "@prisma/client";

export const metadata: Metadata = { title: "Orçamento" };

type SearchParams = Promise<{ q?: string; status?: string; page?: string; criado?: string }>;

const PAGE_SIZE = 20;
const STATUSES: QuoteStatus[] = ["RASCUNHO", "ENVIADO", "AGUARDANDO", "APROVADO", "RECUSADO", "EXPIRADO"];

export default async function QuotesPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("ORCAMENTOS");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const q = sanitizeSearch(params.q);
  const status = params.status && (STATUSES as string[]).includes(params.status) ? (params.status as QuoteStatus) : undefined;
  const page = parsePage(params.page);
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);
  const now = new Date();
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);

  const where: Prisma.QuoteWhereInput = {
    companyId,
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { customer: { name: { contains: q, mode: "insensitive" } } },
            { items: { some: { description: { contains: q, mode: "insensitive" } } } },
            ...(Number.isFinite(Number(q)) ? [{ number: Number(q) }] : []),
          ],
        }
      : {}),
  };

  const [quotes, total, openCount, approvedMonth, approvedValue, expiring] = await Promise.all([
    db.quote.findMany({
      where,
      include: { customer: { select: { name: true } }, _count: { select: { items: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.quote.count({ where }),
    db.quote.count({ where: { companyId, status: { in: ["RASCUNHO", "ENVIADO", "AGUARDANDO"] } } }),
    db.quote.count({ where: { companyId, status: "APROVADO", decidedAt: { gte: monthStart } } }),
    db.quote.aggregate({ where: { companyId, status: "APROVADO", decidedAt: { gte: monthStart } }, _sum: { totalCents: true } }),
    db.quote.count({
      where: {
        companyId,
        status: { in: ["ENVIADO", "AGUARDANDO"] },
        validUntil: { gte: now, lte: weekAhead },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Orçamento"
        description="Propostas, acompanhamento e aprovação com histórico de status."
        actions={
          <ButtonLink href="/orcamentos/novo" size="sm">
            <Plus size={14} aria-hidden /> Novo orçamento
          </ButtonLink>
        }
      />

      {params.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Orçamento criado com sucesso.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Em aberto" value={String(openCount)} hint="rascunho, enviado ou aguardando" tone="brand" />
        <StatTile label="Aprovados no mês" value={String(approvedMonth)} tone="success" />
        <StatTile label="Valor aprovado" value={formatCurrency(approvedValue._sum.totalCents ?? 0)} hint="no mês corrente" />
        <StatTile label="Vencendo em 7 dias" value={String(expiring)} tone={expiring > 0 ? "warning" : "success"} />
      </div>

      <Card>
        <CardBody className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12px] text-muted">
            Aprovação e recusa ficam restritas a proprietário ou administrador.
          </p>
          <FilterForm className="gap-1.5">
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Cliente, item ou número"
                aria-label="Buscar orçamentos"
                className="h-8 w-52 rounded-md border border-line bg-white pl-8 pr-2 text-[12px] text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none"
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
                  {quoteStatusLabel[value]}
                </option>
              ))}
            </select>
          </FilterForm>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Orçamentos</CardTitle>
          <span className="text-[11.5px] text-muted">{total} registro(s)</span>
        </CardHeader>

        {quotes.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={q || status ? "Nenhum orçamento encontrado" : "Crie seu primeiro orçamento"}
            description={
              q || status
                ? "Ajuste a busca ou remova o filtro de status."
                : "Monte a proposta com itens, desconto e validade, e acompanhe a resposta do cliente."
            }
            action={<ButtonLink href="/orcamentos/novo" size="sm">Novo orçamento</ButtonLink>}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Número</TH>
                  <TH>Cliente</TH>
                  <TH>Itens</TH>
                  <TH>Validade</TH>
                  <TH>Total</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {quotes.map((quote) => {
                  const overdue =
                    (quote.status === "ENVIADO" || quote.status === "AGUARDANDO") &&
                    quote.validUntil !== null &&
                    quote.validUntil < now;
                  return (
                    <TR key={quote.id}>
                      <TD>
                        <Link href={`/orcamentos/${quote.id}`} className="font-medium text-ink hover:text-brand">
                          #{String(quote.number).padStart(4, "0")}
                        </Link>
                        <p className="mt-0.5 text-[11px] text-muted">{formatDate(quote.createdAt)}</p>
                      </TD>
                      <TD>{quote.customer.name}</TD>
                      <TD className="text-muted">{quote._count.items}</TD>
                      <TD className="whitespace-nowrap text-muted">{quote.validUntil ? formatDate(quote.validUntil) : "—"}</TD>
                      <TD className="whitespace-nowrap tabular-nums">{formatCurrency(quote.totalCents)}</TD>
                      <TD>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={quoteStatusTone[quote.status]}>{quoteStatusLabel[quote.status]}</Badge>
                          {overdue ? <Badge tone="danger">Vencido</Badge> : null}
                        </div>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} basePath="/orcamentos" params={{ q, status: params.status }} />
          </>
        )}
      </Card>
    </div>
  );
}
