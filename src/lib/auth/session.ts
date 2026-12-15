import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Company, CompanyModule, CompanySettings, Membership, ModuleKey, Subscription, User } from "@prisma/client";
import { db } from "@/lib/db";
import { SESSION_COOKIE, SUBSCRIPTION_GRACE_DAYS, PREVIEW_ACCESS_OVERRIDE } from "@/lib/config";
import { hashToken } from "@/lib/auth/tokens";
import { canAccessModule } from "@/lib/permissions";
import { hasActiveAccess } from "@/lib/payments/billing-rules";
import { resolveClientIp } from "@/lib/security/client-ip";

export type SessionMembership = Membership & {
  company: Company & { settings: CompanySettings | null; modules: CompanyModule[] };
};

export type AuthSession = {
  sessionId: string;
  user: User;
  membership: SessionMembership | null;
  subscription: Subscription | null;
};

/**
 * Lê o cookie opaco, valida o hash no banco e devolve usuário + empresa ativa.
 * Nenhum dado de permissão vem do navegador.
 */
export const getSession = cache(async (): Promise<AuthSession | null> => {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE)?.value;
  if (!raw) return null;

  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(raw) },
    include: { user: true },
  });

  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  if (session.user.status !== "ATIVO") return null;

  let membership: SessionMembership | null = null;

  if (session.activeCompanyId) {
    membership = await db.membership.findFirst({
      where: { userId: session.userId, companyId: session.activeCompanyId, active: true },
      include: { company: { include: { settings: true, modules: true } } },
    });
  }

  if (!membership) {
    membership = await db.membership.findFirst({
      where: { userId: session.userId, active: true },
      include: { company: { include: { settings: true, modules: true } } },
      orderBy: { createdAt: "asc" },
    });
  }

  const subscription = membership
    ? await db.subscription.findUnique({ where: { companyId: membership.company.id } })
    : null;

  return { sessionId: session.id, user: session.user, membership, subscription };
});

export async function requireUser(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export async function requireMembership(): Promise<AuthSession & { membership: SessionMembership }> {
  const session = await requireUser();
  if (!session.membership) {
    // Sem vínculo ativo: administrador da plataforma vai para o admin; qualquer
    // outro usuário volta ao login. Redirecionar para /admin aqui criava um
    // loop (/painel → /admin → /painel) para quem não é administrador global.
    redirect(session.user.isPlatformAdmin ? "/admin" : "/login?erro=sem-vinculo");
  }
  return session as AuthSession & { membership: SessionMembership };
}

// Regras puras ficam em @/lib/permissions (testáveis sem banco).
export {
  isOwner,
  isManager,
  moduleEnabled,
  canAccessModule,
  safeNextPath,
  type CompanyRoleLike,
} from "@/lib/permissions";

export function assertModule(membership: SessionMembership, key: ModuleKey): void {
  if (!canAccessModule(membership, key)) {
    redirect("/painel?erro=Sem+permissao+para+acessar+esse+modulo");
  }
}

export async function requirePlatformAdmin(): Promise<AuthSession> {
  const session = await requireUser();
  if (!session.user.isPlatformAdmin) redirect("/painel");
  return session;
}

export async function requireActiveSubscription(): Promise<AuthSession & { membership: SessionMembership; subscription: Subscription }> {
  const session = await requireMembership();
  const sub = session.subscription;
  if (!PREVIEW_ACCESS_OVERRIDE && (!sub || sub.status !== "ATIVA" || !hasActiveAccess(sub, new Date(), SUBSCRIPTION_GRACE_DAYS))) {
    redirect("/assinatura");
  }
  return session as AuthSession & { membership: SessionMembership; subscription: Subscription };
}

export async function getClientIp(): Promise<string> {
  const h = await headers();
  // Só confia nos cabeçalhos de proxy na Vercel (onde a infraestrutura os
  // define) ou em instalação própria que declare um proxy confiável.
  // Detalhes e regra de validação em @/lib/security/client-ip.
  return resolveClientIp({
    vercel: process.env.VERCEL === "1",
    trustProxy: process.env.TRUST_PROXY === "1",
    realIp: h.get("x-real-ip"),
    forwardedFor: h.get("x-forwarded-for"),
  });
}

export async function getUserAgent(): Promise<string> {
  const h = await headers();
  return (h.get("user-agent") || "desconhecido").slice(0, 300);
}
