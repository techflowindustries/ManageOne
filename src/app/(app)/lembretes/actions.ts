"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireActiveSubscription, isManager } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { reminderSchema } from "@/lib/validation/operations";
import { zonedDateTimeToUtc } from "@/lib/format";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";
import type { ReminderStatus } from "@prisma/client";

export async function createReminderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireActiveSubscription();
  const companyId = session.membership.companyId;

  const parsed = reminderSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") ?? "",
    dueDate: formData.get("dueDate") ?? "",
    priority: formData.get("priority"),
    type: formData.get("type") ?? "TAREFA",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const reminder = await db.reminder.create({
    data: {
      companyId,
      type: data.type,
      title: data.title,
      description: data.description || null,
      dueAt: data.dueDate ? zonedDateTimeToUtc(data.dueDate, "09:00") : null,
      priority: data.priority,
      createdById: session.user.id,
      assignedToId: session.user.id,
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "reminder.created",
    entity: "Reminder",
    entityId: reminder.id,
  });

  revalidatePath("/lembretes");
  revalidatePath("/painel");
  return { success: "Lembrete criado." };
}

async function setStatus(formData: FormData, status: ReminderStatus): Promise<void> {
  const session = await requireActiveSubscription();
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const reminder = await db.reminder.findFirst({
    where: { id, companyId },
    select: { id: true, status: true, createdById: true, assignedToId: true },
  });
  if (!reminder) return;
  if (!isManager(session.membership.role) && reminder.createdById !== session.user.id && reminder.assignedToId !== session.user.id) return;

  const changed = await db.reminder.updateMany({
    where: { id, companyId, status: reminder.status },
    data: { status, completedAt: status === "CONCLUIDO" ? new Date() : null },
  });
  if (changed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "reminder.status_changed",
    entity: "Reminder",
    entityId: id,
    metadata: { status },
  });

  revalidatePath("/lembretes");
  revalidatePath("/painel");
}

export async function completeReminderAction(formData: FormData): Promise<void> {
  await setStatus(formData, "CONCLUIDO");
}

export async function cancelReminderAction(formData: FormData): Promise<void> {
  await setStatus(formData, "CANCELADO");
}

export async function reopenReminderAction(formData: FormData): Promise<void> {
  await setStatus(formData, "PENDENTE");
}

export async function snoozeReminderAction(formData: FormData): Promise<void> {
  const session = await requireActiveSubscription();
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const reminder = await db.reminder.findFirst({
    where: { id, companyId },
    select: { id: true, dueAt: true, status: true, createdById: true, assignedToId: true },
  });
  if (!reminder) return;
  if (!isManager(session.membership.role) && reminder.createdById !== session.user.id && reminder.assignedToId !== session.user.id) return;

  const base = reminder.dueAt && reminder.dueAt.getTime() > Date.now() ? reminder.dueAt : new Date();
  const next = new Date(base.getTime() + 86_400_000);

  const changed = await db.reminder.updateMany({
    where: { id, companyId, status: reminder.status, dueAt: reminder.dueAt },
    data: { dueAt: next, status: "PENDENTE", completedAt: null },
  });
  if (changed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "reminder.snoozed",
    entity: "Reminder",
    entityId: id,
    metadata: { dueAt: next.toISOString() },
  });

  revalidatePath("/lembretes");
  revalidatePath("/painel");
}
