import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isManager } from "@/lib/auth/session";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { ProductForm } from "../product-form";
import { createProductAction } from "../actions";

export const metadata: Metadata = { title: "Novo produto" };

export default async function NewProductPage() {
  const session = await requireModule("ESTOQUE");
  if (!isManager(session.membership.role)) notFound();
  const categories = await db.category.findMany({
    where: { companyId: session.membership.companyId },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Novo produto"
        description="Cadastre dados de custo, venda e saldo mínimo para os alertas."
        breadcrumb={[
          { href: "/estoque", label: "Estoque" },
          { href: "/estoque/novo", label: "Novo" },
        ]}
      />

      <Card>
        <CardBody>
          <ProductForm
            action={createProductAction}
            categories={categories}
            mode="create"
            submitLabel="Cadastrar produto"
            cancelHref="/estoque"
          />
        </CardBody>
      </Card>
    </div>
  );
}
