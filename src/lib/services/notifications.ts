import "server-only";
import { db } from "@/lib/db";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import type { NotificationType, Priority, ReminderType } from "@prisma/client";

export async function notifyCompany({
  companyId,
  type,
  title,
  message,
  priority = "MEDIA",
  link,
  userId = null,
}: {
  companyId: string;
  type: NotificationType;
  title: string;
  message: string;
  priority?: Priority;
  link?: string;
  userId?: string | null;
}): Promise<void> {
  await db.notification.create({
    data: { companyId, userId, type, title, message, priority, link: link ?? null },
  });
}

/**
 * Cria lembrete idempotente: sourceKey evita duplicatas por empresa.
 * Retorna true apenas quando um novo lembrete foi criado.
 */
export async function upsertReminder({
  companyId,
  sourceKey,
  type,
  title,
  description,
  dueAt,
  priority = "MEDIA",
  relatedType,
  relatedId,
  assignedToId,
  createdById,
}: {
  companyId: string;
  sourceKey: string;
  type: ReminderType;
  title: string;
  description?: string;
  dueAt?: Date | null;
  priority?: Priority;
  relatedType?: string;
  relatedId?: string;
  assignedToId?: string | null;
  createdById?: string | null;
}): Promise<boolean> {
  const existing = await db.reminder.findUnique({
    where: { companyId_sourceKey: { companyId, sourceKey } },
    select: { id: true, status: true },
  });

  if (existing) {
    if (existing.status === "CANCELADO") {
      await db.reminder.updateMany({
        where: { id: existing.id, companyId },
        data: { status: "PENDENTE", title, description, dueAt: dueAt ?? null, priority },
      });
      return true;
    }
    return false;
  }

  try {
    await db.reminder.create({
      data: {
        companyId,
        sourceKey,
        type,
        title,
        description,
        dueAt: dueAt ?? null,
        priority,
        relatedType,
        relatedId,
        assignedToId: assignedToId ?? null,
        createdById: createdById ?? null,
      },
    });
    return true;
  } catch (error) {
    // Corrida: outra chamada criou o mesmo sourceKey entre o findUnique e o
    // create. O lembrete já existe (idempotência), então não é erro.
    if (isUniqueConstraintError(error)) return false;
    throw error;
  }
}
