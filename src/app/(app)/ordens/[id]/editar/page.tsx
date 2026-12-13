import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { formatCentsInput, toDateKey } from "@/lib/format";
import { WorkOrderForm } from "../../work-order-form";
import { updateWorkOrderAction } from "../../actions";

export const metadata: Metadata = { title: "Editar ordem de serviço" };

type Params = Promise<{ id: string }>;

export default async function EditWorkOrderPage({ params }: { params: Params }) {
  const session = await requireModule("ORDENS");
  const { id } = await params;
  const companyId = session.membership.companyId;

  const [order, customers, memberships] = await Promise.all([
    db.workOrder.findFirst({ where: { id, companyId } }),
    db.customer.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
    db.membership.findMany({
      where: { companyId, active: true },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  if (!order) notFound();
  if (order.status === "CONCLUIDA" || order.status === "CANCELADA") {
    redirect(`/ordens/${order.id}`);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title={`Editar OS #${String(order.number).padStart(4, "0")}`}
        description="Alterações de prazo atualizam o lembrete apenas em novas ordens."
        breadcrumb={[
          { href: "/ordens", label: "Ordens de Serviço" },
          { href: `/ordens/${order.id}`, label: `#${String(order.number).padStart(4, "0")}` },
          { href: `/ordens/${order.id}/editar`, label: "Editar" },
        ]}
      />

      <Card>
        <CardBody>
          <WorkOrderForm
            action={updateWorkOrderAction}
            customers={customers}
            employees={memberships.map((membership) => ({ id: membership.userId, name: membership.user.name }))}
            defaults={{
              id: order.id,
              customerId: order.customerId,
              description: order.description,
              assigneeId: order.assigneeId ?? "",
              dueDate: order.dueAt ? toDateKey(order.dueAt) : "",
              priority: order.priority,
              value: formatCentsInput(order.valueCents),
              notes: order.notes ?? "",
            }}
            submitLabel="Salvar ordem"
            cancelHref={`/ordens/${order.id}`}
          />
        </CardBody>
      </Card>
    </div>
  );
}
