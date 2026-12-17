"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { parseMoneyCents, zonedDateTimeToUtc } from "@/lib/format";
import { departmentSchema, employeeProfileSchema, positionSchema } from "@/lib/validation/business";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";

const MAX_INT = 2_147_483_647;

function revalidateHr() {
  revalidatePath("/rh");
  revalidatePath("/painel");
}

export async function createDepartmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = departmentSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const duplicate = await db.department.findFirst({
    where: { companyId, name: { equals: parsed.data.name, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe um departamento com este nome." } };

  const department = await db.department.create({ data: { companyId, name: parsed.data.name } });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "department.created",
    entity: "Department",
    entityId: department.id,
  });
  revalidateHr();
  return { success: "Departamento criado." };
}

export async function createPositionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = positionSchema.safeParse({
    name: formData.get("name"),
    departmentId: formData.get("departmentId") ?? "",
    description: formData.get("description") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  if (data.departmentId) {
    const department = await db.department.findFirst({
      where: { id: data.departmentId, companyId },
      select: { id: true },
    });
    if (!department) return { fieldErrors: { departmentId: "Departamento não encontrado nesta empresa." } };
  }

  const duplicate = await db.position.findFirst({
    where: { companyId, name: { equals: data.name, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe um cargo com este nome." } };

  const position = await db.position.create({
    data: {
      companyId,
      name: data.name,
      departmentId: data.departmentId || null,
      description: data.description || null,
    },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "position.created",
    entity: "Position",
    entityId: position.id,
  });
  revalidateHr();
  return { success: "Cargo criado." };
}

export async function upsertEmployeeProfileAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = employeeProfileSchema.safeParse({
    userId: formData.get("userId"),
    departmentId: formData.get("departmentId") ?? "",
    positionId: formData.get("positionId") ?? "",
    admissionDate: formData.get("admissionDate") ?? "",
    terminationDate: formData.get("terminationDate") ?? "",
    contractType: formData.get("contractType") ?? "CLT",
    salary: formData.get("salary") ?? "",
    notes: formData.get("notes") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;

  const membership = await db.membership.findFirst({
    where: { companyId, userId: data.userId },
    select: { userId: true },
  });
  if (!membership) return { fieldErrors: { userId: "Colaborador não pertence a esta empresa." } };

  if (data.departmentId) {
    const department = await db.department.findFirst({
      where: { id: data.departmentId, companyId },
      select: { id: true },
    });
    if (!department) return { fieldErrors: { departmentId: "Departamento não encontrado nesta empresa." } };
  }
  if (data.positionId) {
    const position = await db.position.findFirst({
      where: { id: data.positionId, companyId },
      select: { id: true },
    });
    if (!position) return { fieldErrors: { positionId: "Cargo não encontrado nesta empresa." } };
  }

  if (data.admissionDate && data.terminationDate && data.terminationDate < data.admissionDate) {
    return { fieldErrors: { terminationDate: "A data de desligamento não pode ser anterior à admissão." } };
  }

  let salaryCents: number | null = null;
  if (data.salary && data.salary.trim() !== "") {
    const parsedSalary = parseMoneyCents(data.salary);
    if (parsedSalary === null || parsedSalary < 0) {
      return { fieldErrors: { salary: "Salário inválido." } };
    }
    if (parsedSalary > MAX_INT) {
      return { fieldErrors: { salary: "Salário acima do limite permitido." } };
    }
    salaryCents = parsedSalary;
  }

  const profileData = {
    departmentId: data.departmentId || null,
    positionId: data.positionId || null,
    admissionDate: data.admissionDate ? zonedDateTimeToUtc(data.admissionDate, "12:00") : null,
    terminationDate: data.terminationDate ? zonedDateTimeToUtc(data.terminationDate, "12:00") : null,
    contractType: data.contractType,
    salaryCents,
    notes: data.notes || null,
  };

  const profile = await db.employeeProfile.upsert({
    where: { companyId_userId: { companyId, userId: data.userId } },
    create: { companyId, userId: data.userId, ...profileData },
    update: profileData,
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "employee_profile.upserted",
    entity: "EmployeeProfile",
    entityId: profile.id,
    metadata: { userId: data.userId, contractType: data.contractType },
  });

  revalidateHr();
  return { success: "Perfil do colaborador salvo." };
}
