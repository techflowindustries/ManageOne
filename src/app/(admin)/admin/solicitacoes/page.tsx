import type { Metadata } from "next";
import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Solicitações LGPD" };

type Props = { searchParams: Promise<{ status?: string; type?: string }> };
const labels: Record<string, string> = {
  ACESSO: "Acesso", CORRECAO: "Correção", EXCLUSAO: "Exclusão", PORTABILIDADE: "Portabilidade",
};
const statusLabels: Record<string, string> = {
  ABERTA: "Aguardando identidade", EM_ANALISE: "Em análise", CONCLUIDA: "Concluída", RECUSADA: "Recusada",
};
const tones: Record<string, "warning" | "brand" | "success" | "danger"> = {
  ABERTA: "warning", EM_ANALISE: "brand", CONCLUIDA: "success", RECUSADA: "danger",
};
const validStatuses = ["ABERTA", "EM_ANALISE", "CONCLUIDA", "RECUSADA"];
const validTypes = ["ACESSO", "CORRECAO", "EXCLUSAO", "PORTABILIDADE"];

function protocol(id: string, createdAt: Date) {
  return `LGPD-${createdAt.getFullYear()}-${id.slice(-8).toUpperCase()}`;
}
function dueDate(createdAt: Date) {
  const due = new Date(createdAt);
  due.setDate(due.getDate() + 15);
  return due;
}

export default async function AdminDataRequestsPage({ searchParams }: Props) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const status = validStatuses.includes(params.status ?? "") ? params.status : undefined;
  const type = validTypes.includes(params.type ?? "") ? params.type : undefined;
  const where = { ...(status ? { status: status as "ABERTA" | "EM_ANALISE" | "CONCLUIDA" | "RECUSADA" } : {}), ...(type ? { type: type as "ACESSO" | "CORRECAO" | "EXCLUSAO" | "PORTABILIDADE" } : {}) };
  const [requests, openCount, reviewCount, completedCount, rejectedCount] = await Promise.all([
    db.dataRequest.findMany({
      where,
      select: { id: true, name: true, email: true, type: true, status: true, createdAt: true, identityVerifiedAt: true, company: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.dataRequest.count({ where: { status: "ABERTA" } }),
    db.dataRequest.count({ where: { status: "EM_ANALISE" } }),
    db.dataRequest.count({ where: { status: "CONCLUIDA" } }),
    db.dataRequest.count({ where: { status: "RECUSADA" } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader title="Solicitações LGPD" description="Fila restrita de solicitações de titulares. Verifique a identidade antes de analisar ou concluir qualquer pedido." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Aguardando identidade</p><p className="mt-1 text-2xl font-semibold">{openCount}</p></CardBody></Card>
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Em análise</p><p className="mt-1 text-2xl font-semibold">{reviewCount}</p></CardBody></Card>
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Concluídas</p><p className="mt-1 text-2xl font-semibold">{completedCount}</p></CardBody></Card>
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Recusadas</p><p className="mt-1 text-2xl font-semibold">{rejectedCount}</p></CardBody></Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Filtrar solicitações</CardTitle></CardHeader>
        <CardBody>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">Status
              <select name="status" defaultValue={status ?? ""} className="h-10 rounded-md border border-line bg-white px-3">
                <option value="">Todos</option>
                <option value="ABERTA">Aguardando identidade</option>
                <option value="EM_ANALISE">Em análise</option>
                <option value="CONCLUIDA">Concluídas</option>
                <option value="RECUSADA">Recusadas</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">Tipo
              <select name="type" defaultValue={type ?? ""} className="h-10 rounded-md border border-line bg-white px-3">
                <option value="">Todos</option>
                <option value="ACESSO">Acesso</option>
                <option value="CORRECAO">Correção</option>
                <option value="EXCLUSAO">Exclusão</option>
                <option value="PORTABILIDADE">Portabilidade</option>
              </select>
            </label>
            <button className="h-10 rounded-md bg-ink px-4 text-sm font-medium text-white" type="submit">Aplicar filtros</button>
            <Link href="/admin/solicitacoes" className="h-10 rounded-md border border-line px-4 py-2 text-sm">Limpar</Link>
          </form>
        </CardBody>
      </Card>
      <Card>
        <CardHeader><CardTitle>Solicitações recebidas</CardTitle><span className="text-xs text-muted">Até 100 resultados · mais recentes primeiro</span></CardHeader>
        <Table>
          <THead><TR><TH>Protocolo / solicitante</TH><TH>Tipo</TH><TH>Recebida</TH><TH>Meta interna</TH><TH>Status</TH><TH className="text-right">Ação</TH></TR></THead>
          <TBody>
            {requests.length ? requests.map((item) => {
              const due = dueDate(item.createdAt);
              const overdue = due.getTime() < Date.now() && !["CONCLUIDA", "RECUSADA"].includes(item.status);
              return (
                <TR key={item.id}>
                  <TD><p className="font-medium">{protocol(item.id, item.createdAt)}</p><p className="text-xs text-muted">{item.name} · {item.email}</p><p className="text-xs text-muted">{item.company?.name ?? "Solicitação geral"}</p></TD>
                  <TD>{labels[item.type] ?? item.type}</TD>
                  <TD className="whitespace-nowrap text-xs text-muted">{formatDate(item.createdAt)}</TD>
                  <TD className="whitespace-nowrap text-xs"><span className={overdue ? "font-semibold text-red-700" : "text-muted"}>{formatDate(due)}</span>{overdue ? <span className="block text-red-700">Atrasada</span> : null}</TD>
                  <TD><Badge tone={tones[item.status] ?? "neutral"}>{statusLabels[item.status] ?? item.status}</Badge></TD>
                  <TD className="text-right"><Link className="text-sm font-medium text-brand hover:underline" href={`/admin/solicitacoes/${item.id}`}>Analisar</Link></TD>
                </TR>
              );
            }) : <TR><TD colSpan={6} className="py-8 text-center text-sm text-muted">Nenhuma solicitação encontrada para estes filtros.</TD></TR>}
          </TBody>
        </Table>
      </Card>
      <p className="text-xs leading-relaxed text-muted">A meta de 15 dias é um indicador operacional interno para acompanhamento, não uma afirmação de prazo legal aplicável a todos os tipos de pedido. O prazo jurídico deve ser avaliado conforme o direito exercido e o caso concreto. A fila mostra no máximo 100 registros por consulta.</p>
    </div>
  );
}
