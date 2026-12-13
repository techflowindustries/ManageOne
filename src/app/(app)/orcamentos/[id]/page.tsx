import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ClipboardList, Pencil } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { canAccessModule, isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatCurrency, formatDate, formatDateTime, formatQuantity, toDateKey } from "@/lib/format";
import { quoteStatusLabel, quoteStatusTone } from "@/lib/labels";
import { QuoteStatusActions } from "../quote-status-actions";

export const metadata: Metadata = { title: "Orçamento" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ criado?: string; salvo?: string }>;

export default async function QuoteDetailPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const session = await requireModule("ORCAMENTOS");
  const { id } = await params;
  const query = await searchParams;
  const companyId = session.membership.companyId;

  const quote = await db.quote.findFirst({
    where: { id, companyId },
    include: {
      customer: true,
      createdBy: { select: { name: true } },
      items: { orderBy: { id: "asc" } },
    },
  });
  if (!quote) notFound();

  const manager = isManager(session.membership.role);
  const editable = quote.status === "RASCUNHO" || quote.status === "ENVIADO" || quote.status === "AGUARDANDO";
  const canOrders = canAccessModule(session.membership, "ORDENS");
  const overdue =
    (quote.status === "ENVIADO" || quote.status === "AGUARDANDO") &&
    quote.validUntil !== null &&
    toDateKey(quote.validUntil) < toDateKey(new Date());

  const orderHref = `/ordens/nova?customer=${quote.customerId}&description=${encodeURIComponent(
    `Execução do orçamento #${String(quote.number).padStart(4, "0")}: ${quote.items.map((item) => item.description).join("; ")}`,
  )}&value=${(quote.totalCents / 100).toFixed(2).replace(".", ",")}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Orçamento #${String(quote.number).padStart(4, "0")}`}
        description={`${quote.customer.name} · criado em ${formatDate(quote.createdAt)} por ${quote.createdBy.name}`}
        breadcrumb={[
          { href: "/orcamentos", label: "OrçamentoControl" },
          { href: `/orcamentos/${quote.id}`, label: `#${String(quote.number).padStart(4, "0")}` },
        ]}
        actions={
          <>
            <Link
              href="/orcamentos"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted hover:text-ink"
            >
              <ArrowLeft size={14} aria-hidden /> Voltar
            </Link>
            {editable ? (
              <ButtonLink href={`/orcamentos/${quote.id}/editar`} size="sm" variant="outline">
                <Pencil size={14} aria-hidden /> Editar
              </ButtonLink>
            ) : null}
          </>
        }
      />

      {query.criado ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Orçamento criado com sucesso.
        </div>
      ) : null}
      {query.salvo ? (
        <div className="rounded-lg border border-[#c9ecdd] bg-success-soft px-3.5 py-2.5 text-[12.5px] text-[#0a5c40]">
          Orçamento atualizado.
        </div>
      ) : null}
      {overdue ? (
        <div className="rounded-lg border border-[#f8d5d1] bg-danger-soft px-3.5 py-2.5 text-[12.5px] text-[#8d231b]">
          A validade deste orçamento terminou em {formatDate(quote.validUntil)}. Combine com o cliente ou registre a recusa.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Itens</CardTitle>
              <Badge tone={quoteStatusTone[quote.status]}>{quoteStatusLabel[quote.status]}</Badge>
            </CardHeader>
            <Table className="min-w-0">
              <THead>
                <TR>
                  <TH>Descrição</TH>
                  <TH className="text-right">Qtd.</TH>
                  <TH className="text-right">Unitário</TH>
                  <TH className="text-right">Total</TH>
                </TR>
              </THead>
              <TBody>
                {quote.items.map((item) => (
                  <TR key={item.id}>
                    <TD>{item.description}</TD>
                    <TD className="text-right tabular-nums text-muted">{formatQuantity(item.quantity)}</TD>
                    <TD className="text-right tabular-nums text-muted">{formatCurrency(item.unitPriceCents)}</TD>
                    <TD className="text-right tabular-nums">{formatCurrency(item.totalCents)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <div className="space-y-1 border-t border-line px-4 py-3 text-right text-[12.5px]">
              <p className="text-muted">
                Subtotal: <span className="tabular-nums text-ink">{formatCurrency(quote.subtotalCents)}</span>
              </p>
              {quote.discountCents > 0 ? (
                <p className="text-muted">
                  Desconto: <span className="tabular-nums text-ink">-{formatCurrency(quote.discountCents)}</span>
                </p>
              ) : null}
              <p className="text-[15px] font-semibold text-ink">
                Total: <span className="tabular-nums">{formatCurrency(quote.totalCents)}</span>
              </p>
            </div>
          </Card>

          {quote.notes ? (
            <Card>
              <CardHeader>
                <CardTitle>Observações</CardTitle>
              </CardHeader>
              <CardBody>
                <p className="whitespace-pre-line text-[13px] leading-relaxed text-slate-700">{quote.notes}</p>
              </CardBody>
            </Card>
          ) : null}
        </div>

        <div className="space-y-3">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              <QuoteStatusActions quoteId={quote.id} status={quote.status} canDecide={manager} />
              <dl className="space-y-1.5 border-t border-line pt-3 text-[12px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Validade</dt>
                  <dd className="text-ink">{quote.validUntil ? formatDate(quote.validUntil) : "Sem validade"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Enviado em</dt>
                  <dd className="text-ink">{quote.sentAt ? formatDateTime(quote.sentAt) : "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Decidido em</dt>
                  <dd className="text-ink">{quote.decidedAt ? formatDateTime(quote.decidedAt) : "—"}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Cliente</CardTitle>
            </CardHeader>
            <CardBody className="space-y-1.5 text-[12.5px]">
              <Link href={`/clientes/${quote.customer.id}`} className="font-medium text-ink hover:text-brand">
                {quote.customer.name}
              </Link>
              <p className="text-muted">{quote.customer.phone ?? "Telefone não informado"}</p>
              <p className="break-all text-muted">{quote.customer.email ?? "E-mail não informado"}</p>
            </CardBody>
          </Card>

          {quote.status === "APROVADO" && canOrders ? (
            <Card>
              <CardBody className="space-y-2">
                <p className="text-[12.5px] font-semibold text-ink">Próximo passo</p>
                <p className="text-[12px] leading-relaxed text-muted">
                  Abra uma ordem de serviço com os dados desta proposta já preenchidos.
                </p>
                <ButtonLink href={orderHref} size="sm" variant="secondary" className="w-full">
                  <ClipboardList size={14} aria-hidden /> Gerar ordem de serviço
                </ButtonLink>
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
