import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { canAccessModule, type SessionMembership } from "@/lib/auth/session";
import { hasActiveAccess } from "@/lib/payments/billing-rules";
import { SUBSCRIPTION_GRACE_DAYS, PREVIEW_ACCESS_OVERRIDE } from "@/lib/config";
import { toDateKey, zonedDateTimeToUtc } from "@/lib/format";
import { moduleLabel, roleLabel, subscriptionStatusLabel } from "@/lib/labels";
import type { ModuleKey } from "@prisma/client";

export type ShellData = {
  allowedModules: string[];
  badges: {
    appointments: number;
    quotes: number;
    stock: number;
    orders: number;
    reminders: number;
    ia: number;
  };
  unreadNotifications: number;
  subscription: {
    status: string;
    statusLabel: string;
    active: boolean;
    daysLeft: number | null;
  } | null;
};

/**
 * Dados do shell (contadores e permissões) calculados no servidor.
 * Nenhum contador é confiado ao navegador.
 */
export const getShellData = cache(async (membership: SessionMembership, userId: string): Promise<ShellData> => {
  const companyId = membership.company.id;
  const todayKey = toDateKey(new Date());
  const dayStart = zonedDateTimeToUtc(todayKey, "00:00");
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const [appointments, quotes, stock, orders, reminders, unread, sub, lowStockSetting] = await Promise.all([
    canAccessModule(membership, "AGENDA")
      ? db.appointment.count({
          where: {
            companyId,
            startsAt: { gte: dayStart, lt: dayEnd },
            status: { in: ["AGENDADO", "CONFIRMADO"] },
          },
        })
      : 0,
    canAccessModule(membership, "ORCAMENTOS")
      ? db.quote.count({ where: { companyId, status: { in: ["ENVIADO", "AGUARDANDO"] } } })
      : 0,
    canAccessModule(membership, "ESTOQUE") && membership.company.settings?.lowStockAlerts !== false
      ? db.product.count({ where: { companyId, active: true, quantity: { lte: db.product.fields.minStock } } })
      : 0,
    canAccessModule(membership, "ORDENS")
      ? db.workOrder.count({ where: { companyId, status: { in: ["ABERTA", "EM_ANDAMENTO", "AGUARDANDO"] } } })
      : 0,
    db.reminder.count({ where: { companyId, status: "PENDENTE" } }),
    db.notification.count({ where: { companyId, readAt: null, OR: [{ userId: null }, { userId }] } }),
    db.subscription.findUnique({ where: { companyId } }),
    Promise.resolve(membership.company.settings?.lowStockAlerts),
  ]);

  void lowStockSetting;

  const allowedModules = (Object.keys(moduleLabel) as ModuleKey[]).filter((key) => canAccessModule(membership, key));

  return {
    allowedModules,
    badges: { appointments, quotes, stock, orders, reminders, ia: 0 },
    unreadNotifications: unread,
    subscription: sub
      ? {
          status: sub.status,
          statusLabel: subscriptionStatusLabel[sub.status],
          active: PREVIEW_ACCESS_OVERRIDE || (sub.status === "ATIVA" && hasActiveAccess(sub, new Date(), SUBSCRIPTION_GRACE_DAYS)),
          daysLeft: sub.currentPeriodEnd
            ? Math.ceil((sub.currentPeriodEnd.getTime() - Date.now()) / 86_400_000)
            : null,
        }
      : null,
  };
});

export function shellUser(session: { user: { name: string; email: string; isPlatformAdmin: boolean }; membership: SessionMembership | null }) {
  return {
    name: session.user.name,
    email: session.user.email,
    isPlatformAdmin: session.user.isPlatformAdmin,
    roleLabel: session.membership ? roleLabel[session.membership.role] : "Sem empresa",
  };
}
