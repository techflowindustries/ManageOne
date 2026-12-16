"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireActiveSubscription } from "@/lib/auth/session";

export async function markNotificationReadAction(formData: FormData): Promise<void> {
  const session = await requireActiveSubscription();
  const id = String(formData.get("id") ?? "");
  const userId = session.user.id;

  await db.notification.updateMany({
    where: {
      id,
      companyId: session.membership.companyId,
      OR: [{ userId: null }, { userId }],
    },
    data: { readAt: new Date() },
  });
  revalidatePath("/notificacoes");
  revalidatePath("/painel");
}

export async function markAllNotificationsReadAction(): Promise<void> {
  const session = await requireActiveSubscription();

  await db.notification.updateMany({
    where: {
      companyId: session.membership.companyId,
      readAt: null,
      OR: [{ userId: null }, { userId: session.user.id }],
    },
    data: { readAt: new Date() },
  });

  revalidatePath("/notificacoes");
  revalidatePath("/painel");
}
