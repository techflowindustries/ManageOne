import type { Metadata } from "next";
import Link from "next/link";
import { LifeBuoy } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { formatDateTime, relativeTime } from "@/lib/format";
import { updateSupportTicketAction } from "../actions";
import type { SupportTicketStatus } from "@prisma/client";

export const metadata: Metadata = { title: "Chamados de suporte" };

type Props = { searchParams: Promise<{ status?: string }> };

const statusLabels: Record<SupportTicketStatus, string> = {
  ABERTO: "Aberto",
  EM_ANDAMENTO: "Em andamento",
  RESOLVIDO: "Resolvido",
};
const statusTones: Record<SupportTicketStatus, "warning" | "brand" | "success"> = {
  ABERTO: "warning",
  EM_ANDAMENTO: "brand",
  RESOLVIDO: "success",
};
const VALID_STATUSES: SupportTicketStatus[] = ["ABERTO", "EM_ANDAMENTO", "RESOLVIDO"];

export default async function AdminSupportTicketsPage({ searchParams }: Props) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const status = params.status && (VALID_STATUSES as string[]).includes(params.status) ? (params.status as SupportTicketStatus) : undefined;

  const [tickets, openCount, progressCount, resolvedCount] = await Promise.all([
    db.supportTicket.findMany({
      where: status ? { status } : {},
      include: {
        company: { select: { name: true } },
        user: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.supportTicket.count({ where: { status: "ABERTO" } }),
    db.supportTicket.count({ where: { status: "EM_ANDAMENTO" } }),
    db.supportTicket.count({ where: { status: "RESOLVIDO" } }),
  ]);

  const tabs: { key?: SupportTicketStatus; label: string; count: number }[] = [
    { label: "Todos", count: openCount + progressCount + resolvedCount },
    { key: "ABERTO", label: "Abertos", count: openCount },
    { key: "EM_ANDAMENTO", label: "Em andamento", count: progressCount },
    { key: "RESOLVIDO", label: "Resolvidos", count: resolvedCount },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Chamados de suporte"
        description="Chamados abertos pelos clientes em /suporte. A fila mostra até 100 registros; o envio de e-mail ao cliente é feito fora do sistema (o aviso ao SUPPORT_EMAIL, quando configurado, sai no momento da abertura)."
      />

      <div className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = status === tab.key;
          return (
            <Link
              key={tab.label}
              href={tab.key ? `/admin/suporte?status=${tab.key}` : "/admin/suporte"}
              className={
                active
                  ? "rounded-md bg-ink px-3 py-1.5 text-sm font-medium text-white"
                  : "rounded-md border border-line bg-white px-3 py-1.5 text-sm font-medium text-ink hover:bg-slate-50"
              }
            >
              {tab.label} <span className={active ? "text-white/70" : "text-muted"}>({tab.count})</span>
            </Link>
          );
        })}
      </div>

      {tickets.length === 0 ? (
        <Card>
          <EmptyState icon={LifeBuoy} title="Nenhum chamado" description="Não há chamados de suporte para estes filtros." />
        </Card>
      ) : (
        <div className="space-y-3">
          {tickets.map((ticket) => {
            const code = ticket.id.slice(-6).toUpperCase();
            return (
              <Card key={ticket.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="flex items-center gap-2"><LifeBuoy size={16} /> {ticket.subject}</CardTitle>
                    <Badge tone={statusTones[ticket.status]}>{statusLabels[ticket.status]}</Badge>
                  </div>
                  <span className="text-xs text-muted" title={formatDateTime(ticket.createdAt)}>
                    {code} · {relativeTime(ticket.createdAt)}
                  </span>
                </CardHeader>
                <CardBody className="space-y-3">
                  <p className="text-xs text-muted">
                    {ticket.company.name} · {ticket.user.name} &lt;{ticket.user.email}&gt; · aberto em {formatDateTime(ticket.createdAt)}
                  </p>
                  <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-relaxed">{ticket.message}</p>

                  {ticket.status === "RESOLVIDO" ? (
                    <div className="rounded-lg border border-line p-3 text-sm">
                      <p className="text-xs text-muted">Resolução registrada</p>
                      <p className="whitespace-pre-wrap">{ticket.resolution ?? "—"}</p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start gap-3">
                      {ticket.status === "ABERTO" ? (
                        <form action={updateSupportTicketAction}>
                          <input type="hidden" name="ticketId" value={ticket.id} />
                          <input type="hidden" name="status" value="EM_ANDAMENTO" />
                          <button type="submit" className="rounded-md border border-line bg-white px-3 py-2 text-sm font-medium text-ink hover:bg-slate-50">
                            Marcar em andamento
                          </button>
                        </form>
                      ) : null}
                      <form action={updateSupportTicketAction} className="flex min-w-[260px] flex-1 flex-col gap-2">
                        <input type="hidden" name="ticketId" value={ticket.id} />
                        <input type="hidden" name="status" value="RESOLVIDO" />
                        <textarea
                          name="resolution"
                          required
                          minLength={10}
                          maxLength={2000}
                          rows={2}
                          placeholder="Resolução resumida (mínimo 10 caracteres). Não inclua senhas ou dados sensíveis."
                          className="w-full rounded-md border border-line bg-white p-2.5 text-sm"
                        />
                        <button type="submit" className="self-start rounded-md bg-ink px-3 py-2 text-sm font-medium text-white hover:bg-slate-700">
                          Resolver chamado
                        </button>
                      </form>
                    </div>
                  )}
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
