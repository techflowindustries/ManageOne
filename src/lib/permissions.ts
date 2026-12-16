import type { ModuleKey } from "@prisma/client";

/**
 * Regras de perfil puras (sem banco e sem cookies), para que possam ser
 * testadas isoladamente e reutilizadas por telas e ações do servidor.
 */
export type CompanyRoleLike = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";

export function isOwner(role: CompanyRoleLike): boolean {
  return role === "PROPRIETARIO";
}

/** Proprietário e administrador gerenciam a empresa; funcionário não. */
export function isManager(role: CompanyRoleLike): boolean {
  return role === "PROPRIETARIO" || role === "ADMINISTRADOR";
}

export type ModuleAccessLike = {
  role: CompanyRoleLike;
  moduleAccess: readonly ModuleKey[];
  company: { modules: ReadonlyArray<{ key: ModuleKey; enabled: boolean }> };
};

/** Módulo desligado pela empresa nunca é acessível, nem pelo proprietário. */
export function moduleEnabled(membership: Pick<ModuleAccessLike, "company">, key: ModuleKey): boolean {
  const row = membership.company.modules.find((m) => m.key === key);
  return row ? row.enabled : true;
}

/** Perfil + liberação individual + módulo ativo. */
export function canAccessModule(membership: ModuleAccessLike, key: ModuleKey): boolean {
  if (!moduleEnabled(membership, key)) return false;
  if (isManager(membership.role)) return true;
  return membership.moduleAccess.includes(key);
}

/** Evita redirecionamento aberto: apenas caminhos internos absolutos. */
export function safeNextPath(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  // Espaços e caracteres de controle são removidos/normalizados por navegadores
  // antes do parse da URL ("/\t/evil.example" vira "//evil.example"), por isso
  // são recusados antes de qualquer outra checagem.
  if (/[\u0000-\u001f\u007f\s]/.test(value)) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (value.includes("\\")) return fallback;
  try {
    const base = "https://manageone.invalid";
    const resolved = new URL(value, base);
    if (resolved.origin !== base) return fallback;
    if (!resolved.pathname.startsWith("/")) return fallback;
  } catch {
    return fallback;
  }
  return value;
}

/**
 * Quem um gestor pode criar/alterar na tela de equipe.
 *
 * - O proprietário não é editável (nem por ele mesmo por aqui).
 * - Ninguém altera o próprio acesso (evita autoelevação e autobloqueio).
 * - Só o proprietário gerencia outros administradores; um administrador
 *   cuida apenas de funcionários. Isso impede que um administrador assuma a
 *   conta do dono redefinindo a senha dele.
 */
export function canManageMember({
  actorRole,
  actorUserId,
  targetUserId,
  targetRole,
}: {
  actorRole: CompanyRoleLike;
  actorUserId: string;
  targetUserId: string;
  targetRole: CompanyRoleLike;
}): { ok: true } | { ok: false; reason: string } {
  if (targetRole === "PROPRIETARIO") {
    return { ok: false, reason: "O proprietário tem acesso total e não pode ser alterado por aqui." };
  }
  if (targetUserId === actorUserId) {
    return { ok: false, reason: "Você não pode alterar o próprio acesso." };
  }
  if (!isManager(actorRole)) {
    return { ok: false, reason: "Ação restrita a proprietário ou administrador." };
  }
  if (actorRole === "ADMINISTRADOR" && targetRole === "ADMINISTRADOR") {
    return { ok: false, reason: "Somente o proprietário gerencia o acesso de administradores." };
  }
  return { ok: true };
}

/**
 * Redefinir a senha de outra pessoa é takeover de conta global (o e-mail é
 * único e pode ter vínculo com mais de uma empresa). Além das regras de papel,
 * exige vínculo ativo nesta empresa e recusa contas que também estejam ativas
 * em outra empresa ou que sejam administradoras da plataforma.
 */
export function canResetMemberCredentials({
  actorRole,
  actorUserId,
  targetUserId,
  targetRole,
  targetMembershipActive,
  targetUserActive,
  targetIsPlatformAdmin,
  targetHasOtherActiveMembership,
}: {
  actorRole: CompanyRoleLike;
  actorUserId: string;
  targetUserId: string;
  targetRole: CompanyRoleLike;
  targetMembershipActive: boolean;
  targetUserActive: boolean;
  targetIsPlatformAdmin: boolean;
  targetHasOtherActiveMembership: boolean;
}): { ok: true } | { ok: false; reason: string } {
  const base = canManageMember({ actorRole, actorUserId, targetUserId, targetRole });
  if (!base.ok) return base;
  if (!targetMembershipActive) {
    return { ok: false, reason: "Este vínculo está inativo. Reative o acesso antes de redefinir a senha." };
  }
  if (!targetUserActive) {
    return { ok: false, reason: "Esta conta de usuário está inativa e não pode ter a senha redefinida." };
  }
  if (targetIsPlatformAdmin) {
    return { ok: false, reason: "A conta de administração da plataforma não pode ser alterada por esta tela." };
  }
  if (targetHasOtherActiveMembership) {
    return {
      ok: false,
      reason:
        "Esta conta também possui acesso ativo em outra empresa. Peça à pessoa para redefinir a senha pelo link de recuperação.",
    };
  }
  return { ok: true };
}

/** Só o proprietário cria administradores; o administrador cria apenas funcionários. */
export function canAssignRole(actorRole: CompanyRoleLike, role: "ADMINISTRADOR" | "FUNCIONARIO"): boolean {
  if (role === "FUNCIONARIO") return isManager(actorRole);
  return isOwner(actorRole);
}
