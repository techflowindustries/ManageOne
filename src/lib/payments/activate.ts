import "server-only";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { notifyCompany } from "@/lib/services/notifications";
import { nextPeriodEnd } from "@/lib/payments/rules";

/**
 * Ativação de assinatura — caminho único usado pelo administrador e pelo
 * webhook do provedor.
 *
 * A guarda `status: "PENDENTE"` dentro do `updateMany` é a idempotência real:
 * se dois avisos do provedor chegarem ao mesmo tempo, apenas um encontra o
 * pagamento pendente e estende o período. O outro não faz nada.
 */

export type ActivationSource = "admin" | "webhook" | "check";

export type ActivationResult = { activated: boolean; periodEnd: Date | null };

export async function activatePayment(input: {
  companyId: string;
  subscriptionId: string;
  paymentId: string;
  amountCents: number;
  paidAt: Date;
  confirmedById: string | null;
  source: ActivationSource;
  reference?: string | null;
  notes?: string | null;
  providerPaymentId?: string | null;
}): Promise<ActivationResult> {
  const now = new Date();

  const result = await db.$transaction(async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: { id: input.subscriptionId, companyId: input.companyId },
      select: { id: true, startedAt: true, currentPeriodEnd: true },
    });
    if (!subscription) return null;

    const end = nextPeriodEnd(subscription.currentPeriodEnd, now);
    const base =
      subscription.currentPeriodEnd && subscription.currentPeriodEnd.getTime() > now.getTime()
        ? subscription.currentPeriodEnd
        : now;

    const updated = await tx.payment.updateMany({
      where: { id: input.paymentId, companyId: input.companyId, status: "PENDENTE" },
      data: {
        status: "CONFIRMADO",
        paidAt: input.paidAt,
        confirmedById: input.confirmedById,
        confirmedAt: now,
        ...(input.providerPaymentId ? { providerPaymentId: input.providerPaymentId } : {}),
        ...(input.reference ? { reference: input.reference } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
      },
    });

    // Já confirmado por outro caminho: não estende o período de novo.
    if (updated.count !== 1) return null;

    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: "ATIVA",
        startedAt: subscription.startedAt ?? now,
        currentPeriodStart: base,
        currentPeriodEnd: end,
        lastPaymentAt: input.paidAt,
        suspendedAt: null,
        cancelledAt: null,
      },
    });

    return { periodEnd: end };
  });

  if (!result) return { activated: false, periodEnd: null };

  const end = result.periodEnd;

  await notifyCompany({
    companyId: input.companyId,
    type: "ASSINATURA",
    title: "Pagamento confirmado",
    message: `Recebemos seu Pix de ${(input.amountCents / 100).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    })}. Assinatura ativa até ${end.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
    priority: "ALTA",
    link: "/assinatura",
  });

  await audit({
    companyId: input.companyId,
    actorUserId: input.confirmedById,
    action: input.source === "admin" ? "payment.confirmed_by_admin" : "payment.confirmed_by_webhook",
    entity: "Payment",
    entityId: input.paymentId,
    metadata: {
      amount: input.amountCents,
      periodEnd: end.toISOString(),
      source: input.source,
      reference: input.reference ?? null,
    },
  });

  return { activated: true, periodEnd: end };
}
