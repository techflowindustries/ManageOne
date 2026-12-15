import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, KeyRound, Receipt, ShieldCheck, Users } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatCurrency, formatDate, formatDateTime, relativeTime } from "@/lib/format";
import { roleLabel, subscriptionStatusLabel, subscriptionStatusTone } from "@/lib/labels";
import { hasActiveAccess } from "@/lib/payments/billing-rules";
import { SUBSCRIPTION_GRACE_DAYS } from "@/lib/config";
import {
  AdminNonRecurringCancellation,
  AdminRecurringControls,
  SubscriptionStatusForm,
} from "./payment-actions";
import { PasswordLinkForm } from "./password-link-form";

export const metadata: Metadata = { title: "Empresa" };

type Params = Promise<{ id: string }>;

export default async function AdminCompanyPage({ params }: { params: Params }) {
  await requirePlatformAdmin();
  const { id } = await params;

  const company = await db.company.findUnique({
    where: { id },
    include: {
      subscription: true,
      memberships: {
        include: { user: { select: { name: true, email: true, status: true, lastLoginAt: true, isPlatformAdmin: true } } },
        orderBy: { createdAt: "asc" },
      },
      payments: { orderBy: { createdAt: "desc" }, take: 12 },
      auditLogs: {
        orderBy: { createdAt: "desc" },
        take: 12,
        include: { actor: { select: { name: true } } },
      },
      _count: { select: { customers: true, appointments: true, quotes: true, products: true, workOrders: true } },
    },
  });

  if (!company) notFound();

  // Eventos do provedor relacionados a esta empresa: ids de order, pagamento,
  // cobrança recorrente e a assinatura (preapproval). `WebhookEvent` não tem
  // companyId, então o vínculo é feito pelos identificadores do provedor.
  const providerResourceIds = Array.from(
    new Set(
      [
        ...company.payments.flatMap((payment) => [
          payment.providerOrderId,
          payment.providerPaymentId,
          payment.providerAuthorizedPaymentId,
        ]),
        company.subscription?.providerPreapprovalId ?? null,
      ].filter((value): value is string => Boolean(value)),
    ),
  );

  const webhookEvents = providerResourceIds.length
    ? await db.webhookEvent.findMany({
        where: { resourceId: { in: providerResourceIds } },
        orderBy: { receivedAt: "desc" },
        take: 12,
        select: {
          id: true,
          topic: true,
          resourceId: true,
          result: true,
          receivedAt: true,
          processedAt: true,
        },
      })
    : [];

  const pendingPayment = company.payments.find((payment) => payment.status === "PENDENTE");
  const now = new Date();
  const subActive =
    company.subscription?.status === "ATIVA" &&
    hasActiveAccess(company.subscription, now, SUBSCRIPTION_GRACE_DAYS);

  return (
    <div className="space-y-4">
      <PageHeader
        title={company.name}
        description={`${company.businessType} · cadastrada em ${formatDate(company.createdAt)} · ${company.memberships.length} usuário(s)`}
        breadcrumb={[
          { href: "/admin", label: "Empresas" },
          { href: `/admin/empresas/${company.id}`, label: company.name },
        ]}
        actions={
          <Link
            href="/admin"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-muted hover:text-ink"
          >
            <ArrowLeft size={14} aria-hidden /> Voltar
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Receipt size={15} className="text-muted" aria-hidden /> Pagamentos
              </CardTitle>
              <span className="text-[11.5px] text-muted">
                {company.payments.length === 0 ? "nenhum registro" : `${company.payments.length} registro(s)`}
              </span>
            </CardHeader>
            <CardBody className="space-y-3">
              {pendingPayment ? (
                <div className="rounded-lg border border-[#f5e3c6] bg-warning-soft/50 p-3">
                  <p className="text-[12.5px] font-semibold text-[#7a4807]">
                    {pendingPayment.providerOrderId ? "Cobrança automática pendente" : "Pix pendente"} de{" "}
                    {formatCurrency(pendingPayment.amountCents)} · {relativeTime(pendingPayment.createdAt)}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#7a4807]/80">
                    {pendingPayment.providerOrderId
                      ? "A liberação é automática quando o Mercado Pago confirmar o pagamento."
                      : "Registro anterior ao modelo Mercado Pago. A confirmação manual foi desativada."}
                  </p>
                  {pendingPayment.providerOrderId ? (
                    <p className="mt-1 truncate text-[11px] text-[#7a4807]/70">
                      Order: {pendingPayment.providerOrderId}
                      {pendingPayment.providerStatus ? ` · ${pendingPayment.providerStatus}` : ""}
                    </p>
                  ) : null}
                </div>
              ) : company.payments.length === 0 ? (
                <p className="text-[11.5px] text-muted">
                  Nenhum pagamento registrado. A confirmação é automática pelo Mercado Pago.
                </p>
              ) : null}

              {company.payments.length > 0 ? (
                <div className="divide-y divide-line rounded-lg border border-line">
                  {company.payments.map((payment) => (
                    <div key={payment.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span className="text-[12.5px] font-medium tabular-nums text-ink">{formatCurrency(payment.amountCents)}</span>
                      <Badge
                        tone={payment.status === "CONFIRMADO" ? "success" : payment.status === "RECUSADO" ? "danger" : "warning"}
                      >
                        {payment.status === "CONFIRMADO" ? "Confirmado" : payment.status === "RECUSADO" ? "Recusado" : "Pendente"}
                      </Badge>
                      <span className="text-[11px] text-muted">{formatDateTime(payment.paidAt ?? payment.createdAt)}</span>
                      <span className="text-[11px] text-muted">
                        · {payment.method === "CARTAO" ? "Cartão" : payment.method === "PIX" ? "Pix" : "Manual"}
                        {payment.providerAuthorizedPaymentId
                          ? " recorrente"
                          : payment.providerOrderId
                            ? " automático"
                            : ""}
                      </span>
                      {payment.reference ? <span className="text-[11px] text-muted">· {payment.reference}</span> : null}
                      {payment.providerStatus && payment.status !== "CONFIRMADO" ? (
                        <span className="text-[11px] text-muted">· {payment.providerStatus}</span>
                      ) : null}
                      {payment.status === "PENDENTE" && pendingPayment?.id !== payment.id ? (
                        <span className="ml-auto text-[11px] font-medium text-warning">aguardando</span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users size={15} className="text-muted" aria-hidden /> Usuários da empresa
              </CardTitle>
            </CardHeader>
            <div className="divide-y divide-line">
              {company.memberships.map((membership) => (
                <div key={membership.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-medium text-ink">{membership.user.name}</p>
                    <p className="truncate text-[11px] text-muted">{membership.user.email}</p>
                  </div>
                  <span className="ml-auto flex flex-wrap items-center gap-1.5">
                    {membership.user.isPlatformAdmin ? <Badge tone="navy">admin global</Badge> : null}
                    <Badge tone={membership.role === "PROPRIETARIO" ? "navy" : "neutral"}>{roleLabel[membership.role]}</Badge>
                    <Badge tone={membership.active ? "success" : "danger"}>{membership.active ? "ativo" : "inativo"}</Badge>
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound size={15} className="text-muted" aria-hidden /> Redefinição de senha
              </CardTitle>
              <span className="text-[11.5px] text-muted">entrega manual</span>
            </CardHeader>
            <CardBody>
              <p className="mb-3 text-[11.5px] leading-relaxed text-muted">
                Para instalações sem envio de e-mail. Gere o link e entregue ao titular pelo WhatsApp ou telefone — o
                usuário define a nova senha sozinho, sem você ver a senha dele.
              </p>
              <PasswordLinkForm
                companyId={company.id}
                members={company.memberships
                  .filter((membership) => membership.active && membership.user.status === "ATIVO")
                  .map((membership) => ({
                    id: membership.userId,
                    name: membership.user.name,
                    email: membership.user.email,
                    role: membership.role,
                  }))}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck size={15} className="text-muted" aria-hidden /> Auditoria recente
              </CardTitle>
            </CardHeader>
            <div className="divide-y divide-line">
              {company.auditLogs.length === 0 ? (
                <p className="px-4 py-3 text-[12px] text-muted">Nenhum evento registrado.</p>
              ) : (
                company.auditLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <span className="text-[11.5px] font-medium text-ink">{log.action}</span>
                    <span className="text-[11px] text-muted">{log.entity}</span>
                    <span className="ml-auto text-[11px] text-muted">
                      {log.actor?.name ?? "sistema"} · {relativeTime(log.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 size={15} className="text-muted" aria-hidden /> Assinatura
              </CardTitle>
              {company.subscription ? (
                <Badge tone={subscriptionStatusTone[company.subscription.status]}>
                  {subscriptionStatusLabel[company.subscription.status]}
                </Badge>
              ) : (
                <Badge tone="neutral">Sem assinatura</Badge>
              )}
            </CardHeader>
            <CardBody className="space-y-2.5 text-[12px]">
              {company.subscription ? (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Valor</span>
                    <span className="font-medium tabular-nums text-ink">{formatCurrency(company.subscription.amountCents)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Modo de cobrança</span>
                    <span className="text-ink">
                      {company.subscription.billingMode === "CARD_RECURRING" ? "Cartão recorrente" : "Pix"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Início</span>
                    <span className="text-ink">{formatDate(company.subscription.startedAt)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Período atual</span>
                    <span className="text-ink">{formatDate(company.subscription.currentPeriodEnd)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Próxima cobrança</span>
                    <span className="text-ink">{formatDate(company.subscription.nextChargeAt)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Último pagamento</span>
                    <span className="text-ink">{formatDate(company.subscription.lastPaymentAt)}</span>
                  </div>

                  {company.subscription.providerPreapprovalId ? (
                    <div className="space-y-1 border-t border-line pt-2.5">
                      <div className="flex justify-between gap-2">
                        <span className="text-muted">Cartão</span>
                        <span className="text-ink">
                          {company.subscription.cardBrand
                            ? company.subscription.cardBrand.toUpperCase()
                            : "—"}{" "}
                          {company.subscription.cardLast4 ? `•••• ${company.subscription.cardLast4}` : ""}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted">Estado no provedor</span>
                        <span className="text-ink">{company.subscription.providerStatus ?? "—"}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted">Preapproval</span>
                        <span className="max-w-[60%] truncate text-right font-mono text-[10.5px] text-muted">
                          {company.subscription.providerPreapprovalId}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {company.subscription.cancelAtPeriodEnd ? (
                    <p className="rounded-md bg-brand-soft/60 px-2.5 py-2 text-[11px] leading-relaxed text-brand-strong">
                      Cancelamento solicitado
                      {company.subscription.cancelledAt
                        ? ` em ${formatDateTime(company.subscription.cancelledAt)}`
                        : ""}
                      . O acesso segue até o fim do período pago.
                    </p>
                  ) : null}

                  <div className="border-t border-line pt-2.5">
                    <SubscriptionStatusForm companyId={company.id} active={Boolean(subActive)} />
                  </div>

                  {company.subscription.providerPreapprovalId ? (
                    <div className="border-t border-line pt-2.5">
                      <AdminRecurringControls
                        companyId={company.id}
                        providerStatus={company.subscription.providerStatus}
                        cancelled={(company.subscription.providerStatus ?? "").toLowerCase() === "cancelled"}
                      />
                    </div>
                  ) : (
                    <div className="border-t border-line pt-2.5">
                      <AdminNonRecurringCancellation
                        companyId={company.id}
                        cancelled={
                          company.subscription.cancelAtPeriodEnd ||
                          company.subscription.status === "CANCELADA"
                        }
                      />
                    </div>
                  )}
                </>
              ) : (
                <p className="text-muted">Nenhuma assinatura registrada para esta empresa.</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Uso da conta</CardTitle>
            </CardHeader>
            <CardBody className="space-y-1.5 text-[12px]">
              <div className="flex justify-between gap-2">
                <span className="text-muted">Clientes</span>
                <span className="tabular-nums text-ink">{company._count.customers}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted">Agendamentos</span>
                <span className="tabular-nums text-ink">{company._count.appointments}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted">Orçamentos</span>
                <span className="tabular-nums text-ink">{company._count.quotes}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted">Produtos</span>
                <span className="tabular-nums text-ink">{company._count.products}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted">Ordens</span>
                <span className="tabular-nums text-ink">{company._count.workOrders}</span>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Eventos do provedor</CardTitle>
              <span className="text-[11.5px] text-muted">
                {webhookEvents.length === 0 ? "nenhum" : `${webhookEvents.length} recente(s)`}
              </span>
            </CardHeader>
            <div className="divide-y divide-line">
              {webhookEvents.length === 0 ? (
                <p className="px-4 py-3 text-[12px] text-muted">
                  Nenhuma notificação do Mercado Pago vinculada a esta empresa.
                </p>
              ) : (
                webhookEvents.map((event) => (
                  <div key={event.id} className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11.5px] font-medium text-ink">{event.topic}</span>
                      <Badge tone={event.processedAt ? "success" : "warning"}>
                        {event.processedAt ? "processado" : "pendente"}
                      </Badge>
                      <span className="ml-auto text-[11px] text-muted">{relativeTime(event.receivedAt)}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted">{event.result ?? "sem resultado"}</p>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
