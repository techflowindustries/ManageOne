import type { Metadata } from "next";
import { PackageCheck, ShoppingCart, Truck } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";
import { formatCurrency, formatDate, monthKey } from "@/lib/format";
import { purchaseOrderStatusLabel } from "@/lib/labels";
import { parsePage } from "@/lib/pagination";
import {
  receivePurchaseOrderAction,
  toggleSupplierAction,
  updatePurchaseOrderStatusAction,
} from "./actions";
import { PurchaseOrderForm, SupplierForm } from "./purchase-forms";
import type { PurchaseOrderStatus } from "@prisma/client";

export const metadata: Metadata = { title: "Compras" };

const ORDERS_PAGE_SIZE = 20;
const SUPPLIERS_PAGE_SIZE = 20;

type SearchParams = Promise<{ page?: string; spage?: string }>;

const statusTone: Record<PurchaseOrderStatus, "neutral" | "brand" | "success" | "danger"> = {
  RASCUNHO: "neutral",
  ENVIADO: "brand",
  RECEBIDO: "success",
  CANCELADO: "danger",
};

export default async function PurchasesPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("COMPRAS");
  const companyId = session.membership.companyId;
  const canManage = isManager(session.membership.role);
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);
  const params = await searchParams;
  const page = parsePage(params.page);
  const spage = parsePage(params.spage);

  const [
    suppliers,
    suppliersTotal,
    activeSupplierOptions,
    activeSuppliersCount,
    products,
    orders,
    ordersTotal,
    openAgg,
    receivedMonth,
  ] = await Promise.all([
    db.supplier.findMany({
      where: { companyId },
      orderBy: [{ active: "desc" }, { name: "asc" }],
      skip: (spage - 1) * SUPPLIERS_PAGE_SIZE,
      take: SUPPLIERS_PAGE_SIZE,
      select: { id: true, name: true, document: true, phone: true, email: true, active: true },
    }),
    db.supplier.count({ where: { companyId } }),
    db.supplier.findMany({
      where: { companyId, active: true },
      orderBy: { name: "asc" },
      take: 500,
      select: { id: true, name: true },
    }),
    db.supplier.count({ where: { companyId, active: true } }),
    db.product.findMany({
      where: { companyId, active: true },
      orderBy: { name: "asc" },
      take: 500,
      select: { id: true, name: true, code: true },
    }),
    db.purchaseOrder.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * ORDERS_PAGE_SIZE,
      take: ORDERS_PAGE_SIZE,
      include: {
        supplier: { select: { name: true } },
        items: { select: { id: true, description: true, quantity: true, unitCostCents: true, totalCents: true } },
      },
    }),
    db.purchaseOrder.count({ where: { companyId } }),
    db.purchaseOrder.aggregate({
      where: { companyId, status: { in: ["RASCUNHO", "ENVIADO"] } },
      _sum: { totalCents: true },
      _count: { _all: true },
    }),
    db.purchaseOrder.aggregate({
      where: { companyId, status: "RECEBIDO", receivedAt: { gte: monthStart } },
      _sum: { totalCents: true },
      _count: { _all: true },
    }),
  ]);

  const openCount = openAgg._count._all;
  const openValue = openAgg._sum.totalCents ?? 0;
  const receivedCount = receivedMonth._count._all;
  const receivedValue = receivedMonth._sum.totalCents ?? 0;
  const supplierOptions = activeSupplierOptions.map((supplier) => ({ id: supplier.id, name: supplier.name }));
  const ordersParams = { spage: spage > 1 ? String(spage) : undefined };
  const suppliersParams = { page: page > 1 ? String(page) : undefined };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Compras"
        description="Fornecedores, pedidos de compra e recebimento com entrada automática no estoque."
      />

      {!canManage ? (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12px] text-muted">
          Seu perfil tem acesso somente para consulta. Fornecedores, pedidos e recebimentos são restritos a proprietário ou administrador.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Fornecedores ativos" value={String(activeSuppliersCount)} tone="brand" />
        <StatTile label="Pedidos em aberto" value={String(openCount)} hint="Rascunho ou enviado" />
        <StatTile label="Valor em aberto" value={formatCurrency(openValue)} tone="warning" />
        <StatTile
          label="Recebidos no mês"
          value={formatCurrency(receivedValue)}
          hint={`${receivedCount} pedido(s)`}
          tone="success"
        />
      </div>

      {canManage ? (
        <div className="grid gap-4 xl:grid-cols-[0.85fr_1.4fr]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Truck size={15} className="text-muted" aria-hidden /> Novo fornecedor
              </CardTitle>
            </CardHeader>
            <CardBody>
              <SupplierForm />
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShoppingCart size={15} className="text-muted" aria-hidden /> Novo pedido de compra
              </CardTitle>
            </CardHeader>
            <CardBody>
              <PurchaseOrderForm suppliers={supplierOptions} products={products} />
            </CardBody>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PackageCheck size={15} className="text-muted" aria-hidden /> Pedidos de compra
          </CardTitle>
          <span className="text-[11.5px] text-muted">{ordersTotal} pedido(s)</span>
        </CardHeader>
        {orders.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title="Nenhum pedido de compra"
            description="Os pedidos criados aparecem aqui com itens, status e recebimento."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Pedido</TH>
                <TH>Fornecedor</TH>
                <TH>Itens</TH>
                <TH>Previsão</TH>
                <TH className="text-right">Total</TH>
                <TH>Status</TH>
                {canManage ? <TH className="text-right">Ações</TH> : null}
              </TR>
            </THead>
            <TBody>
              {orders.map((order) => (
                <TR key={order.id}>
                  <TD>
                    <p className="font-medium text-ink">#{order.number}</p>
                    <p className="mt-0.5 text-[11px] text-muted">Criado em {formatDate(order.createdAt)}</p>
                  </TD>
                  <TD className="text-muted">{order.supplier.name}</TD>
                  <TD>
                    <p className="text-[12px] text-ink">
                      {order.items.map((item) => `${item.quantity}× ${item.description}`).join(", ")}
                    </p>
                  </TD>
                  <TD className="whitespace-nowrap text-muted">
                    {order.expectedAt ? formatDate(order.expectedAt) : "—"}
                  </TD>
                  <TD className="whitespace-nowrap text-right font-medium tabular-nums text-ink">
                    {formatCurrency(order.totalCents)}
                  </TD>
                  <TD>
                    <Badge tone={statusTone[order.status]}>{purchaseOrderStatusLabel[order.status]}</Badge>
                    {order.receivedAt ? (
                      <p className="mt-1 text-[10.5px] text-muted">Recebido em {formatDate(order.receivedAt)}</p>
                    ) : null}
                  </TD>
                  {canManage ? (
                    <TD>
                      {order.status === "RASCUNHO" ? (
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <form action={updatePurchaseOrderStatusAction}>
                            <input type="hidden" name="id" value={order.id} />
                            <input type="hidden" name="status" value="ENVIADO" />
                            <Button type="submit" size="sm" variant="outline">
                              Enviar
                            </Button>
                          </form>
                          <form action={receivePurchaseOrderAction}>
                            <input type="hidden" name="id" value={order.id} />
                            <Button type="submit" size="sm" variant="outline">
                              Receber
                            </Button>
                          </form>
                          <form action={updatePurchaseOrderStatusAction}>
                            <input type="hidden" name="id" value={order.id} />
                            <input type="hidden" name="status" value="CANCELADO" />
                            <button
                              type="submit"
                              className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface"
                            >
                              Cancelar
                            </button>
                          </form>
                        </div>
                      ) : order.status === "ENVIADO" ? (
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <form action={receivePurchaseOrderAction}>
                            <input type="hidden" name="id" value={order.id} />
                            <Button type="submit" size="sm" variant="outline">
                              Receber
                            </Button>
                          </form>
                          <form action={updatePurchaseOrderStatusAction}>
                            <input type="hidden" name="id" value={order.id} />
                            <input type="hidden" name="status" value="CANCELADO" />
                            <button
                              type="submit"
                              className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface"
                            >
                              Cancelar
                            </button>
                          </form>
                        </div>
                      ) : (
                        <span className="block text-right text-[11px] text-muted">—</span>
                      )}
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <Pagination
          page={page}
          pageSize={ORDERS_PAGE_SIZE}
          total={ordersTotal}
          basePath="/compras"
          params={ordersParams}
        />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Fornecedores</CardTitle>
          <span className="text-[11.5px] text-muted">{suppliersTotal} fornecedor(es)</span>
        </CardHeader>
        {suppliers.length === 0 ? (
          <EmptyState icon={Truck} title="Nenhum fornecedor" description="Cadastre fornecedores para emitir pedidos de compra." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Nome</TH>
                <TH>Documento</TH>
                <TH>Contato</TH>
                <TH>Status</TH>
                {canManage ? <TH className="text-right">Ações</TH> : null}
              </TR>
            </THead>
            <TBody>
              {suppliers.map((supplier) => (
                <TR key={supplier.id}>
                  <TD className="font-medium text-ink">{supplier.name}</TD>
                  <TD className="text-muted">{supplier.document ?? "—"}</TD>
                  <TD className="text-muted">{[supplier.phone, supplier.email].filter(Boolean).join(" · ") || "—"}</TD>
                  <TD>
                    <Badge tone={supplier.active ? "success" : "neutral"}>{supplier.active ? "Ativo" : "Inativo"}</Badge>
                  </TD>
                  {canManage ? (
                    <TD className="text-right">
                      <form action={toggleSupplierAction}>
                        <input type="hidden" name="id" value={supplier.id} />
                        <button
                          type="submit"
                          className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted hover:bg-surface"
                        >
                          {supplier.active ? "Desativar" : "Reativar"}
                        </button>
                      </form>
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <Pagination
          page={spage}
          pageSize={SUPPLIERS_PAGE_SIZE}
          total={suppliersTotal}
          basePath="/compras"
          params={suppliersParams}
          pageParam="spage"
        />
      </Card>
    </div>
  );
}
