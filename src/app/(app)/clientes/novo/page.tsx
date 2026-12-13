import type { Metadata } from "next";
import { requireModule } from "@/lib/auth/guards";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { CustomerForm } from "../customer-form";
import { createCustomerAction } from "../actions";

export const metadata: Metadata = { title: "Novo cliente" };

export default async function NewCustomerPage() {
  await requireModule("CLIENTES");

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Novo cliente"
        description="Cadastre dados de contato e observações úteis para o atendimento."
        breadcrumb={[
          { href: "/clientes", label: "RetornoPro" },
          { href: "/clientes/novo", label: "Novo" },
        ]}
      />

      <Card>
        <CardBody>
          <CustomerForm action={createCustomerAction} submitLabel="Cadastrar cliente" cancelHref="/clientes" />
        </CardBody>
      </Card>
    </div>
  );
}
