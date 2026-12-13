import type { Metadata } from "next";
import Link from "next/link";
import { Bell, Check, Inbox } from "lucide-react";
import { requireActiveSubscription } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { formatDateTime, relativeTime } from "@/lib/format";
import { priorityLabel, priorityTone } from "@/lib/labels";
import { markAllNotificationsReadAction, markNotificationReadAction } from "./actions";

export const metadata: Metadata = { title: "Notificações" };

type SearchParams = Promise<{ filtro?: string }>;

export default async function NotificationsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireActiveSubscription();
  const params = await searchParams;
  const companyId = session.membership.companyId;
  const userId = session.user.id;
  const onlyUnread = params.filtro !== "todas";

  const visibility = { OR: [{ userId: null }, { userId }] };

  const [notifications, unreadCount, totalCount] = await Promise.all([
    db.notification.findMany({
      where: { companyId, ...visibility, ...(onlyUnread ? { readAt: null } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.notification.count({ where: { companyId, ...visibility, readAt: null } }),
    db.notification.count({ where: { companyId, ...visibility } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notificações"
        description="Avisos internos gerados pela operação: agenda, orçamentos, estoque e ordens."
        actions={
          unreadCount > 0 ? (
            <form action={markAllNotificationsReadAction}>
              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[13px] font-medium text-slate-600 hover:bg-surface"
              >
                <Check size={14} aria-hidden /> Marcar todas como lidas
              </button>
            </form>
          ) : null
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Não lidas" value={String(unreadCount)} tone={unreadCount > 0 ? "brand" : "success"} />
        <StatTile label="Total visível" value={String(totalCount)} />
        <StatTile label="Exibindo" value={String(notifications.length)} hint={onlyUnread ? "somente não lidas" : "todas"} />
      </div>

      <Card>
        <CardBody className="flex items-center gap-1.5 px-4 py-2.5">
          {[
            { key: "", label: "Não lidas" },
            { key: "todas", label: "Todas" },
          ].map((tab) => {
            const active = tab.key === "todas" ? !onlyUnread : onlyUnread;
            return (
              <Link
                key={tab.key}
                href={`/notificacoes${tab.key ? `?filtro=${tab.key}` : ""}`}
                className={
                  active
                    ? "rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink"
                }
              >
                {tab.label}
              </Link>
            );
          })}
        </CardBody>
      </Card>

      {notifications.length === 0 ? (
        <Card>
          <EmptyState
            icon={onlyUnread ? Inbox : Bell}
            title={onlyUnread ? "Nenhuma notificação não lida" : "Nenhuma notificação"}
            description={
              onlyUnread
                ? "Quando algo importante acontecer na operação, o aviso aparece aqui."
                : "Os avisos gerados pelos módulos aparecem nesta caixa."
            }
          />
        </Card>
      ) : (
        <div className="space-y-2">
          {notifications.map((notification) => (
            <Card key={notification.id} className={notification.readAt ? undefined : "border-brand/25 bg-[#fdfefe]"}>
              <CardBody className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {!notification.readAt ? <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-label="Não lida" /> : null}
                    <p className="text-[13px] font-semibold text-ink">{notification.title}</p>
                    <Badge tone={priorityTone[notification.priority]}>{priorityLabel[notification.priority]}</Badge>
                    <Badge tone="neutral">{notification.type.toLowerCase()}</Badge>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-slate-700">{notification.message}</p>
                  <p className="mt-1 text-[11px] text-muted" title={formatDateTime(notification.createdAt)}>
                    {relativeTime(notification.createdAt)}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {notification.link ? (
                    <Link
                      href={notification.link}
                      className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-brand hover:bg-surface"
                    >
                      Abrir
                    </Link>
                  ) : null}
                  {!notification.readAt ? (
                    <form action={markNotificationReadAction}>
                      <input type="hidden" name="id" value={notification.id} />
                      <button
                        type="submit"
                        className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-surface"
                      >
                        Marcar lida
                      </button>
                    </form>
                  ) : (
                    <span className="text-[11px] text-muted">lida</span>
                  )}
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
