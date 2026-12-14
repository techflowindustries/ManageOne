"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { appointmentSchema, appointmentStatusSchema, serviceSchema } from "@/lib/validation/operations";
import { parseCents, zonedDateTimeToUtc } from "@/lib/format";
import { isManager } from "@/lib/auth/session";
import { notifyCompany, upsertReminder } from "@/lib/services/notifications";
import type { ActionState } from "@/lib/action-state";
import type { AppointmentStatus } from "@prisma/client";

function toFieldErrors(issues: { path: (string | number | symbol)[]; message: string }[]) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}

async function findConflict({
  companyId,
  employeeId,
  startsAt,
  endsAt,
  ignoreId,
}: {
  companyId: string;
  employeeId: string | null;
  startsAt: Date;
  endsAt: Date;
  ignoreId?: string;
}) {
  if (!employeeId) return null;
  return db.appointment.findFirst({
    where: {
      companyId,
      employeeId,
      id: ignoreId ? { not: ignoreId } : undefined,
      status: { in: ["AGENDADO", "CONFIRMADO", "CONCLUIDO"] },
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
    },
    select: { id: true, startsAt: true, endsAt: true, customer: { select: { name: true } } },
  });
}

export async function createAppointmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("AGENDA");

  const parsed = appointmentSchema.safeParse({
    customerId: formData.get("customerId"),
    serviceId: formData.get("serviceId") ?? "",
    employeeId: formData.get("employeeId") ?? "",
    date: formData.get("date"),
    time: formData.get("time"),
    durationMin: formData.get("durationMin"),
    price: formData.get("price") ?? "",
    notes: formData.get("notes") ?? "",
  });

  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const companyId = session.membership.companyId;
  const data = parsed.data;

  const customer = await db.customer.findFirst({ where: { id: data.customerId, companyId } });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  const service = data.serviceId
    ? await db.service.findFirst({ where: { id: data.serviceId, companyId } })
    : null;

  if (data.serviceId && !service) return { fieldErrors: { serviceId: "Serviço não encontrado." } };

  const employee = data.employeeId
    ? await db.membership.findFirst({ where: { userId: data.employeeId, companyId, active: true } })
    : null;
  if (data.employeeId && !employee) return { fieldErrors: { employeeId: "Funcionário não encontrado." } };

  const startsAt = zonedDateTimeToUtc(data.date, data.time);
  const endsAt = new Date(startsAt.getTime() + data.durationMin * 60_000);
  if (endsAt <= startsAt) return { fieldErrors: { durationMin: "Duração inválida." } };

  const priceCents = parseCents(data.price) ?? service?.priceCents ?? 0;

  // Serializa agendamentos do mesmo funcionário para impedir dupla reserva
  // quando duas requisições chegam ao mesmo tempo.
  const result = await db.$transaction(async (tx) => {
    if (data.employeeId) {
      await tx.$queryRawUnsafe(
        'SELECT "userId" FROM "Membership" WHERE "companyId" = $1 AND "userId" = $2 FOR UPDATE',
        companyId,
        data.employeeId,
      );
      const conflict = await tx.appointment.findFirst({
        where: {
          companyId,
          employeeId: data.employeeId,
          status: { in: ["AGENDADO", "CONFIRMADO", "CONCLUIDO"] },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        select: { id: true, startsAt: true, customer: { select: { name: true } } },
      });
      if (conflict) return { conflict } as const;
    }

    const appointment = await tx.appointment.create({
      data: {
        companyId,
        customerId: data.customerId,
        serviceId: data.serviceId ?? null,
        employeeId: data.employeeId ?? null,
        title: service?.name ?? "Atendimento",
        startsAt,
        endsAt,
        priceCents,
        notes: data.notes || null,
        createdById: session.user.id,
      },
    });
    return { appointment } as const;
  });

  if ("conflict" in result) {
    return {
      fieldErrors: {
        time: `Conflito de horário com ${result.conflict.customer.name} (${new Date(result.conflict.startsAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}).`,
      },
    };
  }
  const appointment = result.appointment;

  await upsertReminder({
    companyId,
    sourceKey: `appointment-upcoming:${appointment.id}`,
    type: "AGENDAMENTO",
    title: `Confirmar agendamento de ${customer.name}`,
    description: `Atendimento em ${data.date} às ${data.time}. Confirme com o cliente para reduzir faltas.`,
    dueAt: new Date(startsAt.getTime() - 86_400_000),
    priority: "MEDIA",
    relatedType: "Appointment",
    relatedId: appointment.id,
    assignedToId: appointment.employeeId,
    createdById: session.user.id,
  });

  if (appointment.employeeId && appointment.employeeId !== session.user.id) {
    await notifyCompany({
      companyId,
      userId: appointment.employeeId,
      type: "AGENDAMENTO",
      title: "Novo agendamento atribuído",
      message: `${customer.name} · ${data.date} às ${data.time}`,
      link: `/agenda/${appointment.id}`,
      priority: "MEDIA",
    });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "appointment.created",
    entity: "Appointment",
    entityId: appointment.id,
    metadata: { startsAt: startsAt.toISOString() },
  });

  revalidatePath("/agenda");
  revalidatePath("/painel");
  revalidatePath("/lembretes");
  redirect("/agenda?criado=1");
}

export async function updateAppointmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("AGENDA");
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const existing = await db.appointment.findFirst({ where: { id, companyId } });
  if (!existing) return { error: "Agendamento não encontrado." };
  if (!isManager(session.membership.role) && existing.createdById !== session.user.id && existing.employeeId !== session.user.id) {
    return { error: "Você não tem permissão para alterar este agendamento." };
  }

  const parsed = appointmentSchema.safeParse({
    customerId: formData.get("customerId"),
    serviceId: formData.get("serviceId") ?? "",
    employeeId: formData.get("employeeId") ?? "",
    date: formData.get("date"),
    time: formData.get("time"),
    durationMin: formData.get("durationMin"),
    price: formData.get("price") ?? "",
    notes: formData.get("notes") ?? "",
  });

  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;

  // Revalida todos os vínculos enviados no formulário dentro da empresa ativa.
  const customer = await db.customer.findFirst({
    where: { id: data.customerId, companyId },
    select: { id: true },
  });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  const employee = data.employeeId
    ? await db.membership.findFirst({
        where: { userId: data.employeeId, companyId, active: true },
        select: { userId: true },
      })
    : null;
  if (data.employeeId && !employee) {
    return { fieldErrors: { employeeId: "Funcionário não encontrado nesta empresa." } };
  }

  const service = data.serviceId
    ? await db.service.findFirst({ where: { id: data.serviceId, companyId } })
    : null;
  if (data.serviceId && !service) {
    return { fieldErrors: { serviceId: "Serviço não encontrado nesta empresa." } };
  }

  const startsAt = zonedDateTimeToUtc(data.date, data.time);
  const endsAt = new Date(startsAt.getTime() + data.durationMin * 60_000);

  const conflict = await db.$transaction(async (tx) => {
    if (data.employeeId) {
      await tx.$queryRawUnsafe(
        'SELECT "userId" FROM "Membership" WHERE "companyId" = $1 AND "userId" = $2 FOR UPDATE',
        companyId,
        data.employeeId,
      );
      const found = await tx.appointment.findFirst({
        where: {
          companyId,
          employeeId: data.employeeId,
          id: { not: id },
          status: { in: ["AGENDADO", "CONFIRMADO", "CONCLUIDO"] },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        select: { id: true },
      });
      if (found) return true;
    }

    await tx.appointment.update({
      where: { id },
      data: {
        customerId: data.customerId,
        serviceId: data.serviceId ?? null,
        employeeId: data.employeeId ?? null,
        title: service?.name ?? existing.title,
        startsAt,
        endsAt,
        priceCents: parseCents(data.price) ?? existing.priceCents,
        notes: data.notes || null,
      },
    });
    return false;
  });
  if (conflict) {
    return { fieldErrors: { time: "Conflito de horário com outro atendimento do mesmo funcionário." } };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "appointment.updated",
    entity: "Appointment",
    entityId: id,
  });

  revalidatePath("/agenda");
  revalidatePath(`/agenda/${id}`);
  revalidatePath("/painel");
  redirect(`/agenda/${id}?salvo=1`);
}

export async function updateAppointmentStatusAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("AGENDA");
  const parsed = appointmentStatusSchema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
  });
  if (!parsed.success) return { error: "Status inválido." };

  const companyId = session.membership.companyId;
  const appointment = await db.appointment.findFirst({
    where: { id: parsed.data.id, companyId },
    include: { customer: true },
  });
  if (!appointment) return { error: "Agendamento não encontrado." };

  const status = parsed.data.status as AppointmentStatus;

  const conflict = await db.$transaction(async (tx) => {
    if (
      ["AGENDADO", "CONFIRMADO", "CONCLUIDO"].includes(status) &&
      appointment.employeeId
    ) {
      await tx.$queryRawUnsafe(
        'SELECT "userId" FROM "Membership" WHERE "companyId" = $1 AND "userId" = $2 FOR UPDATE',
        companyId,
        appointment.employeeId,
      );
      const found = await tx.appointment.findFirst({
        where: {
          companyId,
          employeeId: appointment.employeeId,
          id: { not: appointment.id },
          status: { in: ["AGENDADO", "CONFIRMADO", "CONCLUIDO"] },
          startsAt: { lt: appointment.endsAt },
          endsAt: { gt: appointment.startsAt },
        },
        select: { id: true },
      });
      if (found) return true;
    }

    await tx.appointment.update({ where: { id: appointment.id }, data: { status } });
    if (status === "CONCLUIDO") {
      await tx.customer.update({
        where: { id: appointment.customerId },
        data: { lastInteractionAt: appointment.startsAt },
      });
    }
    return false;
  });
  if (conflict) {
    return { error: "Não é possível reativar este agendamento: o funcionário já possui outro atendimento nesse horário." };
  }

  if (status === "NAO_COMPARECEU" || status === "CANCELADO") {
    await notifyCompany({
      companyId,
      type: "AGENDAMENTO",
      title: status === "NAO_COMPARECEU" ? "Falta registrada" : "Agendamento cancelado",
      message: `${appointment.customer.name} · ${new Date(appointment.startsAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`,
      link: `/agenda/${appointment.id}`,
      priority: status === "NAO_COMPARECEU" ? "ALTA" : "BAIXA",
    });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "appointment.status_changed",
    entity: "Appointment",
    entityId: appointment.id,
    metadata: { status },
  });

  revalidatePath("/agenda");
  revalidatePath(`/agenda/${appointment.id}`);
  revalidatePath("/painel");
  return { success: "Status atualizado." };
}

export async function createServiceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("AGENDA");
  const parsed = serviceSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description") ?? "",
    durationMin: formData.get("durationMin"),
    price: formData.get("price"),
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const priceCents = parseCents(parsed.data.price);
  if (priceCents === null) return { fieldErrors: { price: "Valor inválido." } };

  const service = await db.service.create({
    data: {
      companyId: session.membership.companyId,
      name: parsed.data.name,
      description: parsed.data.description || null,
      durationMin: parsed.data.durationMin,
      priceCents,
    },
  });

  await audit({
    companyId: session.membership.companyId,
    actorUserId: session.user.id,
    action: "service.created",
    entity: "Service",
    entityId: service.id,
  });

  revalidatePath("/agenda/servicos");
  revalidatePath("/agenda/novo");
  return { success: "Serviço cadastrado." };
}

export async function toggleServiceAction(formData: FormData): Promise<void> {
  const session = await requireModule("AGENDA");
  if (!isManager(session.membership.role)) return;

  const id = String(formData.get("id") ?? "");
  const service = await db.service.findFirst({ where: { id, companyId: session.membership.companyId } });
  if (!service) return;

  await db.service.update({ where: { id }, data: { active: !service.active } });
  await audit({
    companyId: session.membership.companyId,
    actorUserId: session.user.id,
    action: "service.updated",
    entity: "Service",
    entityId: id,
    metadata: { active: !service.active },
  });

  revalidatePath("/agenda/servicos");
}
