import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, Clock, CreditCard, Receipt } from "lucide-react";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/auth/session";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { PixPaymentPanel } from "@/components/pix/pix-payment-panel";
import { PixRenewCard } from "@/components/pix/pix-renew-card";
import { PixAutoPanel, type PendingPixCharge } from "@/components/pix/pix-auto-panel";
import { PIX_AUTOMATIC_ENABLED, PIX_PROVIDER, PLAN_NAME, PLAN_PRICE_CENTS, PLAN_PRICE_LABEL } from "@/lib/config";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { subscriptionStatusLabel, subscriptionStatusTone } from "@/lib/labels";
import type { PaymentMethod, PaymentStatus } from "@prisma/client";

export const metadata: Metadata = { title: "Assinatura" };

const paymentStatusLabel: Record<PaymentStatus, string> = {
  PENDENTE: "Pendente",
  CONFIRMADO: "Confirmado",
  RECUSADO: "Recusado",
};

const paymentMethodLabel: Record<PaymentMethod, string> = {
  PIX: "Pix",
  MANUAL: "Manual",
  OUTRO: "Outro",
};

export default async function SubscriptionPage() {
  const session = await requireMembership();
  if (session.membership.role === "FUNCIONARIO") redirect("/painel");

  const companyId = session.membership.companyId;
  const [subscription, payments, pendingCharge] = await Promise.all([
    db.subscription.findUnique({ where: { companyId } }),
    db.payment.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 24,
    }),
    db.payment.findFirst({
      where: {
        companyId,
        provider: PIX_PROVIDER,
        status: "PENDENTE",
        pixCode: { not: null },
        pixExpiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      select: { pixCode: true, pixQrBase64: true, pixExpiresAt: true, amountCents: true },
    }),
  ]);

  const autoCharge: PendingPixCharge | null = pendingCharge?.pixCode
    ? {
        pixCode: pendingCharge.pixCode,
        pixQrBase64: pendingCharge.pixQrBase64,
        expiresAt: pendingCharge.pixExpiresAt?.toISOString() ?? null,
        amountCents: pendingCharge.amountCents,
      }
    : null;

  const active =
    subscription?.status === "ATIVA" &&
    Boolean(subscription.currentPeriodEnd && subscription.currentPeriodEnd.getTime() > Date.now());

  const daysLeft = subscription?.currentPeriodEnd
    ? Math.ceil((subscription.currentPeriodEnd.getTime() - Date.now()) / 86_400_000)
    : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Assinatura</h1>
        <p className="mt-1 text-[13px] text-muted">
          {PIX_AUTOMATIC_ENABLED
            ? "Plano único, pagamento via Pix e liberação automática assim que o banco confirmar."
            : "Plano único, pagamento via Pix e ativação após confirmação manual do recebimento."}
        </p>
      </header>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{PLAN_NAME}</CardTitle>
            <p className="mt-0.5 text-[12.5px] text-muted">{PLAN_PRICE_LABEL} por mês · sem fidelidade</p>
          </div>
          {subscription ? (
            <Badge tone={subscriptionStatusTone[subscription.status]} dot>
              {subscriptionStatusLabel[subscription.status]}
            </Badge>
          ) : (
            <Badge tone="warning" dot>
              Aguardando pagamento
            </Badge>
          )}
        </CardHeader>

        <CardBody className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Valor mensal</p>
            <p className="mt-1 text-[15px] font-semibold text-ink">{formatCurrency(subscription?.amountCents ?? PLAN_PRICE_CENTS)}</p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Próximo vencimento</p>
            <p className="mt-1 text-[15px] font-semibold text-ink">
              {subscription?.currentPeriodEnd ? formatDate(subscription.currentPeriodEnd) : "A definir após ativação"}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Situação do período</p>
            <p className="mt-1 text-[15px] font-semibold text-ink">
              {active && daysLeft !== null
                ? `${daysLeft} dia${daysLeft === 1 ? "" : "s"} restante${daysLeft === 1 ? "" : "s"}`
                : "Acesso operacional bloqueado"}
            </p>
          </div>
        </CardBody>
      </Card>

      {active ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardBody className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                  <CheckCircle2 size={17} aria-hidden />
                </span>
                <div>
                  <p className="text-[13.5px] font-semibold text-ink">Assinatura ativa</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                    Renovação em {formatDate(subscription?.currentPeriodEnd)}.{" "}
                    {PIX_AUTOMATIC_ENABLED
                      ? "Pague o Pix abaixo para manter o acesso; a confirmação é automática."
                      : "O pagamento é manual via Pix e a confirmação é registrada por um administrador."}
                  </p>
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardBody className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
                  <CreditCard size={17} aria-hidden />
                </span>
                <div>
                  <p className="text-[13.5px] font-semibold text-ink">Como funciona a renovação</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                    {PIX_AUTOMATIC_ENABLED
                      ? "Gere a cobrança no QR abaixo. Assim que o banco confirmar o pagamento, o novo período é somado sozinho."
                      : "Pague o valor mensal pelo QR Code abaixo. Não é preciso enviar comprovante por aqui: a confirmação é feita após verificar o recebimento na conta bancária."}
                  </p>
                </div>
              </CardBody>
            </Card>
          </div>

          {PIX_AUTOMATIC_ENABLED ? (
            <PixAutoPanel charge={autoCharge} amountCents={subscription?.amountCents ?? PLAN_PRICE_CENTS} />
          ) : (
            <PixRenewCard amountCents={subscription?.amountCents ?? PLAN_PRICE_CENTS} />
          )}
        </>
      ) : PIX_AUTOMATIC_ENABLED ? (
        <PixAutoPanel charge={autoCharge} amountCents={subscription?.amountCents ?? PLAN_PRICE_CENTS} />
      ) : (
        <PixPaymentPanel
          awaitingConfirmation={subscription?.status === "AGUARDANDO_PAGAMENTO"}
          amountCents={subscription?.amountCents ?? PLAN_PRICE_CENTS}
        />
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Receipt size={16} className="text-muted" aria-hidden />
            <CardTitle>Histórico de pagamentos</CardTitle>
          </div>
          <span className="text-[11.5px] text-muted">
            {PIX_AUTOMATIC_ENABLED ? "Pagamentos confirmados automaticamente ou por administrador" : "Registros confirmados por administradores"}
          </span>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Data</TH>
              <TH>Valor</TH>
              <TH>Forma</TH>
              <TH>Status</TH>
              <TH>Confirmação</TH>
            </TR>
          </THead>
          <TBody>
            {payments.length === 0 ? (
              <TableEmpty colSpan={5}>
                <span className="flex flex-col items-center gap-1">
                  <Clock size={16} className="text-muted" aria-hidden />
                  Nenhum pagamento registrado ainda. Após o Pix, a confirmação aparece aqui.
                </span>
              </TableEmpty>
            ) : (
              payments.map((payment) => (
                <TR key={payment.id}>
                  <TD>{formatDate(payment.paidAt ?? payment.createdAt)}</TD>
                  <TD className="font-medium">{formatCurrency(payment.amountCents)}</TD>
                  <TD>{paymentMethodLabel[payment.method]}</TD>
                  <TD>
                    <Badge
                      tone={
                        payment.status === "CONFIRMADO" ? "success" : payment.status === "RECUSADO" ? "danger" : "warning"
                      }
                    >
                      {paymentStatusLabel[payment.status]}
                    </Badge>
                  </TD>
                  <TD className="text-[12px] text-muted">
                    {payment.confirmedAt ? formatDateTime(payment.confirmedAt) : "—"}
                  </TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>

      <div className="rounded-lg border border-line bg-white p-4 text-[12px] leading-relaxed text-muted">
        <p className="font-medium text-ink">Cancelamento</p>
        <p className="mt-1">
          Para cancelar, acesse{" "}
          <Link href="/cancelamento" className="font-medium text-brand hover:text-brand-strong">
            Política de cancelamento
          </Link>{" "}
          ou abra um chamado no{" "}
          <Link href="/suporte" className="font-medium text-brand hover:text-brand-strong">
            suporte
          </Link>
          . O cancelamento não apaga os dados imediatamente; eles ficam preservados pelo prazo legal.
        </p>
      </div>
    </div>
  );
}
