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
const eventLabels: Record<string, string> = {
  "privacy_request.identity_verified": "Identidade verificada",
  "privacy_request.completed": "Solicitação concluída",
  "privacy_request.rejected": "Solicitação recusada",
};

function protocol(id: string, createdAt: Date) {
  return `LGPD-${createdAt.getFullYear()}-${id.slice(-8).toUpperCase()}`;
}
function internalTarget(createdAt: Date) {
  const target = new Date(createdAt);
  target.setDate(target.getDate() + 15);
  return target;
}

export default async function AdminDataRequestDetailPage({ params }: Props) {
  await requirePlatformAdmin();
  const { id } = await params;
  const request = await db.dataRequest.findUnique({
    where: { id },
    include: { company: { select: { id: true, name: true } } },
  });
  if (!request) notFound();
  const events = await db.auditLog.findMany({
    where: { entity: "DataRequest", entityId: request.id, action: { startsWith: "privacy_request." } },
    select: { action: true, createdAt: true, actor: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });

  const verified = Boolean(request.identityVerifiedAt);
  const final = request.status === "CONCLUIDA" || request.status === "RECUSADA";
  const target = internalTarget(request.createdAt);
  const overdue = target.getTime() < Date.now() && !final;

  return (
    <div className="space-y-4">
      <PageHeader title="Análise da solicitação" description={`Protocolo ${protocol(request.id, request.createdAt)} · recebida em ${formatDate(request.createdAt)}`} />
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/solicitacoes" className="text-sm font-medium text-brand hover:underline">← Voltar à fila</Link>
        <Link href={`/admin/solicitacoes/${request.id}/comprovante`} target="_blank" className="text-sm font-medium text-brand hover:underline">Abrir comprovante / Salvar como PDF ↗</Link>
      </div>
      <Card>
        <CardHeader><CardTitle>Dados do pedido</CardTitle><Badge tone={final ? (request.status === "CONCLUIDA" ? "success" : "danger") : verified ? "brand" : "warning"}>{statuses[request.status]}</Badge></CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <div><p className="text-xs text-muted">Protocolo</p><p className="font-medium">{protocol(request.id, request.createdAt)}</p></div>
          <div><p className="text-xs text-muted">Meta operacional interna (15 dias)</p><p className={overdue ? "font-semibold text-red-700" : "font-medium"}>{formatDate(target)}{overdue ? " · Atrasada" : ""}</p></div>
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
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted">A conclusão fica bloqueada até a verificação da identidade. A recusa pode ser registrada desde já (ex.: pedido fraudulento ou duplicado).</p>
              <form action={resolveDataRequestAction} className="space-y-3">
                <input type="hidden" name="requestId" value={request.id} />
                <input type="hidden" name="status" value="RECUSADA" />
                <label className="block text-sm font-medium">Justificativa da recusa
                  <textarea name="notes" required minLength={10} maxLength={2000} rows={3} className="mt-1 block w-full rounded-md border border-line bg-white p-3 text-sm" placeholder="Descreva o fundamento da recusa. Não inclua senhas, documentos completos ou dados desnecessários." />
                </label>
                <button className="rounded-md border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50" type="submit">Recusar solicitação</button>
              </form>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader><CardTitle>Histórico de auditoria</CardTitle><span className="text-xs text-muted">{events.length} evento(s)</span></CardHeader>
        <CardBody>
          {events.length ? <ol className="space-y-3">{events.map((event, index) => (
            <li key={`${event.action}-${event.createdAt.toISOString()}-${index}`} className="border-l-2 border-line pl-3">
              <p className="text-sm font-medium">{eventLabels[event.action] ?? event.action}</p>
              <p className="text-xs text-muted">{formatDate(event.createdAt)} · {event.actor?.name ?? event.actor?.email ?? "Administrador"}</p>
            </li>
          ))}</ol> : <p className="text-sm text-muted">Nenhum evento de auditoria disponível para esta solicitação.</p>}
        </CardBody>
      </Card>
      <p className="text-xs leading-relaxed text-muted">A meta de 15 dias é operacional e não substitui a análise dos prazos legais aplicáveis. Este registro documenta a análise administrativa. A conclusão não executa automaticamente exclusão, portabilidade ou alteração de dados; a providência material deve ser realizada separadamente.</p>
    </div>
  );
}
