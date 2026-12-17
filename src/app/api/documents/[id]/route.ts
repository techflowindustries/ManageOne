import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { canAccessModule } from "@/lib/permissions";
import { hasActiveAccess } from "@/lib/payments/billing-rules";
import { PREVIEW_ACCESS_OVERRIDE, SUBSCRIPTION_GRACE_DAYS } from "@/lib/config";
import { contentDispositionAttachment, resolveDocumentMimeType } from "@/lib/document-files";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const BASE_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

function jsonError(code: string, message: string, status: number) {
  return Response.json({ ok: false, code, message }, { status, headers: BASE_HEADERS });
}

/**
 * Download autenticado de documentos (Etapa 5).
 * - Sessão + assinatura ativa + módulo DOCUMENTOS.
 * - Consulta sempre filtrando pelo companyId da sessão.
 * - Sempre entregue como anexo, com MIME validado e `no-store`.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!id || id.length > 100) return jsonError("BAD_REQUEST", "Documento inválido.", 400);

  const session = await getSession();
  if (!session) return jsonError("UNAUTHENTICATED", "Autenticação obrigatória.", 401);
  if (!session.membership) return jsonError("FORBIDDEN", "Nenhuma empresa ativa vinculada à sessão.", 403);

  const subscription = session.subscription;
  if (
    !PREVIEW_ACCESS_OVERRIDE &&
    (!subscription || subscription.status !== "ATIVA" || !hasActiveAccess(subscription, new Date(), SUBSCRIPTION_GRACE_DAYS))
  ) {
    return jsonError("FORBIDDEN", "Assinatura inativa.", 403);
  }

  if (!canAccessModule(session.membership, "DOCUMENTOS")) {
    return jsonError("FORBIDDEN", "Módulo de Documentos não liberado para o seu perfil.", 403);
  }

  const companyId = session.membership.companyId;
  const document = await db.document.findFirst({
    where: { id, companyId },
    select: { fileName: true, mimeType: true, content: true, sizeBytes: true },
  });
  if (!document) return jsonError("NOT_FOUND", "Documento não encontrado.", 404);

  const bytes = new Uint8Array(document.content);
  return new Response(bytes, {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      "content-type": resolveDocumentMimeType(document.mimeType),
      "content-length": String(bytes.byteLength),
      "content-disposition": contentDispositionAttachment(document.fileName),
    },
  });
}
