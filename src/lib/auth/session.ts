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
  if (!session.membership) redirect("/admin");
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
  // Em Vercel, x-real-ip é definido pela infraestrutura. Não confie no
  // primeiro item de x-forwarded-for: um cliente pode tentar injetar esse valor.
  const realIp = h.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 100);

  // Fallback para proxies que acrescentam o IP do cliente ao final da cadeia.
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) {
    const chain = forwarded.split(",").map((value) => value.trim()).filter(Boolean);
    const candidate = chain.at(-1);
    if (candidate) return candidate.slice(0, 100);
  }
  return "local";
}

export async function getUserAgent(): Promise<string> {
  const h = await headers();
  return (h.get("user-agent") || "desconhecido").slice(0, 300);
}
