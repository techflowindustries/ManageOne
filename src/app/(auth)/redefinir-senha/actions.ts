"use server";

import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { hashToken } from "@/lib/auth/tokens";
import { resetPasswordSchema } from "@/lib/validation/auth";
import { getClientIp } from "@/lib/auth/session";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { destroyAllUserSessions } from "@/lib/auth/manage-session";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";

export async function resetPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ip = await getClientIp();
  const limit = await consumeRateLimit(`reset:${ip}`, 10, 3600);
  if (!limit.ok) {
    return { error: "Muitas tentativas. Tente novamente mais tarde." };
  }

  const parsed = resetPasswordSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
    passwordConfirm: formData.get("passwordConfirm"),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { fieldErrors };
  }

  const record = await db.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(parsed.data.token) },
    include: { user: true },
  });

  if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
    return { error: "Este link é inválido ou expirou. Solicite uma nova redefinição." };
  }

  const passwordHash = await hashPassword(parsed.data.password);

  await db.$transaction([
    db.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    db.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    db.passwordResetToken.deleteMany({ where: { userId: record.userId, id: { not: record.id } } }),
  ]);

  await destroyAllUserSessions(record.userId);
  await audit({
    actorUserId: record.userId,
    action: "auth.password_reset_completed",
    entity: "User",
    entityId: record.userId,
    ip,
  });

  redirect("/login?redefinida=1");
}
