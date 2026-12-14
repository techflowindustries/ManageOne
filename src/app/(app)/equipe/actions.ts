"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { canAssignRole, canManageMember } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { hashPassword, validatePasswordStrength } from "@/lib/auth/password";
import { memberSchema } from "@/lib/validation/operations";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";
import type { ModuleKey } from "@prisma/client";

function readModules(formData: FormData): ModuleKey[] {
  const allowed: ModuleKey[] = ["AGENDA", "ORCAMENTOS", "CLIENTES", "ESTOQUE", "ORDENS", "RELATORIOS", "IA"];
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

  const membership = await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name: data.name, email: data.email, passwordHash, status: "ATIVO" },
    });
    return tx.membership.create({
      data: { userId: user.id, companyId, role, jobTitle: data.jobTitle || null, moduleAccess: modules },
    });
  });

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

  await db.$transaction(async (tx) => {
    // Unassign appointments before deactivating the membership; the database
    // also enforces that every non-null employee belongs to this company.
    if (!active) {
      await tx.appointment.updateMany({
        where: { companyId, employeeId: target.userId },
        data: { employeeId: null },
      });

      await tx.workOrder.updateMany({
        where: { companyId, assigneeId: target.userId },
        data: { assigneeId: null },
      });
    }

    await tx.membership.update({
      where: { id: membershipId },
      data: { role, moduleAccess: modules, jobTitle: jobTitle || null, active },
    });
  });

  if (!active) {
    await db.session.deleteMany({ where: { userId: target.userId } });
  }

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

  const target = await db.membership.findFirst({
    where: { id: membershipId, companyId },
    include: { user: { select: { id: true } } },
  });
  if (!target) return { error: "Vínculo não encontrado nesta empresa." };

  // Redefinir senha é takeover de conta: precisa das mesmas regras de papel.
  const allowed = canManageMember({
    actorRole: session.membership.role,
    actorUserId: session.user.id,
    targetUserId: target.userId,
    targetRole: target.role,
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
  await db.user.update({ where: { id: target.userId }, data: { passwordHash } });

  // Encerra sessões antigas da pessoa; se for o próprio gestor, mantém a sessão atual.
  if (target.userId !== session.user.id) {
    await db.session.deleteMany({ where: { userId: target.userId } });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "member.password_reset",
    entity: "User",
    entityId: target.userId,
  });

  revalidatePath("/equipe");
  return { success: "Senha redefinida. Compartilhe a nova senha por um canal seguro." };
}
