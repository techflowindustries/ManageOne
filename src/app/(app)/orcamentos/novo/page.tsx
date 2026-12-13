import type { Metadata } from "next";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { QuoteForm } from "../quote-form";
import { createQuoteAction } from "../actions";

export const metadata: Metadata = { title: "Novo orçamento" };

type SearchParams = Promise<{ customer?: string }>;

export default async function NewQuotePage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("ORCAMENTOS");
  const params = await searchParams;

  const customers = await db.customer.findMany({
    where: { companyId: session.membership.companyId },
    orderBy: { name: "asc" },
    take: 500,
    select: { id: true, name: true },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="Novo orçamento"
        description="Adicione os itens, aplique desconto e defina a validade da proposta."
        breadcrumb={[
          { href: "/orcamentos", label: "OrçamentoControl" },
          { href: "/orcamentos/novo", label: "Novo" },
        ]}
      />

      <Card>
        <CardBody>
          <QuoteForm
            action={createQuoteAction}
            customers={customers}
            defaults={{ customerId: params.customer ?? "" }}
            submitLabel="Criar orçamento"
            cancelHref="/orcamentos"
          />
        </CardBody>
      </Card>
    </div>
  );
}
