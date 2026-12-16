import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, Package, Pencil, SlidersHorizontal } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { formatCurrency, formatDateTime, formatQuantity, relativeTime } from "@/lib/format";
import { StockMovementForm } from "../stock-movement-form";
import { createStockMovementAction, toggleProductAction } from "../actions";
import type { StockMovementType } from "@prisma/client";

export const metadata: Metadata = { title: "Produto" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ criado?: string; salvo?: string }>;

const movementLabel: Record<StockMovementType, string> = {
  ENTRADA: "Entrada",
  SAIDA: "Saída",
  AJUSTE: "Ajuste",
};

export default async function ProductDetailPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const session = await requireModule("ESTOQUE");
  const { id } = await params;
  const query = await searchParams;
  const companyId = session.membership.companyId;
  const manager = isManager(session.membership.role);

  const [product, settings] = await Promise.all([
    db.product.findFirst({
      where: { id, companyId },
      include: {
        category: { select: { name: true } },
        movements: {
          include: { user: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
          take: 40,
        },
      },
    }),
    db.companySettings.findUnique({ where: { companyId }, select: { allowNegativeStock: true } }),
  ]);

  if (!product) notFound();

  const low = product.minStock > 0 && product.quantity <= product.minStock;

  return (
    <div className="space-y-4">
      <PageHeader
        title={product.name}
        description={[product.code, product.category?.name, product.supplier ? `Fornecedor: ${product.supplier}` : null]
          .filter(Boolean)
          .join(" · ")}
        breadcrumb={[
          { href: "/estoque", label: "Estoque" },
          { href: `/estoque/${product.id}`, label: product.name },
        ]}
        actions={
          manager ? (
            <>
              <ButtonLink href={`/estoque/${product.id}/editar`} size="sm" variant="outline">
                <Pencil size={14} aria-hidden /> Editar
              </ButtonLink>
              <form action={toggleProductAction}>
                <input type="hidden" name="id" value={product.id} />
                <button
                  type="submit"
                  className="inline-flex h-8 items-center rounded-lg border border-line bg-white px-3 text-[13px] font-medium text-slate-600 hover:bg-surface"
                >
                  {product.active ? "Inativar" : "Reativar"}
                </button>
              </form>
            </>
          ) : null
        }
      />

      {query.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Produto cadastrado com sucesso.
        </div>
      ) : null}
      {query.salvo ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Produto atualizado.
        </div>
      ) : null}
      {!product.active ? (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12.5px] text-muted">
          Este produto está inativo e não recebe alertas de estoque.
        </div>
      ) : null}
      {low ? (
        <div className="rounded-lg border border-[#f5e3c6] bg-warning-soft px-3.5 py-2.5 text-[12.5px] text-[#7a4807]">
          Saldo de {product.quantity} unidade(s) no ou abaixo do mínimo ({product.minStock}). Registre uma entrada ao repor.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Saldo atual</p>
          <p className="mt-1.5 flex items-baseline gap-1.5 text-[22px] font-semibold tabular-nums text-ink">
            {product.quantity}
            <span className="text-[11px] font-medium text-muted">un.</span>
          </p>
          <p className="mt-1 text-[10.5px] text-muted">mínimo {product.minStock}</p>
        </Card>
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Custo unitário</p>
          <p className="mt-1.5 text-[19px] font-semibold tabular-nums text-ink">{formatCurrency(product.costCents)}</p>
          <p className="mt-1 text-[10.5px] text-muted">valor de compra</p>
        </Card>
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Preço de venda</p>
          <p className="mt-1.5 text-[19px] font-semibold tabular-nums text-ink">{formatCurrency(product.priceCents)}</p>
          <p className="mt-1 text-[10.5px] text-muted">
            margem {product.priceCents > 0 ? `${Math.round(((product.priceCents - product.costCents) / product.priceCents) * 100)}%` : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Capital parado</p>
          <p className="mt-1.5 text-[19px] font-semibold tabular-nums text-ink">
            {formatCurrency(Math.max(product.quantity, 0) * product.costCents)}
          </p>
          <p className="mt-1 text-[10.5px] text-muted">saldo × custo</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SlidersHorizontal size={15} className="text-muted" aria-hidden /> Movimentar
            </CardTitle>
          </CardHeader>
          <CardBody>
            <StockMovementForm
              action={createStockMovementAction}
              productId={product.id}
              currentQuantity={product.quantity}
              minStock={product.minStock}
              allowNegativeStock={settings?.allowNegativeStock ?? false}
              manager={manager}
            />
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Package size={15} className="text-muted" aria-hidden /> Histórico de movimentações
            </CardTitle>
            <span className="text-[11.5px] text-muted">{product.movements.length} registro(s)</span>
          </CardHeader>
          <Table className="min-w-0">
            <THead>
              <TR>
                <TH>Quando</TH>
                <TH>Tipo</TH>
                <TH className="text-right">Qtd.</TH>
                <TH className="text-right">Saldo</TH>
                <TH>Motivo</TH>
                <TH>Por</TH>
              </TR>
            </THead>
            <TBody>
              {product.movements.length === 0 ? (
                <TableEmpty colSpan={6}>Nenhuma movimentação registrada.</TableEmpty>
              ) : (
                product.movements.map((movement) => (
                  <TR key={movement.id}>
                    <TD className="whitespace-nowrap text-[12px] text-muted" title={formatDateTime(movement.createdAt)}>
                      {relativeTime(movement.createdAt)}
                    </TD>
                    <TD>
                      <Badge tone={movement.type === "ENTRADA" ? "success" : movement.type === "SAIDA" ? "danger" : "brand"}>
                        {movement.type === "ENTRADA" ? (
                          <ArrowDownLeft size={11} aria-hidden />
                        ) : movement.type === "SAIDA" ? (
                          <ArrowUpRight size={11} aria-hidden />
                        ) : null}
                        {movementLabel[movement.type]}
                      </Badge>
                    </TD>
                    <TD className="text-right tabular-nums">{formatQuantity(movement.quantity)}</TD>
                    <TD className="text-right text-[12px] tabular-nums text-muted">
                      {movement.previousQuantity} → {movement.newQuantity}
                    </TD>
                    <TD className="max-w-56 truncate text-[12px] text-muted" title={movement.reason}>
                      {movement.reason}
                    </TD>
                    <TD className="whitespace-nowrap text-[12px] text-muted">{movement.user.name}</TD>
                  </TR>
                ))
              )}
            </TBody>
          </Table>
        </Card>
      </div>

      {product.description ? (
        <Card>
          <CardHeader>
            <CardTitle>Descrição</CardTitle>
          </CardHeader>
          <CardBody>
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-slate-700">{product.description}</p>
          </CardBody>
        </Card>
      ) : null}

      <p className="text-[11.5px] text-muted">
        Precisa repor?{" "}
        <Link href="/estoque?status=baixo" className="font-medium text-brand hover:text-brand-strong">
          Veja todos os produtos abaixo do mínimo
        </Link>
        .
      </p>
    </div>
  );
}
