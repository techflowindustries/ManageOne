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

const labels: Record<string, string> = {
  ACESSO: "Acesso", CORRECAO: "Correção", EXCLUSAO: "Exclusão", PORTABILIDADE: "Portabilidade",
};
const statusLabels: Record<string, string> = {
  ABERTA: "Aguardando identidade", EM_ANALISE: "Em análise", CONCLUIDA: "Concluída", RECUSADA: "Recusada",
};
const tones: Record<string, "warning" | "brand" | "success" | "danger"> = {
  ABERTA: "warning", EM_ANALISE: "brand", CONCLUIDA: "success", RECUSADA: "danger",
};

export default async function AdminDataRequestsPage() {
  await requirePlatformAdmin();
  const [requests, openCount, reviewCount, completedCount] = await Promise.all([
    db.dataRequest.findMany({
      select: { id: true, name: true, email: true, type: true, status: true, createdAt: true, identityVerifiedAt: true, company: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.dataRequest.count({ where: { status: "ABERTA" } }),
    db.dataRequest.count({ where: { status: "EM_ANALISE" } }),
    db.dataRequest.count({ where: { status: "CONCLUIDA" } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader title="Solicitações LGPD" description="Fila restrita de solicitações de titulares. Verifique a identidade antes de analisar ou concluir qualquer pedido." />
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Aguardando verificação</p><p className="mt-1 text-2xl font-semibold">{openCount}</p></CardBody></Card>
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Em análise</p><p className="mt-1 text-2xl font-semibold">{reviewCount}</p></CardBody></Card>
        <Card><CardBody className="p-4"><p className="text-xs text-muted">Concluídas</p><p className="mt-1 text-2xl font-semibold">{completedCount}</p></CardBody></Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Solicitações recebidas</CardTitle><span className="text-xs text-muted">Até 100 mais recentes</span></CardHeader>
        <Table>
          <THead><TR><TH>Solicitante</TH><TH>Tipo</TH><TH>Empresa vinculada</TH><TH>Recebida</TH><TH>Status</TH><TH className="text-right">Ação</TH></TR></THead>
          <TBody>
            {requests.length ? requests.map((item) => (
              <TR key={item.id}>
                <TD><p className="font-medium">{item.name}</p><p className="text-xs text-muted">{item.email}</p></TD>
                <TD>{labels[item.type] ?? item.type}</TD>
                <TD>{item.company?.name ?? "Conta / solicitação geral"}</TD>
                <TD className="whitespace-nowrap text-xs text-muted">{formatDate(item.createdAt)}</TD>
                <TD><Badge tone={tones[item.status] ?? "neutral"}>{statusLabels[item.status] ?? item.status}</Badge></TD>
                <TD className="text-right"><Link className="text-sm font-medium text-brand hover:underline" href={`/admin/solicitacoes/${item.id}`}>Analisar</Link></TD>
              </TR>
            )) : <TR><TD colSpan={6} className="py-8 text-center text-sm text-muted">Nenhuma solicitação registrada.</TD></TR>}
          </TBody>
        </Table>
      </Card>
      <p className="text-xs leading-relaxed text-muted">A verificação e a decisão ficam registradas na auditoria. Este painel não apaga nem exporta dados automaticamente; pedidos com obrigação legal de retenção exigem análise específica.</p>
    </div>
  );
}
