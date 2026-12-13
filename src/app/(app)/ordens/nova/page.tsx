import type { Metadata } from "next";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { WorkOrderForm } from "../work-order-form";
import { createWorkOrderAction } from "../actions";

export const metadata: Metadata = { title: "Nova ordem de serviço" };

type SearchParams = Promise<{ customer?: string; description?: string; value?: string }>;

export default async function NewWorkOrderPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("ORDENS");
  const params = await searchParams;

  const [customers, memberships] = await Promise.all([
    db.customer.findMany({
      where: { companyId: session.membership.companyId },
      orderBy: { name: "asc" },
      take: 500,
      select: { id: true, name: true },
    }),
    db.membership.findMany({
      where: { companyId: session.membership.companyId, active: true },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Nova ordem de serviço"
        description="Descreva o serviço, defina prazo e responsável. O responsável é notificado."
        breadcrumb={[
          { href: "/ordens", label: "Ordens de Serviço" },
          { href: "/ordens/nova", label: "Nova" },
        ]}
      />

      <Card>
        <CardBody>
          <WorkOrderForm
            action={createWorkOrderAction}
            customers={customers}
            employees={memberships.map((membership) => ({ id: membership.userId, name: membership.user.name }))}
            defaults={{
              customerId: params.customer ?? "",
              description: params.description ?? "",
              value: params.value ?? "",
            }}
            submitLabel="Abrir ordem"
            cancelHref="/ordens"
          />
        </CardBody>
      </Card>
    </div>
  );
}
