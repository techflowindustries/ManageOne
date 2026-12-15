import type { Metadata } from "next";
import Link from "next/link";
import { Boxes, Package, Plus, Search, Tags } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { FilterForm } from "@/components/ui/filter-form";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";
import { formatCurrency, monthKey } from "@/lib/format";
import { parsePage, sanitizeSearch } from "@/lib/pagination";
import type { Prisma } from "@prisma/client";

export const metadata: Metadata = { title: "Estoque" };

type SearchParams = Promise<{ q?: string; status?: string; categoria?: string; page?: string; criado?: string }>;

const PAGE_SIZE = 20;

export default async function StockPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("ESTOQUE");
  const manager = isManager(session.membership.role);
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const q = sanitizeSearch(params.q);
  const status = params.status === "baixo" || params.status === "zerado" || params.status === "inativos" ? params.status : "ativos";
  const categoryId = params.categoria?.trim().slice(0, 100) ?? "";
  const page = parsePage(params.page);
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);

  const where: Prisma.ProductWhereInput = {
    companyId,
    ...(status === "inativos" ? { active: false } : { active: true }),
    ...(categoryId ? { categoryId } : {}),
    ...(status === "baixo" ? { minStock: { gt: 0 }, quantity: { lte: db.product.fields.minStock } } : {}),
    ...(status === "zerado" ? { quantity: { lte: 0 } } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
            { supplier: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [products, total, activeCount, lowCount, zeroCount, movementsMonth, categories, valueRows] = await Promise.all([
    db.product.findMany({
      where,
      include: { category: { select: { name: true } } },
      orderBy: [{ quantity: "asc" }, { name: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.product.count({ where }),
    db.product.count({ where: { companyId, active: true } }),
    db.product.count({ where: { companyId, active: true, minStock: { gt: 0 }, quantity: { lte: db.product.fields.minStock } } }),
    db.product.count({ where: { companyId, active: true, quantity: { lte: 0 } } }),
    db.stockMovement.count({ where: { companyId, createdAt: { gte: monthStart } } }),
    db.category.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
    db.$queryRaw<{ total: bigint | null }[]>`
      SELECT COALESCE(SUM(quantity * "costCents"), 0)::bigint AS total
      FROM "Product"
      WHERE "companyId" = ${companyId} AND active = true
    `,
  ]);

  const stockValue = Number(valueRows[0]?.total ?? 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Estoque"
        description="Produtos, saldos e alertas de reposição com histórico de movimentações."
        actions={
          manager ? (
            <>
              <ButtonLink href="/estoque/categorias" size="sm" variant="outline">
                <Tags size={14} aria-hidden /> Categorias
              </ButtonLink>
              <ButtonLink href="/estoque/novo" size="sm">
                <Plus size={14} aria-hidden /> Novo produto
              </ButtonLink>
            </>
          ) : null
        }
      />

      {params.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Produto cadastrado com sucesso.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Produtos ativos" value={String(activeCount)} hint={`${movementsMonth} movimentação(ões) no mês`} />
        <StatTile label="Abaixo do mínimo" value={String(lowCount)} tone={lowCount > 0 ? "warning" : "success"} />
        <StatTile label="Sem saldo" value={String(zeroCount)} tone={zeroCount > 0 ? "danger" : "success"} />
        <StatTile label="Capital em estoque" value={formatCurrency(stockValue)} hint="custo × saldo dos ativos" />
      </div>

      <Card>
        <CardBody className="flex flex-col gap-2.5 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex rounded-lg border border-line p-0.5">
            {[
              { key: "ativos", label: "Ativos" },
              { key: "baixo", label: "Estoque baixo" },
              { key: "zerado", label: "Zerados" },
              { key: "inativos", label: "Inativos" },
            ].map((option) => (
              <Link
                key={option.key}
                href={`/estoque?status=${option.key}${categoryId ? `&categoria=${categoryId}` : ""}`}
                className={
                  status === option.key
                    ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                }
              >
                {option.label}
              </Link>
            ))}
          </div>

          <FilterForm className="gap-1.5">
            <input type="hidden" name="status" value={status} />
            <select
              name="categoria"
              defaultValue={categoryId}
              aria-label="Filtrar por categoria"
              className="h-8 rounded-md border border-line bg-white px-2 text-[11.5px] text-slate-600"
            >
              <option value="">Todas as categorias</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Nome, código ou fornecedor"
                aria-label="Buscar produtos"
                className="h-8 w-56 rounded-md border border-line bg-white pl-8 pr-2 text-[12px] text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none"
              />
            </div>
          </FilterForm>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{status === "baixo" ? "Produtos abaixo do mínimo" : status === "zerado" ? "Produtos sem saldo" : "Produtos"}</CardTitle>
          <span className="text-[11.5px] text-muted">{total} registro(s)</span>
        </CardHeader>

        {products.length === 0 ? (
          <EmptyState
            icon={Package}
            title={q || categoryId || status !== "ativos" ? "Nenhum produto encontrado" : "Cadastre seu primeiro produto"}
            description={
              q || categoryId || status !== "ativos"
                ? "Ajuste os filtros para ver outros itens."
                : "Defina saldo mínimo para receber alertas automáticos quando precisar repor."
            }
            action={manager ? <ButtonLink href="/estoque/novo" size="sm">Novo produto</ButtonLink> : undefined}
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Produto</TH>
                  <TH>Categoria</TH>
                  <TH className="text-right">Saldo</TH>
                  <TH className="text-right">Mínimo</TH>
                  <TH className="text-right">Custo</TH>
                  <TH className="text-right">Venda</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {products.map((product) => {
                  const low = product.minStock > 0 && product.quantity <= product.minStock;
                  return (
                    <TR key={product.id}>
                      <TD>
                        <Link href={`/estoque/${product.id}`} className="font-medium text-ink hover:text-brand">
                          {product.name}
                        </Link>
                        {product.code ? <p className="mt-0.5 text-[11px] text-muted">{product.code}</p> : null}
                      </TD>
                      <TD className="text-muted">{product.category?.name ?? "—"}</TD>
                      <TD className="text-right font-medium tabular-nums">{product.quantity}</TD>
                      <TD className="text-right tabular-nums text-muted">{product.minStock}</TD>
                      <TD className="text-right tabular-nums text-muted">{formatCurrency(product.costCents)}</TD>
                      <TD className="text-right tabular-nums">{formatCurrency(product.priceCents)}</TD>
                      <TD>
                        {!product.active ? (
                          <Badge tone="neutral">Inativo</Badge>
                        ) : product.quantity <= 0 ? (
                          <Badge tone="danger">Sem saldo</Badge>
                        ) : low ? (
                          <Badge tone="warning">Repor</Badge>
                        ) : (
                          <Badge tone="success">OK</Badge>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/estoque"
              params={{ q, status, categoria: categoryId }}
            />
          </>
        )}
      </Card>

      <p className="text-[11.5px] text-muted">
        <Boxes size={12} className="mr-1 inline" aria-hidden />
        O capital em estoque considera o custo unitário dos produtos ativos. Alertas de mínimo respeitam a configuração
        “alertas de estoque baixo” da empresa.
      </p>
    </div>
  );
}
