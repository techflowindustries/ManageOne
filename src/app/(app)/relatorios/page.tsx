import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, Download, TrendingUp } from "lucide-react";
import { canManage, requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatCurrency, formatDate } from "@/lib/format";
import { canAccessModule } from "@/lib/auth/session";
import { getOperationalReport, resolveRange } from "@/lib/services/reports";

export const metadata: Metadata = { title: "Relatórios" };

type SearchParams = Promise<{ periodo?: string }>;

const PERIODS = [
  { key: "mes", label: "Mês atual" },
  { key: "30", label: "30 dias" },
  { key: "90", label: "90 dias" },
  { key: "ano", label: "Ano" },
];

const EXPORTS = [
  { tipo: "agendamentos", label: "Agendamentos" },
  { tipo: "clientes", label: "Clientes" },
  { tipo: "orcamentos", label: "Orçamentos" },
  { tipo: "ordens", label: "Ordens de serviço" },
  { tipo: "estoque", label: "Movimentações de estoque" },
];

export default async function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("RELATORIOS");
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const range = resolveRange(params.periodo);
  const includeFinance = canAccessModule(session.membership, "FINANCEIRO");
  const includeCrm = canAccessModule(session.membership, "CRM");
  const report = await getOperationalReport(companyId, range, { includeFinance, includeCrm });

  const leadingDay = report.revenueByDay.reduce(
    (best, day) => (day.totalCents > best.totalCents ? day : best),
    { day: "", totalCents: 0 },
  );

  const lowStock = await db.product.count({
    where: { companyId, active: true, minStock: { gt: 0 }, quantity: { lte: db.product.fields.minStock } },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Relatórios"
        description={`Indicadores reais da operação · ${range.label} · ${formatDate(range.from)} a ${formatDate(range.to)}`}
        actions={
          <div className="flex rounded-lg border border-line p-0.5">
            {PERIODS.map((period) => (
              <Link
                key={period.key}
                href={`/relatorios?periodo=${period.key}`}
                className={
                  range.preset === period.key
                    ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                }
              >
                {period.label}
              </Link>
            ))}
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Receita concluída" value={formatCurrency(report.revenueCents)} hint={`${report.completedCount} atendimento(s)`} tone="success" />
        <StatTile label="Ticket médio" value={formatCurrency(report.ticketCents)} hint="por atendimento concluído" />
        <StatTile label="Orçamentos aprovados" value={formatCurrency(report.approvedQuotesCents)} hint={`${report.approvedQuotesCount} proposta(s)`} tone="brand" />
        <StatTile label="Taxa de faltas" value={`${report.noShowRate.toFixed(1)}%`} hint={`${report.noShow} falta(s) no período`} tone={report.noShowRate > 10 ? "danger" : "success"} />
      </div>

      {report.finance || report.crm ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {report.finance ? (
            <>
              <StatTile
                label="Recebido no período"
                value={formatCurrency(report.finance.receivedCents)}
                hint={`${report.finance.receivedCount} baixa(s) de contas a receber`}
                tone="success"
              />
              <StatTile
                label="Pago no período"
                value={formatCurrency(report.finance.paidCents)}
                hint={`${report.finance.paidCount} baixa(s) de contas a pagar`}
                tone="warning"
              />
            </>
          ) : null}
          {report.crm ? (
            <StatTile
              label="Oportunidades ganhas"
              value={formatCurrency(report.crm.wonValueCents)}
              hint={`${report.crm.wonCount} oportunidade(s) fechada(s) no período`}
              tone="brand"
            />
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp size={15} className="text-muted" aria-hidden /> Receita por serviço
            </CardTitle>
          </CardHeader>
          {report.byService.length === 0 ? (
            <EmptyState icon={BarChart3} title="Sem atendimentos concluídos" description="Conclua atendimentos na agenda para gerar este relatório." />
          ) : (
            <Table className="min-w-0">
              <THead>
                <TR>
                  <TH>Serviço</TH>
                  <TH className="text-right">Atend.</TH>
                  <TH className="text-right">Receita</TH>
                </TR>
              </THead>
              <TBody>
                {report.byService.map((row) => (
                  <TR key={row.key}>
                    <TD>{row.name}</TD>
                    <TD className="text-right tabular-nums text-muted">{row.count}</TD>
                    <TD className="text-right tabular-nums">{formatCurrency(row.revenueCents)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 size={15} className="text-muted" aria-hidden /> Receita por responsável
            </CardTitle>
          </CardHeader>
          {report.byEmployee.length === 0 ? (
            <EmptyState icon={BarChart3} title="Sem dados por responsável" description="Atribua funcionários aos atendimentos concluídos." />
          ) : (
            <Table className="min-w-0">
              <THead>
                <TR>
                  <TH>Responsável</TH>
                  <TH className="text-right">Atend.</TH>
                  <TH className="text-right">Receita</TH>
                </TR>
              </THead>
              <TBody>
                {report.byEmployee.map((row) => (
                  <TR key={row.key}>
                    <TD>{row.name}</TD>
                    <TD className="text-right tabular-nums text-muted">{row.count}</TD>
                    <TD className="text-right tabular-nums">{formatCurrency(row.revenueCents)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Receita por dia</CardTitle>
            <span className="text-[11.5px] text-muted">
              {leadingDay.day ? `Melhor dia: ${formatDate(`${leadingDay.day}T12:00:00-03:00`)} · ${formatCurrency(leadingDay.totalCents)}` : ""}
            </span>
          </CardHeader>
          {report.revenueByDay.length === 0 ? (
            <EmptyState icon={TrendingUp} title="Sem receita no período" description="Conclua atendimentos para acompanhar a evolução diária." />
          ) : (
            <CardBody>
              <div className="flex h-40 items-end gap-1">
                {report.revenueByDay.map((day) => {
                  const max = Math.max(...report.revenueByDay.map((item) => item.totalCents), 1);
                  const height = Math.max(4, Math.round((day.totalCents / max) * 100));
                  return (
                    <div key={day.day} className="group relative flex-1">
                      <div
                        className="w-full rounded-t bg-brand/75 transition-colors group-hover:bg-brand"
                        style={{ height: `${height}%`, minHeight: 4 }}
                        title={`${formatDate(`${day.day}T12:00:00-03:00`)}: ${formatCurrency(day.totalCents)}`}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex justify-between text-[10px] text-muted">
                <span>{report.revenueByDay[0] ? formatDate(`${report.revenueByDay[0].day}T12:00:00-03:00`) : ""}</span>
                <span>
                  {report.revenueByDay.at(-1) ? formatDate(`${report.revenueByDay.at(-1)!.day}T12:00:00-03:00`) : ""}
                </span>
              </div>
            </CardBody>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Resumo do período</CardTitle>
          </CardHeader>
          <CardBody className="space-y-2.5 text-[12.5px]">
            <div className="flex justify-between gap-2">
              <span className="text-muted">Novos clientes</span>
              <span className="font-medium tabular-nums text-ink">{report.newCustomers}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Ordens concluídas</span>
              <span className="font-medium tabular-nums text-ink">{report.completedOrdersCount}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Valor em ordens concluídas</span>
              <span className="font-medium tabular-nums text-ink">{formatCurrency(report.completedOrdersCents)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Produtos abaixo do mínimo</span>
              <span className="font-medium tabular-nums text-ink">{lowStock}</span>
            </div>
            <p className="border-t border-line pt-2 text-[11px] leading-relaxed text-muted">
              Receita considera apenas agendamentos com status “Concluído”. Orçamentos consideram a data da decisão.
            </p>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Download size={15} className="text-muted" aria-hidden /> Exportar CSV
          </CardTitle>
          <Badge tone="neutral">{range.label}</Badge>
        </CardHeader>
        <CardBody className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {EXPORTS.filter((item) => item.tipo !== "clientes" || canManage(session)).map((item) => (
            <a
              key={item.tipo}
              href={`/relatorios/exportar?tipo=${item.tipo}&periodo=${range.preset}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-[12.5px] font-medium text-ink hover:bg-surface"
            >
              {item.label}
              <Download size={13} className="text-muted" aria-hidden />
            </a>
          ))}
        </CardBody>
      </Card>
    </div>
  );
}
