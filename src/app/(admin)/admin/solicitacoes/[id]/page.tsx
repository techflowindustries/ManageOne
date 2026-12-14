import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatDate } from "@/lib/format";
import { resolveDataRequestAction, verifyDataRequestIdentityAction } from "../../actions";

export const metadata: Metadata = { title: "Analisar solicitação LGPD" };
type Props = { params: Promise<{ id: string }> };

const labels: Record<string, string> = {
  ACESSO: "Acesso aos dados", CORRECAO: "Correção", EXCLUSAO: "Exclusão", PORTABILIDADE: "Portabilidade / exportação",
};
const statuses: Record<string, string> = {
  ABERTA: "Aguardando verificação", EM_ANALISE: "Em análise", CONCLUIDA: "Concluída", RECUSADA: "Recusada",
};

export default async function AdminDataRequestDetailPage({ params }: Props) {
  await requirePlatformAdmin();
  const { id } = await params;
  const request = await db.dataRequest.findUnique({
    where: { id },
    include: { company: { select: { id: true, name: true } } },
  });
  if (!request) notFound();

  const verified = Boolean(request.identityVerifiedAt);
  const final = request.status === "CONCLUIDA" || request.status === "RECUSADA";

  return (
    <div className="space-y-4">
      <PageHeader title="Análise da solicitação" description={`Protocolo ${request.id.slice(-10).toUpperCase()} · recebida em ${formatDate(request.createdAt)}`} />
      <Link href="/admin/solicitacoes" className="text-sm font-medium text-brand hover:underline">← Voltar à fila</Link>
      <Card>
        <CardHeader><CardTitle>Dados do pedido</CardTitle><Badge tone={final ? (request.status === "CONCLUIDA" ? "success" : "danger") : verified ? "brand" : "warning"}>{statuses[request.status]}</Badge></CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <div><p className="text-xs text-muted">Nome informado</p><p className="font-medium">{request.name}</p></div>
          <div><p className="text-xs text-muted">E-mail informado</p><p className="font-medium">{request.email}</p></div>
          <div><p className="text-xs text-muted">Tipo</p><p>{labels[request.type]}</p></div>
          <div><p className="text-xs text-muted">Empresa vinculada</p><p>{request.company?.name ?? "Solicitação geral"}</p></div>
          <div className="sm:col-span-2"><p className="text-xs text-muted">Descrição enviada pelo titular</p><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-relaxed">{request.details}</p></div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader><CardTitle>1. Verificação de identidade</CardTitle><Badge tone={verified ? "success" : "warning"}>{verified ? "Verificada" : "Pendente"}</Badge></CardHeader>
        <CardBody className="space-y-3">
          {verified ? <p className="text-sm text-muted">Identidade marcada como verificada em {request.identityVerifiedAt ? formatDate(request.identityVerifiedAt) : "—"}. A decisão foi registrada por um administrador autenticado.</p> : (
            <form action={verifyDataRequestIdentityAction} className="space-y-3">
              <input type="hidden" name="requestId" value={request.id} />
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="identityConfirmed" required className="mt-1" /><span>Confirmo que a identidade foi verificada por canal apropriado, com evidências suficientes e sem solicitar dados excessivos.</span></label>
              <button className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-slate-700" type="submit">Confirmar identidade e iniciar análise</button>
            </form>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader><CardTitle>2. Registrar decisão</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          {final ? (
            <div className="space-y-2 text-sm"><p>Decisão registrada em {request.resolvedAt ? formatDate(request.resolvedAt) : "—"}.</p><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{request.notes}</p></div>
          ) : verified ? (
            <form action={resolveDataRequestAction} className="space-y-3">
              <input type="hidden" name="requestId" value={request.id} />
              <label className="block text-sm font-medium">Decisão
                <select name="status" required className="mt-1 block h-10 w-full rounded-md border border-line bg-white px-3">
                  <option value="CONCLUIDA">Concluída — resposta/medida realizada</option>
                  <option value="RECUSADA">Recusada — com justificativa</option>
                </select>
              </label>
              <label className="block text-sm font-medium">Registro da análise e resposta
                <textarea name="notes" required minLength={10} maxLength={2000} rows={4} className="mt-1 block w-full rounded-md border border-line bg-white p-3 text-sm" placeholder="Descreva a providência tomada ou o fundamento da recusa. Não inclua senhas, documentos completos ou dados desnecessários." />
              </label>
              <button className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-slate-700" type="submit">Salvar decisão</button>
            </form>
          ) : <p className="text-sm text-muted">A decisão ficará bloqueada até a verificação da identidade.</p>}
        </CardBody>
      </Card>
      <p className="text-xs leading-relaxed text-muted">Este registro documenta a análise administrativa. A conclusão não executa automaticamente exclusão, portabilidade ou alteração de dados. A providência material deve ser realizada separadamente, após avaliar a legitimidade do pedido e eventuais deveres de retenção.</p>
    </div>
  );
}
