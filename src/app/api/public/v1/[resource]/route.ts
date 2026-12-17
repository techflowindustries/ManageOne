import { NextResponse } from "next/server";
import {
  PUBLIC_API_RESOURCES,
  authenticatePublicApiRequest,
  fetchPublicApiResource,
  isPublicApiResource,
  parsePublicApiLimit,
} from "@/lib/services/public-api";

/**
 * API pública v1 (Etapa 8) — somente leitura.
 *
 * `GET /api/public/v1/<resource>?limit=50`
 *
 * Autenticação: `Authorization: Bearer <chave>` (hash SHA-256 no banco).
 * Recursos: customers, appointments, quotes, orders, products, summary.
 * Nunca aceita `companyId` da requisição: a empresa vem sempre da chave.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "cache-control": "no-store" } as const;

function json(payload: Record<string, unknown>, status = 200, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(payload, { status, headers: { ...NO_STORE, ...extraHeaders } });
}

/**
 * Pré-voo sem CORS permissivo: a API é somente leitura com Bearer e foi feita
 * para integrações servidor a servidor. Sem `Access-Control-Allow-Origin`, o
 * navegador bloqueia chamadas cross-origin de terceiros.
 */
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { ...NO_STORE, allow: "GET, OPTIONS" },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  const auth = await authenticatePublicApiRequest(request);
  if (!auth.ok) {
    const headers: Record<string, string> = auth.retryAfter
      ? { "retry-after": String(auth.retryAfter) }
      : {};
    return json({ error: auth.error }, auth.status, headers);
  }

  const { resource } = await context.params;
  if (!isPublicApiResource(resource)) {
    return json({ error: "not_found" }, 404);
  }

  const definition = PUBLIC_API_RESOURCES[resource];
  if (!auth.key.scopes.includes(definition.scope)) {
    return json({ error: "insufficient_scope", requiredScope: definition.scope }, 403);
  }

  const limit = parsePublicApiLimit(new URL(request.url).searchParams.get("limit"));
  if (limit === null) {
    return json({ error: "invalid_limit", maxLimit: 100 }, 400);
  }

  try {
    const data = await fetchPublicApiResource(resource, auth.key.companyId, limit);
    return json({ data, meta: { resource, limit } });
  } catch (error) {
    console.error("[public-api] falha ao consultar recurso", {
      resource,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return json({ error: "internal_error" }, 500);
  }
}
