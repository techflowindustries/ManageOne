"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { destroySession } from "@/lib/auth/manage-session";
import { generateToken, hashToken } from "@/lib/auth/tokens";
import { notifyCompany } from "@/lib/services/notifications";
import { PLAN_PRICE_CENTS } from "@/lib/config";

/** Validade do link manual enviado pelo suporte (WhatsApp, telefone, etc.). */
const MANUAL_RESET_TTL_HOURS = 24;

export async function adminLogoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}

export async function confirmPaymentAction(_prev: { error?: string; success?: string }, formData: FormData) {
  const session = await requirePlatformAdmin();
  const companyId = String(formData.get("companyId") ?? "");
  const paymentId = String(formData.get("paymentId") ?? "");
  const reference = String(formData.get("reference") ?? "").trim().slice(0, 120);
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 500);

  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { id: true, name: true, subscription: true },
  });
  if (!company) return { error: "Empresa não encontrada." };
  if (!company.subscription) return { error: "Empresa sem registro de assinatura." };

  let payment = paymentId
    ? await db.payment.findFirst({ where: { id: paymentId, companyId } })
    : null;

  if (paymentId && !payment) return { error: "Pagamento não encontrado nesta empresa." };
  if (payment && payment.status === "CONFIRMADO") return { error: "Este pagamento já foi confirmado." };

  const now = new Date();
  const subscription = company.subscription;
  const base =
    subscription.currentPeriodEnd && subscription.currentPeriodEnd.getTime() > now.getTime()
      ? subscription.currentPeriodEnd
      : now;
  const periodEnd = new Date(base.getTime());
  periodEnd.setDate(periodEnd.getDate() + 30);

  const amount = payment?.amountCents ?? subscription.amountCents ?? PLAN_PRICE_CENTS;

  await db.$transaction(async (tx) => {
    if (payment) {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "CONFIRMADO",
          paidAt: now,
          confirmedById: session.user.id,
          confirmedAt: now,
          reference: reference || payment.reference,
          notes: notes || payment.notes,
        },
      });
    } else {
      await tx.payment.create({
        data: {
          companyId,
          subscriptionId: subscription.id,
          amountCents: amount,
          method: "PIX",
          status: "CONFIRMADO",
          paidAt: now,
          confirmedById: session.user.id,
          confirmedAt: now,
          reference: reference || null,
          notes: notes || null,
        },
      });
    }

    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: "ATIVA",
        startedAt: subscription.startedAt ?? now,
        currentPeriodStart: base,
        currentPeriodEnd: periodEnd,
        lastPaymentAt: now,
        suspendedAt: null,
        cancelledAt: null,
      },
    });
  });

  await notifyCompany({
    companyId,
    type: "ASSINATURA",
    title: "Pagamento confirmado",
    message: `Recebemos seu Pix de ${(amount / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}. Assinatura ativa até ${periodEnd.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
    priority: "ALTA",
    link: "/assinatura",
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "payment.confirmed_by_admin",
    entity: "Payment",
    entityId: payment?.id ?? null,
    metadata: { amount, periodEnd: periodEnd.toISOString(), reference: reference || null, admin: true },
  });

  revalidatePath("/admin");
  revalidatePath(`/admin/empresas/${companyId}`);
  revalidatePath("/assinatura");
  revalidatePath("/painel");
  return { success: "Pagamento confirmado e assinatura ativada." };
}

export async function rejectPaymentAction(_prev: { error?: string; success?: string }, formData: FormData) {
  const session = await requirePlatformAdmin();
  const companyId = String(formData.get("companyId") ?? "");
  const paymentId = String(formData.get("paymentId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);

  const payment = await db.payment.findFirst({ where: { id: paymentId, companyId } });
  if (!payment) return { error: "Pagamento não encontrado nesta empresa." };
  if (payment.status === "CONFIRMADO") return { error: "Pagamento confirmado não pode ser recusado." };
  if (!reason) return { error: "Informe o motivo da recusa." };

  await db.payment.update({
    where: { id: payment.id },
    data: { status: "RECUSADO", notes: reason, confirmedById: session.user.id, confirmedAt: new Date() },
  });

  await notifyCompany({
    companyId,
    type: "ASSINATURA",
    title: "Pagamento não identificado",
    message: `Não conseguimos confirmar o pagamento informado. Motivo: ${reason}`,
    priority: "ALTA",
    link: "/assinatura",
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "payment.rejected_by_admin",
    entity: "Payment",
    entityId: payment.id,
    metadata: { reason },
  });

  revalidatePath("/admin");
  revalidatePath(`/admin/empresas/${companyId}`);
  revalidatePath("/assinatura");
  return { success: "Pagamento recusado." };
}

export async function setSubscriptionStatusAction(_prev: { error?: string; success?: string }, formData: FormData) {
  const session = await requirePlatformAdmin();
  const companyId = String(formData.get("companyId") ?? "");
  const action = String(formData.get("action") ?? "");

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Assinatura não encontrada." };

  if (action === "suspender") {
    if (subscription.status === "CANCELADA") return { error: "Assinatura cancelada não pode ser suspensa." };
    await db.subscription.update({
      where: { id: subscription.id },
      data: { status: "SUSPENSA", suspendedAt: new Date() },
    });
    await notifyCompany({
      companyId,
      type: "ASSINATURA",
      title: "Acesso suspenso",
      message: "O acesso operacional foi suspenso. Regularize a assinatura para voltar a usar os módulos.",
      priority: "ALTA",
      link: "/assinatura",
    });
    await audit({
      companyId,
      actorUserId: session.user.id,
      action: "subscription.suspended_by_admin",
      entity: "Subscription",
      entityId: subscription.id,
    });
  } else if (action === "reativar") {
    if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd.getTime() <= Date.now()) {
      return { error: "Período vencido. Confirme um pagamento para reativar." };
    }
    await db.subscription.update({
      where: { id: subscription.id },
      data: { status: "ATIVA", suspendedAt: null },
    });
    await notifyCompany({
      companyId,
      type: "ASSINATURA",
      title: "Acesso reativado",
      message: "Sua assinatura foi reativada e os módulos voltaram a ficar disponíveis.",
      priority: "MEDIA",
      link: "/assinatura",
    });
    await audit({
      companyId,
      actorUserId: session.user.id,
      action: "subscription.reactivated_by_admin",
      entity: "Subscription",
      entityId: subscription.id,
    });
  } else {
    return { error: "Ação inválida." };
  }

  revalidatePath("/admin");
  revalidatePath(`/admin/empresas/${companyId}`);
  revalidatePath("/assinatura");
  return { success: "Assinatura atualizada." };
}

/**
 * Endereço público usado nos links do suporte.
 * Usa APP_URL quando configurado; caso contrário deriva da própria requisição,
 * para funcionar também em subdomínio gratuito (DuckDNS, afraid) sem ajuste manual.
 */
async function resolvePublicUrl(): Promise<string> {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");

  const store = await headers();
  const host = store.get("x-forwarded-host") ?? store.get("host") ?? "localhost:3000";
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const proto = store.get("x-forwarded-proto") ?? (isLocal ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Gera um link de redefinição de senha para um usuário da empresa.
 *
 * Existe para a instalação que roda sem SMTP: o administrador global entrega o
 * link ao cliente por um canal privado. O token nunca é gravado em log nem na
 * auditoria — apenas o hash vai para o banco.
 */
export async function generatePasswordResetLinkAction(
  _prev: { error?: string; link?: string; userName?: string; expiresAt?: string },
  formData: FormData,
) {
  const session = await requirePlatformAdmin();
  const companyId = String(formData.get("companyId") ?? "");
  const userId = String(formData.get("userId") ?? "");

  const membership = await db.membership.findFirst({
    where: { companyId, userId },
    select: { userId: true, user: { select: { name: true, email: true, status: true } } },
  });
  if (!membership) return { error: "Usuário não encontrado nesta empresa." };
  if (membership.user.status !== "ATIVO") {
    return { error: "Este usuário está inativo. Reative o acesso antes de gerar o link." };
  }

  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + MANUAL_RESET_TTL_HOURS * 60 * 60 * 1000);

  // Um link válido por vez: invalida os anteriores ainda não usados.
  await db.$transaction([
    db.passwordResetToken.deleteMany({ where: { userId, usedAt: null } }),
    db.passwordResetToken.create({
      data: { userId, tokenHash: hashToken(token), expiresAt },
    }),
  ]);

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "auth.password_reset_link_generated_by_admin",
    entity: "User",
    entityId: userId,
    metadata: { targetEmail: membership.user.email, expiresAt: expiresAt.toISOString(), channel: "manual" },
  });

  const base = await resolvePublicUrl();
  return {
    link: `${base}/redefinir-senha?token=${encodeURIComponent(token)}`,
    userName: membership.user.name,
    expiresAt: expiresAt.toISOString(),
  };
}
