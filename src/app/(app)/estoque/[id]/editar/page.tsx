import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { formatCentsInput } from "@/lib/format";
import { isManager } from "@/lib/auth/session";
import { ProductForm } from "../../product-form";
import { updateProductAction } from "../../actions";

export const metadata: Metadata = { title: "Editar produto" };

type Params = Promise<{ id: string }>;

export default async function EditProductPage({ params }: { params: Params }) {
  const session = await requireModule("ESTOQUE");
  if (!isManager(session.membership.role)) notFound();
  const { id } = await params;
  const companyId = session.membership.companyId;

  const [product, categories] = await Promise.all([
    db.product.findFirst({ where: { id, companyId } }),
    db.category.findMany({ where: { companyId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  if (!product) notFound();

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title={`Editar ${product.name}`}
        description="O saldo só muda pelo registro de movimentações."
        breadcrumb={[
          { href: "/estoque", label: "Estoque" },
          { href: `/estoque/${product.id}`, label: product.name },
          { href: `/estoque/${product.id}/editar`, label: "Editar" },
        ]}
      />

      <Card>
        <CardBody>
          <ProductForm
            action={updateProductAction}
            categories={categories}
            mode="edit"
            defaults={{
              id: product.id,
              name: product.name,
              code: product.code ?? "",
              description: product.description ?? "",
              categoryId: product.categoryId ?? "",
              minStock: product.minStock,
              cost: formatCentsInput(product.costCents),
              price: formatCentsInput(product.priceCents),
              supplier: product.supplier ?? "",
            }}
            submitLabel="Salvar produto"
            cancelHref={`/estoque/${product.id}`}
          />
        </CardBody>
      </Card>
    </div>
  );
}
