"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { requireUser } from "@/lib/auth/session";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { audit } from "@/lib/audit";
import { hashPassword, validatePasswordStrength, verifyPassword } from "@/lib/auth/password";
import { companySettingsSchema } from "@/lib/validation/operations";
import { toFieldErrors } from "@/lib/validation/form";
import { normalizeHexColor } from "@/lib/color";
import type { ActionState } from "@/lib/action-state";

export async function updateCompanySettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = companySettingsSchema.safeParse({
    name: formData.get("name"),
    businessType: formData.get("businessType"),
    phone: formData.get("phone") ?? "",
    brandColor: String(formData.get("brandColor") ?? ""),
    allowNegativeStock: formData.get("allowNegativeStock") === "on",
    lowStockAlerts: formData.get("lowStockAlerts") === "on",
    aiMonthlyLimit: formData.get("aiMonthlyLimit"),
    appointmentReminderHours: formData.get("appointmentReminderHours"),
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const brandColor = data.brandColor ? normalizeHexColor(data.brandColor) : null;

  await db.$transaction(async (tx) => {
    await tx.company.update({
      where: { id: companyId },
      data: { name: data.name, businessType: data.businessType, phone: data.phone || null },
    });
    await tx.companySettings.upsert({
      where: { companyId },
      create: {
        companyId,
        brandColor,
        allowNegativeStock: data.allowNegativeStock ?? false,
        lowStockAlerts: data.lowStockAlerts ?? true,
        aiMonthlyLimit: data.aiMonthlyLimit,
        appointmentReminderHours: data.appointmentReminderHours,
      },
      update: {
        brandColor,
        allowNegativeStock: data.allowNegativeStock ?? false,
        lowStockAlerts: data.lowStockAlerts ?? true,
        aiMonthlyLimit: data.aiMonthlyLimit,
        appointmentReminderHours: data.appointmentReminderHours,
      },
    });
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "company.settings_updated",
    entity: "Company",
    entityId: companyId,
  });

  revalidatePath("/configuracoes");
  revalidatePath("/painel");
  return { success: "Configurações salvas." };
}

export async function updateProfileAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireUser();
  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 3) return { fieldErrors: { name: "Informe seu nome completo." } };
  if (name.length > 120) return { fieldErrors: { name: "Nome muito longo." } };

  await db.user.update({ where: { id: session.user.id }, data: { name } });

  await audit({
    companyId: session.membership?.companyId ?? null,
    actorUserId: session.user.id,
    action: "profile.updated",
    entity: "User",
    entityId: session.user.id,
  });

  revalidatePath("/configuracoes");
  return { success: "Perfil atualizado." };
}

export async function changePasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireUser();
  const current = String(formData.get("currentPassword") ?? "");
  const next = String(formData.get("newPassword") ?? "");
  const confirm = String(formData.get("confirmPassword") ?? "");

  if (!current) return { fieldErrors: { currentPassword: "Informe a senha atual." } };
  if (current.length > 200 || next.length > 200) return { fieldErrors: { newPassword: "Senha inválida." } };
  if (next !== confirm) return { fieldErrors: { confirmPassword: "As senhas não coincidem." } };

  // Limita tentativas de adivinhar a senha atual a partir de uma sessão roubada.
  const limit = await consumeRateLimit(`change-password:${session.user.id}`, 8, 900);
  if (!limit.ok) return { error: "Muitas tentativas. Aguarde alguns minutos antes de tentar novamente." };

  const strength = validatePasswordStrength(next);
  if (strength) return { fieldErrors: { newPassword: strength } };

  const valid = await verifyPassword(current, session.user.passwordHash);
  if (!valid) return { fieldErrors: { currentPassword: "Senha atual incorreta." } };

  const passwordHash = await hashPassword(next);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: session.user.id }, data: { passwordHash } });
    // Mantém a sessão atual e encerra as demais, na mesma transação da troca.
    await tx.session.deleteMany({ where: { userId: session.user.id, id: { not: session.sessionId } } });
  });

  await audit({
    companyId: session.membership?.companyId ?? null,
    actorUserId: session.user.id,
    action: "profile.password_changed",
    entity: "User",
    entityId: session.user.id,
  });

  revalidatePath("/configuracoes");
  return { success: "Senha alterada. Outras sessões foram encerradas." };
}
