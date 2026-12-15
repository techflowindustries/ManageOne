"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { workOrderSchema, workOrderStatusSchema } from "@/lib/validation/operations";
import { parseMoneyCents, zonedDateTimeToUtc } from "@/lib/format";
import { toFieldErrors } from "@/lib/validation/form";
import { notifyCompany, upsertReminder } from "@/lib/services/notifications";
import { isManager } from "@/lib/auth/session";
import type { ActionState } from "@/lib/action-state";
import type { WorkOrderStatus } from "@prisma/client";

function orderInput(formData: FormData) {
  return {
    customerId: formData.get("customerId"),
    description: formData.get("description"),
    assigneeId: formData.get("assigneeId") ?? "",
    dueDate: formData.get("dueDate") ?? "",
    priority: formData.get("priority"),
    value: formData.get("value") ?? "",
    notes: formData.get("notes") ?? "",
  };
}

export async function createWorkOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ORDENS");
  const companyId = session.membership.companyId;
  const parsed = workOrderSchema.safeParse(orderInput(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const customer = await db.customer.findFirst({
    where: { id: data.customerId, companyId },
    select: { id: true, name: true },
  });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  if (data.assigneeId) {
    const assignee = await db.membership.findFirst({
      where: { companyId, userId: data.assigneeId, active: true },
      select: { userId: true },
    });
    if (!assignee) return { fieldErrors: { assigneeId: "Responsável não encontrado na equipe." } };
  }

  const parsedValue = parseMoneyCents(data.value);
  if (parsedValue === null) return { fieldErrors: { value: "Valor inválido." } };
  const valueCents = parsedValue;

  const dueAt = data.dueDate ? zonedDateTimeToUtc(data.dueDate, "23:59") : null;
  // Serializa a numeração por empresa; o índice único continua sendo a
  // última barreira caso algum outro fluxo crie OS sem usar este bloqueio.
  const order = await db.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT "id" FROM "Company" WHERE "id" = $1 FOR UPDATE', companyId);
    const last = await tx.workOrder.findFirst({
      where: { companyId },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    const number = (last?.number ?? 0) + 1;
    return tx.workOrder.create({
      data: {
        companyId,
        number,
        customerId: customer.id,
        description: data.description,
        assigneeId: data.assigneeId ?? null,
        dueAt,
        priority: data.priority,
        valueCents,
        notes: data.notes || null,
        createdById: session.user.id,
      },
    });
  });
  const number = order.number;

  if (order.assigneeId && order.assigneeId !== session.user.id) {
    await notifyCompany({
      companyId,
      userId: order.assigneeId,
      type: "ORDEM",
      title: "Nova ordem de serviço atribuída",
      message: `OS #${String(number).padStart(4, "0")} · ${customer.name}`,
      link: `/ordens/${order.id}`,
      priority: data.priority,
    });
  }

  if (dueAt) {
    await upsertReminder({
      companyId,
      sourceKey: `order-due:${order.id}`,
      type: "ORDEM",
      title: `Prazo da OS #${String(number).padStart(4, "0")}`,
      description: `${customer.name}: ${data.description.slice(0, 180)}`,
      dueAt,
      priority: data.priority,
      relatedType: "WorkOrder",
      relatedId: order.id,
      assignedToId: order.assigneeId,
      createdById: session.user.id,
    });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "work_order.created",
    entity: "WorkOrder",
    entityId: order.id,
    metadata: { number, priority: data.priority },
  });

  revalidatePath("/ordens");
  revalidatePath("/painel");
  revalidatePath("/lembretes");
  redirect(`/ordens/${order.id}?criado=1`);
}

export async function updateWorkOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ORDENS");
  const companyId = session.membership.companyId;
  const id = String(formData.get("id") ?? "");

  const existing = await db.workOrder.findFirst({ where: { id, companyId } });
  if (!existing) return { error: "Ordem de serviço não encontrada nesta empresa." };
  if (
    !isManager(session.membership.role) &&
    existing.createdById !== session.user.id &&
    existing.assigneeId !== session.user.id
  ) {
    return { error: "Você não tem permissão para editar esta ordem de serviço." };
  }
  if (existing.status === "CONCLUIDA" || existing.status === "CANCELADA") {
    return { error: "Ordens concluídas ou canceladas não podem ser editadas." };
  }

  const parsed = workOrderSchema.safeParse(orderInput(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const customer = await db.customer.findFirst({
    where: { id: data.customerId, companyId },
    select: { id: true },
  });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  if (data.assigneeId) {
    const assignee = await db.membership.findFirst({
      where: { companyId, userId: data.assigneeId, active: true },
      select: { userId: true },
    });
    if (!assignee) return { fieldErrors: { assigneeId: "Responsável não encontrado na equipe." } };
  }

  const dueAt = data.dueDate ? zonedDateTimeToUtc(data.dueDate, "23:59") : null;
  const valueCents = parseMoneyCents(data.value);
  if (valueCents === null) return { fieldErrors: { value: "Valor inválido." } };

  const updated = await db.workOrder.updateMany({
    where: { id, companyId, status: existing.status },
    data: {
      customerId: customer.id,
      description: data.description,
      assigneeId: data.assigneeId ?? null,
      dueAt,
      priority: data.priority,
      valueCents,
      notes: data.notes || null,
    },
  });
  if (updated.count !== 1) {
    return { error: "A ordem foi alterada por outra operação. Atualize a página e tente novamente." };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "work_order.updated",
    entity: "WorkOrder",
    entityId: id,
  });

  revalidatePath("/ordens");
  revalidatePath(`/ordens/${id}`);
  redirect(`/ordens/${id}?salvo=1`);
}

const ALLOWED: Record<WorkOrderStatus, WorkOrderStatus[]> = {
  ABERTA: ["EM_ANDAMENTO", "AGUARDANDO", "CONCLUIDA", "CANCELADA"],
  EM_ANDAMENTO: ["AGUARDANDO", "CONCLUIDA", "CANCELADA"],
  AGUARDANDO: ["EM_ANDAMENTO", "CONCLUIDA", "CANCELADA"],
  CONCLUIDA: ["ABERTA"],
  CANCELADA: ["ABERTA"],
};

export async function updateWorkOrderStatusAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ORDENS");
  const parsed = workOrderStatusSchema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
  });
  if (!parsed.success) return { error: "Status inválido." };

  const companyId = session.membership.companyId;
  const order = await db.workOrder.findFirst({
    where: { id: parsed.data.id, companyId },
    include: { customer: { select: { name: true } } },
  });
  if (!order) return { error: "Ordem de serviço não encontrada." };
  if (
    !isManager(session.membership.role) &&
    order.createdById !== session.user.id &&
    order.assigneeId !== session.user.id
  ) {
    return { error: "Você não tem permissão para alterar esta ordem de serviço." };
  }

  const next = parsed.data.status as WorkOrderStatus;
  if (next === order.status) return { success: "Status já está atualizado." };

  if (!ALLOWED[order.status].includes(next)) {
    return { error: "Transição de status não permitida." };
  }

  if ((next === "ABERTA" || next === "CANCELADA") && !isManager(session.membership.role)) {
    return { error: "Somente proprietário ou administrador pode reabrir ou cancelar ordens." };
  }

  const updated = await db.$transaction(async (tx) => {
    const result = await tx.workOrder.updateMany({
      where: { id: order.id, companyId, status: order.status },
      data: {
        status: next,
        ...(next === "CONCLUIDA" ? { completedAt: new Date() } : {}),
        ...(next === "ABERTA" ? { completedAt: null } : {}),
      },
    });
    if (result.count !== 1) return false;

    if (next === "CONCLUIDA") {
      await tx.customer.updateMany({
        where: { id: order.customerId, companyId },
        data: { lastInteractionAt: new Date() },
      });
    }
    return true;
  });
  if (!updated) {
    return { error: "A ordem foi alterada por outra operação. Atualize a página e tente novamente." };
  }

  if (next === "CONCLUIDA") {
    await notifyCompany({
      companyId,
      type: "ORDEM",
      title: "Ordem de serviço concluída",
      message: `OS #${String(order.number).padStart(4, "0")} · ${order.customer.name}`,
      link: `/ordens/${order.id}`,
      priority: "MEDIA",
    });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "work_order.status_changed",
    entity: "WorkOrder",
    entityId: order.id,
    metadata: { from: order.status, to: next },
  });

  revalidatePath("/ordens");
  revalidatePath(`/ordens/${order.id}`);
  revalidatePath("/painel");
  revalidatePath("/notificacoes");
  return { success: `Status atualizado para ${next.toLowerCase().replace("_", " ")}.` };
}
