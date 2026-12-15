"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { customerSchema } from "@/lib/validation/operations";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";

function customerData(formData: FormData) {
  return {
    name: formData.get("name"),
    phone: formData.get("phone") ?? "",
    email: formData.get("email") ?? "",
    notes: formData.get("notes") ?? "",
  };
}

export async function createCustomerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("CLIENTES");
  const parsed = customerSchema.safeParse(customerData(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const companyId = session.membership.companyId;
  const data = parsed.data;

  const duplicate = await db.customer.findFirst({
    where: {
      companyId,
      name: { equals: data.name, mode: "insensitive" },
      ...(data.phone ? { phone: data.phone } : {}),
    },
    select: { id: true },
  });
  if (duplicate) {
    return { fieldErrors: { name: "Já existe um cliente com este nome e telefone." } };
  }

  const customer = await db.customer.create({
    data: {
      companyId,
      name: data.name,
      phone: data.phone || null,
      email: data.email || null,
      notes: data.notes || null,
      marketingOptIn: formData.get("marketingOptIn") === "on",
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer.created",
    entity: "Customer",
    entityId: customer.id,
  });

  revalidatePath("/clientes");
  revalidatePath("/painel");
  redirect(`/clientes/${customer.id}?criado=1`);
}

export async function updateCustomerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("CLIENTES");
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const existing = await db.customer.findFirst({ where: { id, companyId }, select: { id: true } });
  if (!existing) return { error: "Cliente não encontrado nesta empresa." };

  const parsed = customerSchema.safeParse(customerData(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const updated = await db.customer.updateMany({
    where: { id, companyId },
    data: {
      name: data.name,
      phone: data.phone || null,
      email: data.email || null,
      notes: data.notes || null,
      marketingOptIn: formData.get("marketingOptIn") === "on",
    },
  });
  if (updated.count !== 1) return { error: "Cliente não encontrado nesta empresa." };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer.updated",
    entity: "Customer",
    entityId: id,
  });

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  redirect(`/clientes/${id}?salvo=1`);
}

export async function registerContactAction(formData: FormData): Promise<void> {
  const session = await requireModule("CLIENTES");
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const customer = await db.customer.findFirst({ where: { id, companyId }, select: { id: true } });
  if (!customer) return;

  const updated = await db.customer.updateMany({
    where: { id, companyId },
    data: { lastInteractionAt: new Date() },
  });
  if (updated.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer.contact_registered",
    entity: "Customer",
    entityId: id,
  });

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  revalidatePath("/painel");
}

export async function toggleMarketingAction(formData: FormData): Promise<void> {
  const session = await requireModule("CLIENTES");
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const customer = await db.customer.findFirst({
    where: { id, companyId },
    select: { id: true, marketingOptIn: true },
  });
  if (!customer) return;

  const nextValue = !customer.marketingOptIn;
  // Compare-and-set: se outra sessão já mudou o consentimento, não sobrescreve
  // nem registra auditoria em duplicidade.
  const updated = await db.customer.updateMany({
    where: { id, companyId, marketingOptIn: customer.marketingOptIn },
    data: { marketingOptIn: nextValue },
  });
  if (updated.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer.marketing_changed",
    entity: "Customer",
    entityId: id,
    metadata: { marketingOptIn: nextValue },
  });

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
}
