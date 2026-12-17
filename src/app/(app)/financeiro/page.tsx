import type { Metadata } from "next";
import Link from "next/link";
import { CircleDollarSign, Wallet } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatCurrency, formatDate, monthKey, toDateKey, zonedDateTimeToUtc } from "@/lib/format";
import { bankAccountTypeLabel, financialKindLabel, financialStatusLabel } from "@/lib/labels";
import { parsePage } from "@/lib/pagination";
import { cancelFinancialEntryAction, settleFinancialEntryAction } from "./actions";
import { FinanceSetupForms, FinancialEntryForm } from "./finance-forms";
import type { Prisma } from "@prisma/client";

export const metadata: Metadata = { title: "Financeiro" };

type SearchParams = Promise<{ status?: string; tipo?: string; page?: string }>;

const PAGE_SIZE = 20;

export default async function FinancePage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("FINANCEIRO");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const canManage = isManager(session.membership.role);

  const statusFilter = params.status === "pagas" ? "PAGO" : params.status === "todas" ? "todas" : "PENDENTE";
  const kindFilter = params.tipo === "receber" ? "RECEBER" : params.tipo === "pagar" ? "PAGAR" : undefined;
  const page = parsePage(params.page);

  const todayStart = zonedDateTimeToUtc(toDateKey(new Date()), "00:00");
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);

  const where: Prisma.FinancialEntryWhereInput = {
    companyId,
    ...(statusFilter === "todas" ? {} : { status: statusFilter }),
    ...(kindFilter ? { kind: kindFilter } : {}),
  };

  const [entries, total, categories, costCenters, bankAccounts, customers, suppliers, pendingReceivable, pendingPayable, overdueAgg, overdueCount, monthReceived, monthPaid] =
    await Promise.all([
      db.financialEntry.findMany({
        where,
        orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          category: { select: { name: true } },
          costCenter: { select: { name: true } },
          bankAccount: { select: { name: true } },
          customer: { select: { name: true } },
          supplier: { select: { name: true } },
        },
      }),
      db.financialEntry.count({ where }),
      db.financialCategory.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, kind: true } }),
      db.costCenter.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      db.bankAccount.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, type: true } }),
      db.customer.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
      db.supplier.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
      db.financialEntry.aggregate({ where: { companyId, kind: "RECEBER", status: "PENDENTE" }, _sum: { amountCents: true } }),
      db.financialEntry.aggregate({ where: { companyId, kind: "PAGAR", status: "PENDENTE" }, _sum: { amountCents: true } }),
      db.financialEntry.aggregate({
        where: { companyId, status: "PENDENTE", dueDate: { lt: todayStart } },
        _sum: { amountCents: true },
      }),
      db.financialEntry.count({ where: { companyId, status: "PENDENTE", dueDate: { lt: todayStart } } }),
      db.financialEntry.aggregate({
        where: { companyId, kind: "RECEBER", status: "PAGO", paidAt: { gte: monthStart } },
        _sum: { amountCents: true },
      }),
      db.financialEntry.aggregate({
        where: { companyId, kind: "PAGAR", status: "PAGO", paidAt: { gte: monthStart } },
        _sum: { amountCents: true },
      }),
    ]);

  const receivableCents = pendingReceivable._sum.amountCents ?? 0;
  const payableCents = pendingPayable._sum.amountCents ?? 0;
  const overdueCents = overdueAgg._sum.amountCents ?? 0;
  const monthBalanceCents = (monthReceived._sum.amountCents ?? 0) - (monthPaid._sum.amountCents ?? 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Financeiro"
        description="Contas a receber e a pagar, categorias, centros de custo e contas da empresa."
      />

      {!canManage ? (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[12px] text-muted">
          Seu perfil tem acesso somente para consulta. Lançamentos e baixas são restritos a proprietário ou administrador.
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="A receber (pendente)" value={formatCurrency(receivableCents)} tone="success" />
        <StatTile label="A pagar (pendente)" value={formatCurrency(payableCents)} tone="warning" />
        <StatTile
          label="Vencidas"
          value={formatCurrency(overdueCents)}
          hint={`${overdueCount} conta(s) em atraso`}
          tone={overdueCount > 0 ? "danger" : "success"}
        />
        <StatTile
          label="Realizado no mês"
          value={formatCurrency(monthBalanceCents)}
          hint="Recebidos − pagos no mês"
          tone={monthBalanceCents >= 0 ? "success" : "danger"}
        />
      </div>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CircleDollarSign size={15} className="text-muted" aria-hidden /> Novo lançamento
            </CardTitle>
          </CardHeader>
          <CardBody>
            <FinancialEntryForm
              categories={categories}
              costCenters={costCenters}
              bankAccounts={bankAccounts}
              customers={customers}
              suppliers={suppliers}
            />
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardBody className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
          {[
            { key: "", label: "Pendentes" },
            { key: "pagas", label: "Pagas" },
            { key: "todas", label: "Todas" },
          ].map((tab) => {
            const active = tab.key === "" ? statusFilter === "PENDENTE" : params.status === tab.key;
            return (
              <Link
                key={tab.key}
                href={`/financeiro${tab.key ? `?status=${tab.key}` : ""}`}
                className={
                  active
                    ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                }
              >
                {tab.label}
              </Link>
            );
          })}
          <span className="mx-1 h-4 w-px bg-line" aria-hidden />
          {[
            { key: "", label: "Todos os tipos" },
            { key: "receber", label: "A receber" },
            { key: "pagar", label: "A pagar" },
          ].map((tab) => {
            const active = tab.key === "" ? !kindFilter : params.tipo === tab.key;
            const statusQuery = params.status ? `status=${params.status}` : "";
            const tipoQuery = tab.key ? `tipo=${tab.key}` : "";
            const query = [statusQuery, tipoQuery].filter(Boolean).join("&");
            return (
              <Link
                key={tab.key}
                href={`/financeiro${query ? `?${query}` : ""}`}
                className={
                  active
                    ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                }
              >
                {tab.label}
              </Link>
            );
          })}
          <span className="ml-auto text-[11px] text-muted">{total} registro(s)</span>
        </CardBody>
      </Card>

      <Card>
        {entries.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="Nenhuma conta encontrada"
            description="Lançamentos a receber e a pagar aparecem aqui conforme forem cadastrados."
          />
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Descrição</TH>
                  <TH>Tipo</TH>
                  <TH>Categoria</TH>
                  <TH>Vencimento</TH>
                  <TH className="text-right">Valor</TH>
                  <TH>Status</TH>
                  {canManage ? <TH className="text-right">Ações</TH> : null}
                </TR>
              </THead>
              <TBody>
                {entries.map((entry) => {
                  const overdue = entry.status === "PENDENTE" && entry.dueDate < todayStart;
                  const link = [entry.customer?.name, entry.supplier?.name].filter(Boolean).join(" · ");
                  return (
                    <TR key={entry.id}>
                      <TD>
                        <p className="font-medium text-ink">{entry.description}</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {[link, entry.costCenter?.name, entry.bankAccount?.name].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </TD>
                      <TD>
                        <Badge tone={entry.kind === "RECEBER" ? "success" : "warning"}>
                          {financialKindLabel[entry.kind]}
                        </Badge>
                      </TD>
                      <TD className="text-muted">{entry.category?.name ?? "—"}</TD>
                      <TD className={overdue ? "whitespace-nowrap font-medium text-danger" : "whitespace-nowrap text-muted"}>
                        {formatDate(entry.dueDate)}
                        {overdue ? <span className="ml-1 text-[10px]">vencida</span> : null}
                      </TD>
                      <TD className="whitespace-nowrap text-right font-medium tabular-nums text-ink">
                        {formatCurrency(entry.amountCents)}
                      </TD>
                      <TD>
                        <Badge
                          tone={entry.status === "PAGO" ? "success" : entry.status === "CANCELADO" ? "neutral" : overdue ? "danger" : "warning"}
                        >
                          {financialStatusLabel[entry.status]}
                        </Badge>
                      </TD>
                      {canManage ? (
                        <TD>
                          {entry.status === "PENDENTE" ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <form action={settleFinancialEntryAction}>
                                <input type="hidden" name="id" value={entry.id} />
                                <Button type="submit" size="sm" variant="outline">
                                  {entry.kind === "RECEBER" ? "Receber" : "Pagar"}
                                </Button>
                              </form>
                              <form action={cancelFinancialEntryAction}>
                                <input type="hidden" name="id" value={entry.id} />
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
                  );
                })}
              </TBody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/financeiro"
              params={{ status: params.status, tipo: params.tipo }}
            />
          </>
        )}
      </Card>

      {canManage ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Cadastros financeiros</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted">
                Categorias, centros de custo e contas ajudam a classificar e conciliar os lançamentos.
              </p>
            </div>
          </CardHeader>
          <CardBody>
            <FinanceSetupForms />
            <div className="mt-4 grid gap-3 text-[11.5px] text-muted sm:grid-cols-3">
              <div>
                <p className="mb-1 font-medium text-ink">Categorias ({categories.length})</p>
                <p>{categories.length === 0 ? "Nenhuma cadastrada." : categories.map((c) => `${c.name} (${c.kind === "RECEBER" ? "receber" : "pagar"})`).join(", ")}</p>
              </div>
              <div>
                <p className="mb-1 font-medium text-ink">Centros de custo ({costCenters.length})</p>
                <p>{costCenters.length === 0 ? "Nenhum cadastrado." : costCenters.map((c) => c.name).join(", ")}</p>
              </div>
              <div>
                <p className="mb-1 font-medium text-ink">Contas ({bankAccounts.length})</p>
                <p>
                  {bankAccounts.length === 0
                    ? "Nenhuma cadastrada."
                    : bankAccounts.map((a) => `${a.name} (${bankAccountTypeLabel[a.type]})`).join(", ")}
                </p>
              </div>
            </div>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
