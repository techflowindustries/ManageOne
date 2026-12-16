"use server";

import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { hashToken } from "@/lib/auth/tokens";
import { resetPasswordSchema } from "@/lib/validation/auth";
import { getClientIp } from "@/lib/auth/session";
import { consumeRateLimit } from "@/lib/security/rate-limit";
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

  // Consome o token atomicamente: duas requisições simultâneas não podem
  // redefinir a senha usando o mesmo link.
  const completed = await db.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return false;

    await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
    await tx.passwordResetToken.deleteMany({
      where: { userId: record.userId, id: { not: record.id } },
    });
    // Revogar as sessões na MESMA transação: se a exclusão falhar, a senha não
    // muda e o link continua consumível; nunca fica senha nova com sessão antiga.
    await tx.session.deleteMany({ where: { userId: record.userId } });
    // Consumo do link e auditoria também são atômicos: o evento não pode se
    // perder se o processo cair depois do commit (ou gravar em duplicidade num
    // retry, já que só chega aqui quem consumiu o token de fato).
    await tx.auditLog.create({
      data: {
        actorUserId: record.userId,
        action: "auth.password_reset_completed",
        entity: "User",
        entityId: record.userId,
        metadata: { sessionsRevoked: true, credential: "password_reset_link" },
        ip,
      },
    });
    return true;
  });

  if (!completed) {
    return { error: "Este link já foi utilizado ou expirou. Solicite uma nova redefinição." };
  }

  redirect("/login?redefinida=1");
}
