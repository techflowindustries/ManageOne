import "server-only";
import { NextResponse } from "next/server";
import { getSession, type AuthSession, type SessionMembership } from "@/lib/auth/session";
import { canAccessModule } from "@/lib/permissions";
import { hasActiveAccess } from "@/lib/payments/billing-rules";
import { PREVIEW_ACCESS_OVERRIDE, SUBSCRIPTION_GRACE_DAYS } from "@/lib/config";
import { aiContextFromSession } from "@/lib/services/ai";
import type { AiTenantContext } from "@/lib/ai/registry";

export type AuthenticatedAiApiContext = {
  session: AuthSession & { membership: SessionMembership };
  ctx: AiTenantContext;
};

const NO_STORE = { "cache-control": "no-store" } as const;

export function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * Autenticação e autorização estrita no servidor para os endpoints `/api/ai/*`.
 * Retorna 401/403 em JSON (sem redirecionar para HTML) e monta o contexto
 * exclusivamente a partir da sessão autenticada.
 */
export async function requireAiApiSession(): Promise<
  | { ok: true; data: AuthenticatedAiApiContext }
  | { ok: false; response: NextResponse }
> {
  const session = await getSession();
  if (!session) {
    return {
      ok: false,
      response: jsonNoStore(
        { ok: false, code: "UNAUTHENTICATED", message: "Autenticação obrigatória." },
        401,
      ),
    };
  }

  if (!session.membership) {
    return {
      ok: false,
      response: jsonNoStore(
        { ok: false, code: "FORBIDDEN", message: "Nenhuma empresa ativa vinculada à sessão." },
        403,
      ),
    };
  }

  const sub = session.subscription;
  if (
    !PREVIEW_ACCESS_OVERRIDE &&
    (!sub || sub.status !== "ATIVA" || !hasActiveAccess(sub, new Date(), SUBSCRIPTION_GRACE_DAYS))
  ) {
    return {
      ok: false,
      response: jsonNoStore(
        { ok: false, code: "FORBIDDEN", message: "Assinatura inativa para acesso à IA." },
        403,
      ),
    };
  }

  if (!canAccessModule(session.membership, "IA")) {
    return {
      ok: false,
      response: jsonNoStore(
        { ok: false, code: "FORBIDDEN", message: "Módulo de IA não liberado para o seu perfil." },
        403,
      ),
    };
  }

  const authSession = session as AuthSession & { membership: SessionMembership };
  const ctx = aiContextFromSession(authSession);

  return { ok: true, data: { session: authSession, ctx } };
}
