"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { destroySession } from "@/lib/auth/manage-session";
import { generateToken, hashToken } from "@/lib/auth/tokens";
import { notifyCompany } from "@/lib/services/notifications";
import { activatePayment } from "@/lib/payments/activate";
import { cancelRecurringSubscription, syncPreapproval } from "@/lib/payments/subscriptions";
import { PLAN_PRICE_CENTS } from "@/lib/config";
import {
  IDENTITY_EVIDENCE_MIN,
  identityVerificationMethodLabel,
  isIdentityVerificationMethod,
  normalizeIdentityEvidence,
} from "@/lib/privacy-identity";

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
  const amount = payment?.amountCents ?? subscription.amountCents ?? PLAN_PRICE_CENTS;

  if (!payment) {
    payment = await db.payment.create({
      data: {
        companyId,
        subscriptionId: subscription.id,
        amountCents: amount,
        method: "PIX",
        status: "PENDENTE",
        reference: reference || null,
        notes: notes || null,
      },
    });
  }

  const result = await activatePayment({
    companyId,
    subscriptionId: subscription.id,
    paymentId: payment.id,
    amountCents: amount,
    paidAt: now,
    confirmedById: session.user.id,
    source: "admin",
    reference: reference || payment.reference,
    notes: notes || payment.notes,
  });

  if (!result.activated) return { error: "Este pagamento já foi confirmado." };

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

  if (!companyId || !paymentId) return { error: "Pagamento não encontrado nesta empresa." };
  if (!reason) return { error: "Informe o motivo da recusa." };

  // A leitura inicial fornece contexto; a condição no UPDATE impede que uma
  // confirmação concorrente seja sobrescrita por uma recusa atrasada.
  const payment = await db.payment.findFirst({ where: { id: paymentId, companyId } });
  if (!payment) return { error: "Pagamento não encontrado nesta empresa." };
  if (payment.status !== "PENDENTE") return { error: "Somente pagamentos pendentes podem ser recusados." };

  const updated = await db.payment.updateMany({
    where: { id: paymentId, companyId, status: "PENDENTE" },
    data: { status: "RECUSADO", notes: reason, confirmedById: session.user.id, confirmedAt: new Date() },
  });
  if (updated.count !== 1) return { error: "O pagamento deixou de estar pendente durante a operação. Atualize a página." };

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

  if (!companyId) return { error: "Empresa inválida." };
  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Assinatura não encontrada." };

  const now = new Date();
  if (action === "suspender") {
    if (subscription.status === "CANCELADA") return { error: "Assinatura cancelada não pode ser suspensa." };
    const updated = await db.subscription.updateMany({
      where: { id: subscription.id, companyId, status: { not: "CANCELADA" } },
      data: { status: "SUSPENSA", suspendedAt: now },
    });
    if (updated.count !== 1) return { error: "A assinatura foi alterada por outra operação. Atualize a página." };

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
    if (subscription.status === "CANCELADA") {
      return { error: "Assinatura cancelada não pode ser reativada por este controle. Confirme um novo pagamento." };
    }
    if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd.getTime() <= now.getTime()) {
      return { error: "Período vencido. Confirme um pagamento para reativar." };
    }
    const updated = await db.subscription.updateMany({
      where: {
        id: subscription.id,
        companyId,
        status: { not: "CANCELADA" },
        currentPeriodEnd: { gt: now },
      },
      data: { status: "ATIVA", suspendedAt: null },
    });
    if (updated.count !== 1) return { error: "A assinatura foi alterada ou venceu durante a operação. Atualize a página." };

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
 * Cancela a cobrança automática em nome do cliente (suporte).
 *
 * Mesma regra do cliente: encerra as cobranças futuras no provedor e preserva
 * o acesso até o fim do período pago. Nunca marca a assinatura como CANCELADA
 * com período ainda válido.
 */
export async function adminCancelRecurringAction(
  _prev: { error?: string; success?: string },
  formData: FormData,
) {
  const session = await requirePlatformAdmin();
  const companyId = String(formData.get("companyId") ?? "");

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription) return { error: "Assinatura não encontrada." };
  if (!subscription.providerPreapprovalId) {
    return { error: "Esta empresa não possui cobrança recorrente." };
  }

  try {
    const result = await cancelRecurringSubscription({
      companyId,
      actorUserId: session.user.id,
      byAdmin: true,
    });
    if (!result.ok) return { error: result.reason };

    await notifyCompany({
      companyId,
      type: "ASSINATURA",
      title: "Cobrança automática cancelada",
      message: subscription.currentPeriodEnd
        ? `As cobranças futuras no cartão foram encerradas. Seu acesso continua até ${subscription.currentPeriodEnd.toLocaleDateString(
            "pt-BR",
            { timeZone: "America/Sao_Paulo" },
          )}.`
        : "As cobranças futuras no cartão foram encerradas.",
      priority: "MEDIA",
      link: "/assinatura",
    });

    revalidatePath("/admin");
    revalidatePath(`/admin/empresas/${companyId}`);
    revalidatePath("/assinatura");
    return { success: "Cobrança recorrente cancelada. O acesso segue até o fim do período pago." };
  } catch (error) {
    console.error(
      "[admin] falha ao cancelar recorrência",
      error instanceof Error ? error.message : "erro",
    );
    return { error: "O provedor não confirmou o cancelamento. Tente novamente em instantes." };
  }
}

/** Consulta o estado da assinatura recorrente no provedor (sem liberar acesso). */
export async function adminSyncRecurringAction(
  _prev: { error?: string; success?: string },
  formData: FormData,
) {
  await requirePlatformAdmin();
  const companyId = String(formData.get("companyId") ?? "");

  const subscription = await db.subscription.findUnique({ where: { companyId } });
  if (!subscription?.providerPreapprovalId) {
    return { error: "Esta empresa não possui cobrança recorrente." };
  }

  try {
    const synced = await syncPreapproval(subscription);
    revalidatePath(`/admin/empresas/${companyId}`);
    return { success: `Estado no provedor: ${synced.status ?? "desconhecido"}.` };
  } catch (error) {
    console.error("[admin] falha ao sincronizar recorrência", error instanceof Error ? error.message : "erro");
    return { error: "Não foi possível consultar o provedor agora." };
  }
}

/**
 * Endereço público usado nos links do suporte.
 * Usa APP_URL quando configurado; caso contrário deriva da própria requisição,
 * para funcionar também em subdomínio gratuito (DuckDNS, afraid) sem ajuste manual.
 */
async function resolvePublicUrl(): Promise<string> {
  const configured = process.env.APP_URL?.trim();
  const vercelHost = process.env.VERCEL_URL?.trim();
  const candidate = configured || (vercelHost ? `https://${vercelHost}` : "http://localhost:3000");

  try {
    const url = new URL(candidate);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
      throw new Error("Protocolo inválido");
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error("URL pública inválida");
    }
    return url.origin;
  } catch {
    throw new Error("APP_URL ou VERCEL_URL não contém um endereço público válido.");
  }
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
    // Apenas vínculos ativos: um usuário removido da empresa não deve receber
    // link de redefinição por este caminho.
    where: { companyId, userId, active: true },
    select: { userId: true, user: { select: { name: true, email: true, status: true } } },
  });
  if (!membership) return { error: "Usuário não encontrado nesta empresa." };
  if (membership.user.status !== "ATIVO") {
    return { error: "Este usuário está inativo. Reative o acesso antes de gerar o link." };
  }

  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + MANUAL_RESET_TTL_HOURS * 60 * 60 * 1000);

  // Um link válido por vez: bloqueia a linha do usuário para que duas chamadas
  // concorrentes não deixem dois tokens válidos ao mesmo tempo.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    await tx.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });
    await tx.passwordResetToken.create({
      data: { userId, tokenHash: hashToken(token), expiresAt },
    });
  });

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


/** Atualiza o andamento de um chamado de suporte vindo de /suporte. */
export async function updateSupportTicketAction(formData: FormData): Promise<void> {
  const session = await requirePlatformAdmin();
  const ticketId = String(formData.get("ticketId") ?? "").trim();
  const status = String(formData.get("status") ?? "").trim();
  const resolution = String(formData.get("resolution") ?? "").trim().slice(0, 2000);

  if (!ticketId || !["EM_ANDAMENTO", "RESOLVIDO"].includes(status)) {
    throw new Error("Atualização de chamado inválida.");
  }
  if (status === "RESOLVIDO" && resolution.length < 10) {
    throw new Error("Registre a resolução do chamado (mínimo 10 caracteres).");
  }

  const ticket = await db.supportTicket.findUnique({
    where: { id: ticketId },
    select: { id: true, companyId: true, subject: true },
  });
  if (!ticket) throw new Error("Chamado não encontrado.");

  const updated = await db.supportTicket.updateMany({
    where: {
      id: ticketId,
      status: status === "EM_ANDAMENTO" ? "ABERTO" : { in: ["ABERTO", "EM_ANDAMENTO"] },
    },
    data: status === "RESOLVIDO" ? { status: "RESOLVIDO", resolution } : { status: "EM_ANDAMENTO" },
  });
  if (updated.count !== 1) {
    throw new Error("Chamado não encontrado ou já encerrado. Atualize a página.");
  }

  await audit({
    actorUserId: session.user.id,
    action: "support.ticket_updated",
    entity: "SupportTicket",
    entityId: ticketId,
    metadata: { status },
  });

  if (status === "RESOLVIDO") {
    // Aviso interno para a empresa; falha aqui não desfaz a resolução já gravada.
    try {
      await notifyCompany({
        companyId: ticket.companyId,
        type: "SISTEMA",
        title: "Chamado de suporte resolvido",
        message: `Seu chamado "${ticket.subject}" foi respondido/encerrado pelo suporte.`,
        priority: "MEDIA",
        link: "/suporte",
      });
    } catch (error) {
      console.error("[admin/suporte] falha ao notificar empresa", error instanceof Error ? error.message : "erro");
    }
  }

  revalidatePath("/admin/suporte");
}

/** Confirmação manual de identidade do titular da solicitação LGPD. */
export async function verifyDataRequestIdentityAction(formData: FormData): Promise<void> {
  const session = await requirePlatformAdmin();
  const requestId = String(formData.get("requestId") ?? "").trim();
  const confirmation = formData.get("identityConfirmed") === "on";
  const method = String(formData.get("identityMethod") ?? "").trim();
  const evidence = normalizeIdentityEvidence(formData.get("identityEvidence"));
  if (!requestId || !confirmation) throw new Error("Confirme a verificação de identidade antes de continuar.");
  if (!isIdentityVerificationMethod(method)) throw new Error("Selecione o método usado para verificar a identidade.");
  if (evidence.length < IDENTITY_EVIDENCE_MIN) {
    throw new Error("Descreva a evidência resumida da verificação (mínimo 10 caracteres), sem anexar documentos completos.");
  }
  const methodLabel = identityVerificationMethodLabel(method);

  await db.$transaction(async (tx) => {
    const result = await tx.dataRequest.updateMany({
      where: { id: requestId, identityVerifiedAt: null, status: "ABERTA" },
      data: {
        identityVerifiedAt: new Date(),
        identityVerifiedById: session.user.id,
        handledById: session.user.id,
        status: "EM_ANALISE",
      },
    });
    if (result.count !== 1) {
      throw new Error("Solicitação não encontrada ou já alterada. Atualize a página.");
    }

    // A mudança de estado e o evento são atômicos: falha de auditoria reverte a
    // decisão. Método e evidência resumida ficam no metadata, sem nova coluna.
    await tx.auditLog.create({
      data: {
        actorUserId: session.user.id,
        action: "privacy_request.identity_verified",
        entity: "DataRequest",
        entityId: requestId,
        metadata: { method, methodLabel, evidence },
      },
    });
  });
  revalidatePath("/admin/solicitacoes");
  revalidatePath(`/admin/solicitacoes/${requestId}`);
}

/** Registra a decisão final; não executa exclusão, exportação ou alteração de dados. */
export async function resolveDataRequestAction(formData: FormData): Promise<void> {
  const session = await requirePlatformAdmin();
  const requestId = String(formData.get("requestId") ?? "").trim();
  const status = String(formData.get("status") ?? "");
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 2000);

  if (!requestId || !["CONCLUIDA", "RECUSADA"].includes(status)) {
    throw new Error("Decisão inválida.");
  }
  if (notes.length < 10) throw new Error("Registre uma justificativa ou resumo da resposta (mínimo 10 caracteres).");

  // Conclusão exige identidade verificada e análise em curso. A recusa pode ser
  // registrada desde a abertura (ex.: pedido fraudulento ou duplicado), sem
  // verificação de identidade, para não deixar a fila travada.
  const canResolve = status === "CONCLUIDA";
  await db.$transaction(async (tx) => {
    const result = await tx.dataRequest.updateMany({
      where: canResolve
        ? { id: requestId, identityVerifiedAt: { not: null }, status: "EM_ANALISE" }
        : { id: requestId, status: { in: ["ABERTA", "EM_ANALISE"] } },
      data: {
        status: status as "CONCLUIDA" | "RECUSADA",
        notes,
        handledById: session.user.id,
        resolvedAt: new Date(),
      },
    });
    if (result.count !== 1) {
      throw new Error(
        canResolve
          ? "Para concluir, a solicitação precisa estar com identidade verificada e em análise."
          : "Solicitação não encontrada ou já encerrada. Atualize a página.",
      );
    }

    // A decisão só é confirmada se o evento de auditoria também for persistido.
    await tx.auditLog.create({
      data: {
        actorUserId: session.user.id,
        action: status === "CONCLUIDA" ? "privacy_request.completed" : "privacy_request.rejected",
        entity: "DataRequest",
        entityId: requestId,
        metadata: { status, noteLength: notes.length },
      },
    });
  });
  revalidatePath("/admin/solicitacoes");
  revalidatePath(`/admin/solicitacoes/${requestId}`);
}
