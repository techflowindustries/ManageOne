import type { Metadata } from "next";
import Link from "next/link";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { AppointmentForm } from "../appointment-form";
import { createAppointmentAction } from "../actions";
import { isValidDateKey, todayKey } from "@/lib/calendar";

export const metadata: Metadata = { title: "Novo agendamento" };

type SearchParams = Promise<{ date?: string; customer?: string }>;

export default async function NewAppointmentPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("AGENDA");
  const params = await searchParams;
  const companyId = session.membership.companyId;

  const [customers, services, memberships] = await Promise.all([
    db.customer.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
    db.service.findMany({ where: { companyId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, durationMin: true, priceCents: true } }),
    db.membership.findMany({
      where: { companyId, active: true },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Novo agendamento"
        description="O sistema bloqueia conflitos de horário para o mesmo funcionário."
        breadcrumb={[
          { href: "/agenda", label: "Anti-Falta" },
          { href: "/agenda/novo", label: "Novo" },
        ]}
      />

      <Card>
        <CardBody>
          <AppointmentForm
            action={createAppointmentAction}
            customers={customers}
            services={services}
            employees={memberships.map((membership) => ({ id: membership.userId, name: membership.user.name }))}
            defaults={{
              date: isValidDateKey(params.date) ? params.date : todayKey(),
              customerId: params.customer ?? "",
              durationMin: 60,
            }}
            submitLabel="Criar agendamento"
          />
        </CardBody>
      </Card>

      <p className="text-[11.5px] text-muted">
        Precisa de outro horário ou serviço?{" "}
        <Link href="/agenda/servicos" className="font-medium text-brand hover:text-brand-strong">
          Cadastre serviços com duração e valor padrão
        </Link>
        .
      </p>
    </div>
  );
}
