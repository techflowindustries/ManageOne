"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { toFieldErrors } from "@/lib/validation/form";
import { assignMemberUnitSchema, unitIdSchema, unitSchema } from "@/lib/validation/platform";
import type { ActionState } from "@/lib/action-state";

const PATH = "/configuracoes/unidades";

export async function createUnitAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = unitSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    code: String(formData.get("code") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    address: String(formData.get("address") ?? ""),
    city: String(formData.get("city") ?? ""),
    state: String(formData.get("state") ?? ""),
    active: formData.get("active") === "on",
    isDefault: formData.get("isDefault") === "on",
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const data = parsed.data;
  if (data.isDefault && !data.active) {
    return {
      fieldErrors: { isDefault: "A unidade padrão precisa estar ativa." },
      error: "Revise os campos destacados.",
    };
  }

  const duplicate = await db.unit.findFirst({
    where: { companyId, code: data.code },
    select: { id: true },
  });
  if (duplicate) {
    return {
      fieldErrors: { code: "Já existe uma unidade com este código." },
      error: "Revise os campos destacados.",
    };
  }

  const created = await db.$transaction(async (tx) => {
    if (data.isDefault) {
      await tx.unit.updateMany({ where: { companyId, isDefault: true }, data: { isDefault: false } });
    }
    return tx.unit.create({
      data: {
        companyId,
        name: data.name,
        code: data.code,
        phone: data.phone || null,
        address: data.address || null,
        city: data.city || null,
        state: data.state || null,
        active: data.active ?? false,
        isDefault: data.isDefault ?? false,
      },
      select: { id: true },
    });
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "unit.created",
    entity: "Unit",
    entityId: created.id,
    metadata: { code: data.code, isDefault: data.isDefault ?? false },
  });

  revalidatePath(PATH);
  revalidatePath("/configuracoes");
  return { success: "Unidade criada." };
}

export async function toggleUnitActiveAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = unitIdSchema.safeParse({ unitId: String(formData.get("unitId") ?? "") });
  if (!parsed.success) return { error: "Unidade inválida." };
  const active = formData.get("active") === "true";

  const unit = await db.unit.findFirst({
    where: { id: parsed.data.unitId, companyId },
    select: { id: true, active: true, isDefault: true },
  });
  if (!unit) return { error: "Unidade não encontrada nesta empresa." };
  if (!active && unit.isDefault) {
    return { error: "Defina outra unidade como padrão antes de desativar esta." };
  }
  if (unit.active === active) {
    return { success: active ? "A unidade já está ativa." : "A unidade já está inativa." };
  }

  await db.unit.updateMany({ where: { id: unit.id, companyId }, data: { active } });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "unit.updated",
    entity: "Unit",
    entityId: unit.id,
    metadata: { active },
  });

  revalidatePath(PATH);
  return { success: active ? "Unidade ativada." : "Unidade desativada." };
}

export async function setDefaultUnitAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = unitIdSchema.safeParse({ unitId: String(formData.get("unitId") ?? "") });
  if (!parsed.success) return { error: "Unidade inválida." };

  const unit = await db.unit.findFirst({
    where: { id: parsed.data.unitId, companyId },
    select: { id: true, active: true },
  });
  if (!unit) return { error: "Unidade não encontrada nesta empresa." };
  if (!unit.active) return { error: "Ative a unidade antes de defini-la como padrão." };

  await db.$transaction(async (tx) => {
    await tx.unit.updateMany({ where: { companyId, isDefault: true }, data: { isDefault: false } });
    await tx.unit.updateMany({ where: { id: unit.id, companyId }, data: { isDefault: true } });
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "unit.updated",
    entity: "Unit",
    entityId: unit.id,
    metadata: { isDefault: true },
  });

  revalidatePath(PATH);
  return { success: "Unidade definida como padrão." };
}

export async function deleteUnitAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = unitIdSchema.safeParse({ unitId: String(formData.get("unitId") ?? "") });
  if (!parsed.success) return { error: "Unidade inválida." };

  const unit = await db.unit.findFirst({
    where: { id: parsed.data.unitId, companyId },
    select: { id: true, code: true },
  });
  if (!unit) return { error: "Unidade não encontrada nesta empresa." };

  await db.$transaction(async (tx) => {
    await tx.membership.updateMany({ where: { companyId, unitId: unit.id }, data: { unitId: null } });
    await tx.unit.deleteMany({ where: { id: unit.id, companyId } });
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "unit.deleted",
    entity: "Unit",
    entityId: unit.id,
    metadata: { code: unit.code },
  });

  revalidatePath(PATH);
  revalidatePath("/configuracoes");
  return { success: "Unidade removida e membros desvinculados." };
}

export async function assignMemberUnitAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = assignMemberUnitSchema.safeParse({
    membershipId: String(formData.get("membershipId") ?? ""),
    unitId: String(formData.get("unitId") ?? ""),
  });
  if (!parsed.success) return { error: "Dados inválidos." };

  const membership = await db.membership.findFirst({
    where: { id: parsed.data.membershipId, companyId },
    select: { id: true },
  });
  if (!membership) return { error: "Membro não encontrado nesta empresa." };

  const unitId = parsed.data.unitId || null;
  if (unitId) {
    const unit = await db.unit.findFirst({
      where: { id: unitId, companyId },
      select: { id: true },
    });
    if (!unit) return { error: "Unidade não encontrada nesta empresa." };
  }

  await db.membership.updateMany({ where: { id: membership.id, companyId }, data: { unitId } });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "unit.member_assigned",
    entity: "Membership",
    entityId: membership.id,
    metadata: { unitId },
  });

  revalidatePath(PATH);
  return { success: unitId ? "Membro vinculado à unidade." : "Vínculo de unidade removido." };
}
