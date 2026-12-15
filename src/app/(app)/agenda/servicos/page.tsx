import type { Metadata } from "next";
import { requireModule, canManage } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { formatCurrency } from "@/lib/format";
import { ServiceForm } from "./service-form";
import { toggleServiceAction } from "../actions";

export const metadata: Metadata = { title: "Serviços" };

export default async function ServicesPage() {
  const session = await requireModule("AGENDA");
  const manager = canManage(session);

  const services = await db.service.findMany({
    where: { companyId: session.membership.companyId },
    orderBy: [{ active: "desc" }, { name: "asc" }],
    take: 500,
    include: { _count: { select: { appointments: true } } },
  });

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Serviços"
        description="Duração e valor padrão usados nos agendamentos."
        breadcrumb={[
          { href: "/agenda", label: "Agenda" },
          { href: "/agenda/servicos", label: "Serviços" },
        ]}
      />

      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-[1fr_1.3fr]">
        {manager ? (
          <Card>
            <CardHeader>
              <CardTitle>Novo serviço</CardTitle>
            </CardHeader>
            <CardBody>
              <ServiceForm />
            </CardBody>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Catálogo</CardTitle>
            <span className="text-[11.5px] text-muted">{services.length} serviço(s)</span>
          </CardHeader>

          {services.length === 0 ? (
            <EmptyState title="Nenhum serviço cadastrado" description="Cadastre os serviços para agilizar novos agendamentos e orçamentos." />
          ) : (
            <Table className="min-w-0">
              <THead>
                <TR>
                  <TH>Serviço</TH>
                  <TH>Duração</TH>
                  <TH>Valor</TH>
                  <TH>Uso</TH>
                  {manager ? <TH>Ação</TH> : null}
                </TR>
              </THead>
              <TBody>
                {services.map((service) => (
                  <TR key={service.id}>
                    <TD>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-ink">{service.name}</span>
                        {!service.active ? <Badge tone="neutral">Inativo</Badge> : null}
                      </div>
                      {service.description ? <p className="mt-0.5 text-[11px] text-muted">{service.description}</p> : null}
                    </TD>
                    <TD className="whitespace-nowrap text-muted">{service.durationMin} min</TD>
                    <TD className="whitespace-nowrap tabular-nums">{formatCurrency(service.priceCents)}</TD>
                    <TD className="text-muted">{service._count.appointments}</TD>
                    {manager ? (
                      <TD>
                        <form action={toggleServiceAction}>
                          <input type="hidden" name="id" value={service.id} />
                          <Button type="submit" size="sm" variant="ghost">
                            {service.active ? "Desativar" : "Ativar"}
                          </Button>
                        </form>
                      </TD>
                    ) : null}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </div>

      <p className="text-[11.5px] text-muted">
        Desativar um serviço não apaga o histórico de agendamentos já vinculados.
      </p>
    </div>
  );
}
