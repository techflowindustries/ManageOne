import type { Metadata } from "next";
import Link from "next/link";
import { Tags } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { CategoryForm } from "./category-form";

export const metadata: Metadata = { title: "Categorias de estoque" };

export default async function CategoriesPage() {
  const session = await requireModule("ESTOQUE");
  const manager = isManager(session.membership.role);
  const categories = await db.category.findMany({
    where: { companyId: session.membership.companyId },
    include: { _count: { select: { products: true } } },
    orderBy: { name: "asc" },
    take: 500,
  });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Categorias"
        description="Organize os produtos para filtrar o estoque com mais rapidez."
        breadcrumb={[
          { href: "/estoque", label: "Estoque" },
          { href: "/estoque/categorias", label: "Categorias" },
        ]}
        actions={
          <ButtonLink href="/estoque" size="sm" variant="outline">
            Voltar ao estoque
          </ButtonLink>
        }
      />

      {manager ? (
        <Card>
          <CardHeader>
            <CardTitle>Nova categoria</CardTitle>
          </CardHeader>
          <CardBody>
            <CategoryForm />
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Categorias cadastradas</CardTitle>
          <span className="text-[11.5px] text-muted">{categories.length} registro(s)</span>
        </CardHeader>
        {categories.length === 0 ? (
          <EmptyState
            icon={Tags}
            title="Nenhuma categoria"
            description="Crie categorias para agrupar produtos e facilitar as buscas."
          />
        ) : (
          <Table className="min-w-0">
            <THead>
              <TR>
                <TH>Categoria</TH>
                <TH className="text-right">Produtos</TH>
                <TH className="text-right">Ação</TH>
              </TR>
            </THead>
            <TBody>
              {categories.map((category) => (
                <TR key={category.id}>
                  <TD className="font-medium">{category.name}</TD>
                  <TD className="text-right tabular-nums text-muted">{category._count.products}</TD>
                  <TD className="text-right">
                    <Link
                      href={`/estoque?categoria=${category.id}`}
                      className="text-[11.5px] font-medium text-brand hover:text-brand-strong"
                    >
                      Ver produtos
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
