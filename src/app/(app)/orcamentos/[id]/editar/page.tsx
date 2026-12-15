import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireModule, canManage } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { formatCentsInput, formatQuantity, toDateKey } from "@/lib/format";
import { QuoteForm } from "../../quote-form";
import { updateQuoteAction } from "../../actions";

export const metadata: Metadata = { title: "Editar orçamento" };

type Params = Promise<{ id: string }>;

export default async function EditQuotePage({ params }: { params: Params }) {
  const session = await requireModule("ORCAMENTOS");
  const { id } = await params;
  const companyId = session.membership.companyId;

  const [quote, customers] = await Promise.all([
    db.quote.findFirst({ where: { id, companyId }, include: { items: { orderBy: { id: "asc" } } } }),
    db.customer.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
  ]);

  if (!quote) notFound();
  // Mesma regra da updateQuoteAction: funcionário só edita o que ele criou.
  if (!canManage(session) && quote.createdById !== session.user.id) {
    redirect(`/orcamentos/${quote.id}`);
  }
  if (quote.status === "APROVADO" || quote.status === "RECUSADO") {
    redirect(`/orcamentos/${quote.id}?erro=Orcamento+nao+pode+ser+editado`);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title={`Editar orçamento #${String(quote.number).padStart(4, "0")}`}
        description="Os totais são recalculados ao salvar."
        breadcrumb={[
          { href: "/orcamentos", label: "Orçamento" },
          { href: `/orcamentos/${quote.id}`, label: `#${String(quote.number).padStart(4, "0")}` },
          { href: `/orcamentos/${quote.id}/editar`, label: "Editar" },
        ]}
      />

      <Card>
        <CardBody>
          <QuoteForm
            action={updateQuoteAction}
            customers={customers}
            defaults={{
              id: quote.id,
              customerId: quote.customerId,
              validUntil: quote.validUntil ? toDateKey(quote.validUntil) : "",
              discount: formatCentsInput(quote.discountCents),
              notes: quote.notes ?? "",
              items: quote.items.map((item) => ({
                description: item.description,
                quantity: formatQuantity(item.quantity),
                unitPrice: formatCentsInput(item.unitPriceCents),
              })),
            }}
            submitLabel="Salvar orçamento"
            cancelHref={`/orcamentos/${quote.id}`}
          />
        </CardBody>
      </Card>
    </div>
  );
}
