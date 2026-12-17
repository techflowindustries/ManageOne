import type { Metadata } from "next";
import { Target, Tags } from "lucide-react";
import { requireModule } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { formatCurrency, formatDate, monthKey } from "@/lib/format";
import { crmStageLabel } from "@/lib/labels";
import { parsePage } from "@/lib/pagination";
import { OpportunityForm, TagForms } from "./crm-forms";
import { removeCustomerTagAction, updateOpportunityStageAction } from "./actions";
import type { CrmStage } from "@prisma/client";

export const metadata: Metadata = { title: "CRM" };

const STAGES: CrmStage[] = ["NOVO", "CONTATO_FEITO", "PROPOSTA", "NEGOCIACAO", "GANHO", "PERDIDO"];
const TERMINAL: CrmStage[] = ["GANHO", "PERDIDO"];
const PAGE_SIZE = 24;
const LINKS_PAGE_SIZE = 20;

const stageTone: Record<CrmStage, "neutral" | "brand" | "navy" | "warning" | "success" | "danger"> = {
  NOVO: "neutral",
  CONTATO_FEITO: "brand",
  PROPOSTA: "navy",
  NEGOCIACAO: "warning",
  GANHO: "success",
  PERDIDO: "danger",
};

type SearchParams = Promise<{ page?: string; linksPage?: string }>;

export default async function CrmPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireModule("CRM");
  const companyId = session.membership.companyId;
  const monthStart = new Date(`${monthKey()}-01T00:00:00-03:00`);
  const params = await searchParams;
  const page = parsePage(params.page);
  const linksPage = parsePage(params.linksPage);

  const [
    opportunities,
    opportunitiesTotal,
    stageGroups,
    customers,
    memberships,
    tags,
    links,
    linksTotal,
    openAgg,
    wonMonth,
  ] = await Promise.all([
    db.crmOpportunity.findMany({
      where: { companyId },
      orderBy: [{ updatedAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        customer: { select: { name: true } },
        owner: { select: { name: true } },
      },
    }),
    db.crmOpportunity.count({ where: { companyId } }),
    db.crmOpportunity.groupBy({
      by: ["stage"],
      where: { companyId },
      _count: { _all: true },
      _sum: { valueCents: true },
    }),
    db.customer.findMany({ where: { companyId }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
    db.membership.findMany({
      where: { companyId, active: true },
      select: { userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 200,
    }),
    db.customerTag.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      include: { _count: { select: { links: true } } },
    }),
    db.customerTagLink.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      skip: (linksPage - 1) * LINKS_PAGE_SIZE,
      take: LINKS_PAGE_SIZE,
      include: {
        customer: { select: { name: true } },
        tag: { select: { name: true, color: true } },
      },
    }),
    db.customerTagLink.count({ where: { companyId } }),
    db.crmOpportunity.aggregate({
      where: { companyId, stage: { notIn: TERMINAL } },
      _sum: { valueCents: true },
      _count: { _all: true },
    }),
    db.crmOpportunity.count({ where: { companyId, stage: "GANHO", closedAt: { gte: monthStart } } }),
  ]);

  const members = memberships.map((membership) => ({
    id: membership.userId,
    name: membership.user.name,
  }));
  const openCount = openAgg._count._all;
  const openValue = openAgg._sum.valueCents ?? 0;
  const stageStats = new Map(
    stageGroups.map((group) => [
      group.stage,
      { count: group._count._all, value: group._sum.valueCents ?? 0 },
    ]),
  );
  const wonCount = stageStats.get("GANHO")?.count ?? 0;
  const lostCount = stageStats.get("PERDIDO")?.count ?? 0;
  const conversion = wonCount + lostCount > 0 ? Math.round((wonCount / (wonCount + lostCount)) * 100) : null;
  const pipelineParams = { linksPage: linksPage > 1 ? String(linksPage) : undefined };
  const linksParams = { page: page > 1 ? String(page) : undefined };

  return (
    <div className="space-y-4">
      <PageHeader
        title="CRM"
        description="Pipeline de oportunidades por cliente e segmentação com tags."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Oportunidades abertas" value={String(openCount)} tone="brand" />
        <StatTile label="Valor em negociação" value={formatCurrency(openValue)} />
        <StatTile label="Ganhas no mês" value={String(wonMonth)} tone="success" />
        <StatTile
          label="Conversão histórica"
          value={conversion === null ? "—" : `${conversion}%`}
          hint={conversion === null ? "Sem oportunidades decididas" : `${wonCount} ganhas · ${lostCount} perdidas`}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target size={15} className="text-muted" aria-hidden /> Nova oportunidade
            </CardTitle>
          </CardHeader>
          <CardBody>
            <OpportunityForm customers={customers} members={members} />
          </CardBody>
        </Card>

        <div className="grid gap-4 sm:grid-cols-2">
          {STAGES.map((stage) => {
            const stageItems = opportunities.filter((o) => o.stage === stage);
            const stats = stageStats.get(stage) ?? { count: 0, value: 0 };
            return (
              <Card key={stage}>
                <CardHeader className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={stageTone[stage]}>{crmStageLabel[stage]}</Badge>
                    <span className="text-[11px] text-muted">{stats.count} · {formatCurrency(stats.value)}</span>
                  </div>
                </CardHeader>
                <CardBody className="space-y-2.5 px-4 py-3">
                  {stageItems.length === 0 ? (
                    <p className="text-[11.5px] text-muted">
                      {stats.count > 0
                        ? "Nenhuma oportunidade neste estágio nesta página."
                        : "Nenhuma oportunidade neste estágio."}
                    </p>
                  ) : (
                    stageItems.map((opportunity) => (
                      <div key={opportunity.id} className="rounded-lg border border-line p-2.5">
                        <p className="text-[12.5px] font-medium text-ink">{opportunity.title}</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {opportunity.customer.name}
                          {opportunity.owner ? ` · ${opportunity.owner.name}` : ""}
                        </p>
                        <p className="mt-1 text-[11.5px] font-medium tabular-nums text-ink">
                          {formatCurrency(opportunity.valueCents)} · {opportunity.probability}%
                          {opportunity.expectedCloseDate ? ` · previsão ${formatDate(opportunity.expectedCloseDate)}` : ""}
                        </p>
                        {opportunity.source ? <p className="text-[10.5px] text-muted">Origem: {opportunity.source}</p> : null}
                        <form action={updateOpportunityStageAction} className="mt-2 flex items-center gap-1.5">
                          <input type="hidden" name="id" value={opportunity.id} />
                          <select
                            name="stage"
                            defaultValue={opportunity.stage}
                            aria-label={`Mover ${opportunity.title}`}
                            className="h-7 flex-1 rounded-md border border-line bg-white px-1.5 text-[11px] text-ink"
                          >
                            {STAGES.map((option) => (
                              <option key={option} value={option}>
                                {crmStageLabel[option]}
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            className="h-7 rounded-md border border-line px-2 text-[11px] font-medium text-slate-600 hover:bg-surface"
                          >
                            Mover
                          </button>
                        </form>
                      </div>
                    ))
                  )}
                </CardBody>
              </Card>
            );
          })}
        </div>
      </div>

      {opportunitiesTotal > PAGE_SIZE ? (
        <div className="overflow-hidden rounded-card border border-line bg-white shadow-card">
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={opportunitiesTotal}
            basePath="/crm"
            params={pipelineParams}
          />
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Tags size={15} className="text-muted" aria-hidden /> Tags de clientes
            </CardTitle>
            <p className="mt-0.5 text-[12px] text-muted">Crie tags e aplique aos clientes para segmentar a base.</p>
          </div>
        </CardHeader>
        <CardBody className="space-y-4">
          <TagForms customers={customers} tags={tags.map((t) => ({ id: t.id, name: t.name, color: t.color }))} />

          {tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden />
                  {tag.name}
                  <span className="text-muted">({tag._count.links})</span>
                </span>
              ))}
            </div>
          ) : null}

          {links.length === 0 ? (
            <p className="text-[12px] text-muted">Nenhuma tag aplicada ainda.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {links.map((link) => (
                <li key={link.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12px]">
                  <span className="font-medium text-ink">{link.customer.name}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[10.5px] text-slate-700">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: link.tag.color }} aria-hidden />
                    {link.tag.name}
                  </span>
                  <form action={removeCustomerTagAction} className="ml-auto">
                    <input type="hidden" name="customerId" value={link.customerId} />
                    <input type="hidden" name="tagId" value={link.tagId} />
                    <button
                      type="submit"
                      className="rounded-md border border-line px-2 py-0.5 text-[10.5px] font-medium text-muted hover:bg-surface"
                    >
                      Remover
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
        {linksTotal > LINKS_PAGE_SIZE ? (
          <Pagination
            page={linksPage}
            pageSize={LINKS_PAGE_SIZE}
            total={linksTotal}
            basePath="/crm"
            params={linksParams}
            pageParam="linksPage"
          />
        ) : null}
      </Card>
    </div>
  );
}
