"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { canAssignRole, canManageMember, canResetMemberCredentials } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { hashPassword, validatePasswordStrength } from "@/lib/auth/password";
import { memberSchema } from "@/lib/validation/operations";
import { toFieldErrors } from "@/lib/validation/form";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import type { ActionState } from "@/lib/action-state";
import type { ModuleKey } from "@prisma/client";

function readModules(formData: FormData): ModuleKey[] {
  const allowed: ModuleKey[] = [
    "AGENDA",
    "ORCAMENTOS",
    "CLIENTES",
    "ESTOQUE",
    "ORDENS",
    "RELATORIOS",
    "IA",
    "FINANCEIRO",
    "CRM",
    "COMPRAS",
    "DOCUMENTOS",
    "WHATSAPP",
  ];
  return allowed.filter((key) => formData.get(`module_${key}`) === "on");
}

export async function createMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = memberSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    role: formData.get("role"),
    password: formData.get("password"),
    jobTitle: formData.get("jobTitle") ?? "",
    modules: readModules(formData),
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const strength = validatePasswordStrength(data.password);
  if (strength) return { fieldErrors: { password: strength } };

  const existingUser = await db.user.findUnique({ where: { email: data.email }, select: { id: true } });
  if (existingUser) return { fieldErrors: { email: "Já existe uma conta com este e-mail." } };

  const role = data.role as "ADMINISTRADOR" | "FUNCIONARIO";
  if (!canAssignRole(session.membership.role, role)) {
    return { fieldErrors: { role: "Somente o proprietário pode criar administradores." } };
  }
  const modules = role === "FUNCIONARIO" ? data.modules : [];
  if (role === "FUNCIONARIO" && modules.length === 0) {
    return { fieldErrors: { modules: "Selecione pelo menos um módulo para o funcionário." } };
  }

  const passwordHash = await hashPassword(data.password);

  let membership;
  try {
    membership = await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name: data.name, email: data.email, passwordHash, status: "ATIVO" },
      });
      return tx.membership.create({
        data: { userId: user.id, companyId, role, jobTitle: data.jobTitle || null, moduleAccess: modules },
      });
    });
  } catch (error) {
    // Dois convites simultâneos com o mesmo e-mail: a checagem acima passa nas
    // duas e o índice único decide. Devolve erro de campo em vez de 500.
    if (isUniqueConstraintError(error)) {
      return { fieldErrors: { email: "Já existe uma conta com este e-mail." } };
    }
    return { error: "Não foi possível criar o acesso. Tente novamente." };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "member.created",
    entity: "Membership",
    entityId: membership.id,
    metadata: { role, modules },
  });

  revalidatePath("/equipe");
  return {
    success: "Acesso criado. Compartilhe o e-mail e a senha com a pessoa por um canal seguro; ela pode trocar a senha em Configurações.",
  };
}

export async function updateMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;
  const membershipId = String(formData.get("membershipId") ?? "");

  const target = await db.membership.findFirst({
    where: { id: membershipId, companyId },
    include: { user: { select: { id: true, name: true } } },
  });
  if (!target) return { error: "Vínculo não encontrado nesta empresa." };

  const allowed = canManageMember({
    actorRole: session.membership.role,
    actorUserId: session.user.id,
    targetUserId: target.userId,
    targetRole: target.role,
  });
  if (!allowed.ok) return { error: allowed.reason };

  const roleRaw = String(formData.get("role") ?? "");
  if (roleRaw !== "ADMINISTRADOR" && roleRaw !== "FUNCIONARIO") {
    return { fieldErrors: { role: "Perfil inválido." } };
  }
  const role = roleRaw as "ADMINISTRADOR" | "FUNCIONARIO";
  if (!canAssignRole(session.membership.role, role)) {
    return { fieldErrors: { role: "Somente o proprietário pode definir o perfil de administrador." } };
  }
  const modules = role === "FUNCIONARIO" ? readModules(formData) : [];
  if (role === "FUNCIONARIO" && modules.length === 0) {
    return { fieldErrors: { modules: "Selecione pelo menos um módulo para o funcionário." } };
  }

  const jobTitle = String(formData.get("jobTitle") ?? "").trim().slice(0, 80);
  const active = formData.get("active") === "on";

  type UpdateResult = { ok: true; deactivatedUserId: string | null } | { ok: false; error: string };

  const updateResult = await db.$transaction(async (tx): Promise<UpdateResult> => {
    // Relê o vínculo dentro da transação: o papel pode ter mudado desde a
    // checagem inicial (ex.: alvo virou proprietário ou foi removido).
    const current = await tx.membership.findFirst({
      where: { id: membershipId, companyId },
      select: { id: true, userId: true, role: true },
    });
    if (!current) return { ok: false, error: "Vínculo não encontrado nesta empresa." };

    const currentAllowed = canManageMember({
      actorRole: session.membership.role,
      actorUserId: session.user.id,
      targetUserId: current.userId,
      targetRole: current.role,
    });
    if (!currentAllowed.ok) return { ok: false, error: currentAllowed.reason };

    // Unassign appointments before deactivating the membership; the database
    // also enforces that every non-null employee belongs to this company.
    if (!active) {
      await tx.appointment.updateMany({
        where: { companyId, employeeId: current.userId },
        data: { employeeId: null },
      });

      await tx.workOrder.updateMany({
        where: { companyId, assigneeId: current.userId },
        data: { assigneeId: null },
      });
    }

    const updated = await tx.membership.updateMany({
      where: { id: membershipId, companyId },
      data: { role, moduleAccess: modules, jobTitle: jobTitle || null, active },
    });
    if (updated.count !== 1) {
      return { ok: false, error: "O vínculo foi alterado por outra operação. Atualize a página e tente novamente." };
    }

    if (!active) {
      // Encerra somente as sessões vinculadas a esta empresa, na MESMA transação
      // da desativação. Se a pessoa também atua em outra empresa, a sessão de
      // lá não pode ser derrubada por um gestor de fora.
      await tx.session.deleteMany({
        where: { userId: current.userId, activeCompanyId: companyId },
      });
    }
    return { ok: true, deactivatedUserId: !active ? current.userId : null };
  });

  if (!updateResult.ok) return { error: updateResult.error };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "member.updated",
    entity: "Membership",
    entityId: membershipId,
    metadata: { role, modules, active },
  });

  revalidatePath("/equipe");
  return { success: "Acesso atualizado." };
}

export async function resetMemberPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;
  const membershipId = String(formData.get("membershipId") ?? "");
  const password = String(formData.get("password") ?? "");

  const userSelect = {
    id: true,
    status: true,
    isPlatformAdmin: true,
    memberships: {
      where: { active: true, companyId: { not: companyId } },
      select: { id: true },
      take: 1,
    },
  } as const;

  const target = await db.membership.findFirst({
    where: { id: membershipId, companyId },
    include: { user: { select: userSelect } },
  });
  if (!target) return { error: "Vínculo não encontrado nesta empresa." };

  // Redefinir senha é takeover de conta global: precisa das mesmas regras de
  // papel e não pode atingir conta inativa, de outra empresa ou admin global.
  const allowed = canResetMemberCredentials({
    actorRole: session.membership.role,
    actorUserId: session.user.id,
    targetUserId: target.userId,
    targetRole: target.role,
    targetMembershipActive: target.active,
    targetUserActive: target.user.status === "ATIVO",
    targetIsPlatformAdmin: target.user.isPlatformAdmin,
    targetHasOtherActiveMembership: target.user.memberships.length > 0,
  });
  if (!allowed.ok) {
    return {
      error:
        target.userId === session.user.id
          ? "Altere sua própria senha em Configurações, informando a senha atual."
          : allowed.reason,
    };
  }

  const strength = validatePasswordStrength(password);
  if (strength) return { fieldErrors: { password: strength } };

  const passwordHash = await hashPassword(password);
  const reset = await db.$transaction(async (tx) => {
    // Relê dentro da transação para não confiar em estado que pode ter mudado
    // entre a checagem e a gravação (ex.: vínculo desativado nesse intervalo).
    const current = await tx.membership.findFirst({
      where: { id: membershipId, companyId },
      include: { user: { select: userSelect } },
    });
    if (!current) return { ok: false as const, reason: "Vínculo não encontrado nesta empresa." };

    const currentAllowed = canResetMemberCredentials({
      actorRole: session.membership.role,
      actorUserId: session.user.id,
      targetUserId: current.userId,
      targetRole: current.role,
      targetMembershipActive: current.active,
      targetUserActive: current.user.status === "ATIVO",
      targetIsPlatformAdmin: current.user.isPlatformAdmin,
      targetHasOtherActiveMembership: current.user.memberships.length > 0,
    });
    if (!currentAllowed.ok) return { ok: false as const, reason: currentAllowed.reason };

    const updated = await tx.user.updateMany({
      where: { id: current.userId, status: "ATIVO", isPlatformAdmin: false },
      data: { passwordHash },
    });
    if (updated.count !== 1) {
      return { ok: false as const, reason: "Não foi possível redefinir a senha desta conta agora." };
    }
    // Sem outro vínculo ativo, todas as sessões desta conta pertencem a esta empresa.
    await tx.session.deleteMany({ where: { userId: current.userId } });
    return { ok: true as const, userId: current.userId };
  });
  if (!reset.ok) return { error: reset.reason };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "member.password_reset",
    entity: "User",
    entityId: reset.userId,
  });

  revalidatePath("/equipe");
  return { success: "Senha redefinida. Compartilhe a nova senha por um canal seguro." };
}
