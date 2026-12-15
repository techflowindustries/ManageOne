import { notFound } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { parseIdentityVerificationMetadata } from "@/lib/privacy-identity";

type Context = { params: Promise<{ id: string }> };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}
function date(value: Date | null) {
  return value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(value) : "—";
}
function protocol(id: string, createdAt: Date) {
  return `LGPD-${createdAt.getFullYear()}-${id.slice(-8).toUpperCase()}`;
}

export async function GET(_request: Request, { params }: Context) {
  await requirePlatformAdmin();
  const { id } = await params;
  const request = await db.dataRequest.findUnique({
    where: { id },
    include: { company: { select: { name: true } } },
  });
  if (!request) notFound();
  const verified = Boolean(request.identityVerifiedAt);

  const events = await db.auditLog.findMany({
    where: { entity: "DataRequest", entityId: request.id, action: { startsWith: "privacy_request." } },
    select: { action: true, createdAt: true, metadata: true, actor: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  const verification = parseIdentityVerificationMetadata(
    events.find((event) => event.action === "privacy_request.identity_verified")?.metadata,
  );
  const eventNames: Record<string, string> = {
    "privacy_request.identity_verified": "Identidade verificada",
    "privacy_request.completed": "Solicitação concluída",
    "privacy_request.rejected": "Solicitação recusada",
  };
  const statusNames: Record<string, string> = {
    ABERTA: "Aguardando verificação", EM_ANALISE: "Em análise", CONCLUIDA: "Concluída", RECUSADA: "Recusada",
  };
  const typeNames: Record<string, string> = {
    ACESSO: "Acesso", CORRECAO: "Correção", EXCLUSAO: "Exclusão", PORTABILIDADE: "Portabilidade",
  };
  const target = new Date(request.createdAt);
  target.setDate(target.getDate() + 15);
  const history = events
    .map((event) => {
      const detail = event.action === "privacy_request.identity_verified" ? parseIdentityVerificationMetadata(event.metadata) : null;
      const extra = detail
        ? `<br><span>Método: ${escapeHtml(detail.methodLabel)}${detail.evidence ? ` · Evidência: ${escapeHtml(detail.evidence)}` : ""}</span>`
        : "";
      return `<li><strong>${escapeHtml(eventNames[event.action] ?? event.action)}</strong><br><span>${escapeHtml(date(event.createdAt))} · ${escapeHtml(event.actor?.name ?? event.actor?.email ?? "Administrador")}</span>${extra}</li>`;
    })
    .join("");
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Comprovante ${escapeHtml(protocol(request.id, request.createdAt))}</title>
<style>
*{box-sizing:border-box}body{font:14px/1.55 Arial,sans-serif;color:#172033;margin:0;background:#f4f6fa}.sheet{max-width:820px;margin:32px auto;background:#fff;padding:42px;border:1px solid #dce2ea;border-radius:12px}.top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:2px solid #172033;padding-bottom:20px;margin-bottom:24px}h1{font-size:22px;margin:0 0 6px}.muted{color:#64748b;font-size:12px}.protocol{font-weight:700;font-size:16px}section{margin:22px 0}h2{font-size:14px;text-transform:uppercase;letter-spacing:.05em;color:#475569;border-bottom:1px solid #e2e8f0;padding-bottom:7px}dl{display:grid;grid-template-columns:1fr 1fr;gap:14px 24px}dt{font-size:11px;color:#64748b}dd{margin:3px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}ul{padding-left:20px}li{margin:10px 0}li span{font-size:12px;color:#64748b}.notice{padding:12px;background:#f1f5f9;border-radius:8px;font-size:12px}.actions{max-width:820px;margin:0 auto 24px;display:flex;justify-content:flex-end;gap:10px}button{border:0;border-radius:7px;padding:10px 16px;background:#172033;color:white;font-weight:600;cursor:pointer}@media print{body{background:white}.sheet{margin:0 auto;border:0;border-radius:0;padding:20px;max-width:none}.actions{display:none}@page{size:A4;margin:14mm}}
</style></head><body><div class="actions"><button onclick="window.print()">Imprimir / Salvar como PDF</button></div><main class="sheet">
<div class="top"><div><h1>Comprovante de solicitação LGPD</h1><div class="muted">Manage One · Registro administrativo</div></div><div class="protocol">${escapeHtml(protocol(request.id, request.createdAt))}</div></div>
<section><h2>Identificação do pedido</h2><dl>
<div><dt>Titular informado</dt><dd>${escapeHtml(request.name)}</dd></div><div><dt>E-mail informado</dt><dd>${escapeHtml(request.email)}</dd></div>
<div><dt>Tipo de solicitação</dt><dd>${escapeHtml(typeNames[request.type] ?? request.type)}</dd></div><div><dt>Status</dt><dd>${escapeHtml(statusNames[request.status] ?? request.status)}</dd></div>
<div><dt>Empresa vinculada</dt><dd>${escapeHtml(request.company?.name ?? "Solicitação geral")}</dd></div><div><dt>Recebida em</dt><dd>${escapeHtml(date(request.createdAt))}</dd></div>
<div><dt>Identidade verificada em</dt><dd>${escapeHtml(date(request.identityVerifiedAt))}</dd></div><div><dt>Método de verificação</dt><dd>${escapeHtml(verification?.methodLabel ?? (verified ? "Método não registrado" : "—"))}</dd></div>
<div><dt>Evidência resumida da verificação</dt><dd>${escapeHtml(verification?.evidence || (verified ? "Evidência não registrada" : "—"))}</dd></div><div><dt>Decisão registrada em</dt><dd>${escapeHtml(date(request.resolvedAt))}</dd></div>
<div><dt>Meta operacional interna (15 dias)</dt><dd>${escapeHtml(date(target))}</dd></div>
</dl></section>
<section><h2>Descrição apresentada</h2><p>${escapeHtml(request.details)}</p></section>
<section><h2>Registro da análise / resposta</h2><p>${escapeHtml(request.notes ?? "Ainda não há decisão registrada.")}</p></section>
<section><h2>Histórico de auditoria</h2>${history ? `<ul>${history}</ul>` : "<p>Nenhum evento de auditoria registrado.</p>"}</section>
<p class="notice">Este comprovante registra informações administrativas disponíveis no momento da emissão. A meta de 15 dias é interna e não representa prazo legal universal. A conclusão administrativa, por si só, não comprova execução de exclusão, portabilidade ou alteração de dados. Documento restrito: contém dados pessoais e deve ser compartilhado apenas com pessoas autorizadas.</p>
</main></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}
