import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { CustomerForm } from "../../customer-form";
import { updateCustomerAction } from "../../actions";

export const metadata: Metadata = { title: "Editar cliente" };

type Params = Promise<{ id: string }>;

export default async function EditCustomerPage({ params }: { params: Params }) {
  const session = await requireModule("CLIENTES");
  const { id } = await params;

  const customer = await db.customer.findFirst({
    where: { id, companyId: session.membership.companyId },
  });
  if (!customer) notFound();

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title={`Editar ${customer.name}`}
        description="Alterações ficam registradas no histórico de auditoria."
        breadcrumb={[
          { href: "/clientes", label: "RetornoPro" },
          { href: `/clientes/${customer.id}`, label: customer.name },
          { href: `/clientes/${customer.id}/editar`, label: "Editar" },
        ]}
      />

      <Card>
        <CardBody>
          <CustomerForm
            action={updateCustomerAction}
            defaults={{
              id: customer.id,
              name: customer.name,
              phone: customer.phone ?? "",
              email: customer.email ?? "",
              notes: customer.notes ?? "",
              marketingOptIn: customer.marketingOptIn,
            }}
            submitLabel="Salvar alterações"
            cancelHref={`/clientes/${customer.id}`}
          />
        </CardBody>
      </Card>
    </div>
  );
}
