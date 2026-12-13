import "server-only";
import { redirect } from "next/navigation";
import { requireActiveSubscription, canAccessModule, isManager, type AuthSession, type SessionMembership } from "@/lib/auth/session";
import { moduleLabel } from "@/lib/labels";
import type { ModuleKey } from "@prisma/client";
import type { Subscription } from "@prisma/client";

export type ModuleSession = AuthSession & { membership: SessionMembership; subscription: Subscription };

/**
 * Ponto único de autorização dos módulos operacionais:
 * sessão válida + empresa + assinatura ativa + módulo liberado.
 */
export async function requireModule(key: ModuleKey): Promise<ModuleSession> {
  const session = await requireActiveSubscription();
  if (!canAccessModule(session.membership, key)) {
    redirect(`/painel?erro=Modulo+${encodeURIComponent(moduleLabel[key])}+nao+liberado+para+seu+perfil`);
  }
  return session;
}

export async function requireManager(): Promise<ModuleSession> {
  const session = await requireActiveSubscription();
  if (!isManager(session.membership.role)) {
    redirect("/painel?erro=Acao+restrita+a+proprietario+ou+administrador");
  }
  return session;
}

export function canManage(session: { membership: SessionMembership }): boolean {
  return isManager(session.membership.role);
}
