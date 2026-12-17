import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, CheckCircle2, Clock, CreditCard, Receipt, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/auth/session";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR, TableEmpty } from "@/components/ui/table";
import { PixOrderPanel, type BillingPixCharge } from "@/components/billing/pix-order-panel";
import { CardSubscriptionForm } from "@/components/billing/card-subscription-form";
import { RecurringControls } from "@/components/billing/recurring-controls";
import { LegacyCancellationControls } from "@/components/billing/legacy-cancellation";
import { PreviewSubscriptionSimulator } from "@/components/billing/preview-subscription-simulator";
import { BillingTabs } from "@/components/billing/billing-tabs";
import {
  MERCADOPAGO_PUBLIC_KEY,
  IS_PREVIEW_DEPLOYMENT,
  MERCADOPAGO_ENV,
  MERCADOPAGO_SANDBOX,
  MERCADOPAGO_CHECKOUT_ENABLED,
  MP_CARD_RECURRING_ENABLED,
  MP_PIX_ORDERS_ENABLED,
  PIX_PROVIDER,
  PLAN_PRICE_CENTS,
  SUBSCRIPTION_GRACE_DAYS,
  PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED,
} from "@/lib/config";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { CURRENT_PLAN, resolvePlan } from "@/lib/plans";
import { subscriptionStatusLabel, subscriptionStatusTone } from "@/lib/labels";
import {
  canStartPix,
  hasActiveAccess,
  isNonRecurringSubscription,
  isRecurringActive,
  resolveNextChargeAt,
} from "@/lib/payments/billing-rules";
import type { BillingMode, PaymentMethod, PaymentStatus } from "@prisma/client";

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
  CARTAO: "Cartão",
};

const billingModeLabel: Record<BillingMode, string> = {
  PIX_MANUAL: "Pix",
  CARD_RECURRING: "Cartão recorrente",
};

const providerStatusLabel: Record<string, string> = {
  authorized: "Autorizada",
  pending: "Aguardando autorização",
  paused: "Pausada",
  cancelled: "Cancelada",
  finished: "Encerrada",
};

function paymentOrigin(payment: {
  method: PaymentMethod;
  provider: string | null;
  providerOrderId: string | null;
  providerAuthorizedPaymentId: string | null;
}): string {
  if (payment.providerAuthorizedPaymentId) return "Cartão recorrente";
  if (payment.providerOrderId) return "Pix automático";
  if (payment.provider) return "Mercado Pago";
  return payment.method === "CARTAO" ? "Cartão" : "Manual";
}

export default async function SubscriptionPage() {
  const session = await requireMembership();
  if (session.membership.role === "FUNCIONARIO") redirect("/painel");

  const companyId = session.membership.companyId;
  const now = new Date();
  const pixTestMode = IS_PREVIEW_DEPLOYMENT && MERCADOPAGO_ENV === "test";

  const [subscription, payments, pendingPix] = await Promise.all([
    db.subscription.findUnique({ where: { companyId } }),
    db.payment.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 24,
    }),
    db.payment.findFirst({
      where: {
        companyId,
        method: "PIX",
        provider: PIX_PROVIDER,
        status: "PENDENTE",
        providerOrderId: { not: null },
        pixCode: { not: null },
        ...(pixTestMode ? { amountCents: 5000 } : {}),
      },
      orderBy: { createdAt: "desc" },
      select: {
        pixCode: true,
        pixQrBase64: true,
        pixTicketUrl: true,
        pixExpiresAt: true,
        amountCents: true,
      },
    }),
  ]);

  const active = hasActiveAccess(subscription, now, SUBSCRIPTION_GRACE_DAYS);
  const daysLeft = subscription?.currentPeriodEnd
    ? Math.ceil((subscription.currentPeriodEnd.getTime() - now.getTime()) / 86_400_000)
    : null;

  const amountCents = subscription?.amountCents ?? PLAN_PRICE_CENTS;
  const resolvedPlan = resolvePlan(subscription?.plan ?? CURRENT_PLAN.code);
  const currentPlan = resolvedPlan ?? CURRENT_PLAN;
  const unknownPlanCode = Boolean(subscription?.plan) && !resolvedPlan;
  const recurringActive = isRecurringActive(subscription);
  const isSimulatedRecurring = Boolean(subscription?.providerPreapprovalId?.startsWith("preview_sim_"));
  const recurringCancelled = (subscription?.providerStatus ?? "").toLowerCase() === "cancelled";
  const nonRecurring = isNonRecurringSubscription(subscription);
  const periodRemaining = Boolean(
    subscription?.currentPeriodEnd && subscription.currentPeriodEnd.getTime() > now.getTime(),
  );
  const pixAllowed = canStartPix(subscription);
  const nextCharge = resolveNextChargeAt(subscription?.nextChargeAt ?? null, subscription?.currentPeriodEnd ?? null);

  const pixCharge: BillingPixCharge | null = pendingPix?.pixCode
    ? {
        pixCode: pendingPix.pixCode,
        qrBase64: pendingPix.pixQrBase64,
        ticketUrl: pendingPix.pixTicketUrl,
        expiresAt: pendingPix.pixExpiresAt?.toISOString() ?? null,
        amountCents: pendingPix.amountCents,
      }
    : null;

  /** Painel Pix via Orders API do Mercado Pago. */
  const pixPane = MP_PIX_ORDERS_ENABLED ? (
    pixAllowed ? (
      <PixOrderPanel charge={pixCharge} amountCents={pixTestMode ? 5000 : amountCents} enabled testMode={pixTestMode} />
    ) : (
      <Alert tone="warning" title="Sua empresa está no cartão recorrente">
        Para pagar por Pix, primeiro cancele a cobrança automática do cartão. Isso evita que a
        mesma mensalidade seja cobrada duas vezes. O acesso continua até o fim do período já pago.
      </Alert>
    )
  ) : (
    <Alert tone="warning" title="Pagamento por Pix indisponível">
      O pagamento por Pix via Mercado Pago não está habilitado neste ambiente. Fale com o
      suporte para verificar as formas de pagamento disponíveis.
    </Alert>
  );

  const cardPane = PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED ? (
    <PreviewSubscriptionSimulator isSimulated={isSimulatedRecurring} accessActive={active} />
  ) : recurringActive ? (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Cobrança automática ativa</CardTitle>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {subscription?.cardBrand ? subscription.cardBrand.toUpperCase() : "Cartão"} ••••{" "}
            {subscription?.cardLast4 ?? "----"}
          </p>
        </div>
        <Badge tone="success" dot>
          {providerStatusLabel[subscription?.providerStatus ?? ""] ?? "Autorizada"}
        </Badge>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Próxima cobrança</p>
            <p className="mt-1 text-[15px] font-semibold text-ink">
              {subscription?.nextChargeAt ? formatDate(subscription.nextChargeAt) : "Definida pelo provedor"}
            </p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Valor mensal</p>
            <p className="mt-1 text-[15px] font-semibold text-ink">{formatCurrency(amountCents)}</p>
          </div>
        </div>
        <p className="text-[12.5px] leading-relaxed text-muted">
          O Mercado Pago cobra a mensalidade no cartão e o acesso é renovado automaticamente assim
          que o pagamento é aprovado. Se o cartão falhar, o provedor tenta novamente por alguns dias
          antes de suspender.
        </p>
        {isSimulatedRecurring ? (
          <p className="text-[11px] text-muted">Recorrência fictícia de Preview. Nenhuma cobrança externa será feita.</p>
        ) : (
          <RecurringControls
            hasRecurring={Boolean(subscription?.providerPreapprovalId)}
            hasAccessUntil={subscription?.currentPeriodEnd ? formatDate(subscription.currentPeriodEnd) : null}
            providerStatus={subscription?.providerStatus ?? null}
          />
        )}
      </CardBody>
    </Card>
  ) : (
    <div className="space-y-3">
      {subscription?.providerPreapprovalId && recurringCancelled ? (
        <Alert tone="info" title="Cobrança automática cancelada">
          Nenhuma cobrança nova será feita no cartão. Seu acesso segue até
          {subscription.currentPeriodEnd ? ` ${formatDate(subscription.currentPeriodEnd)}` : " o fim do período pago"}.
          Depois disso, gere uma nova cobrança Pix ou cadastre um cartão novamente.
          {subscription.cancelledAt ? (
            <span className="mt-1 block text-[12px]">
              Cancelamento registrado em {formatDateTime(subscription.cancelledAt)}.
            </span>
          ) : null}
        </Alert>
      ) : null}
      <CardSubscriptionForm
        publicKey={MERCADOPAGO_PUBLIC_KEY}
        enabled={MP_CARD_RECURRING_ENABLED}
        amountCents={amountCents}
        payerEmail={session.user.email}
        planName={currentPlan.name}
      />
      {subscription?.providerPreapprovalId ? (
        <RecurringControls
          hasRecurring
          hasAccessUntil={subscription.currentPeriodEnd ? formatDate(subscription.currentPeriodEnd) : null}
          providerStatus={subscription.providerStatus}
        />
      ) : null}
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Assinatura</h1>
        <p className="mt-1 text-[13px] text-muted">
          Plano único, sem fidelidade. Pague por Pix via Mercado Pago ou cadastre um cartão para
          cobrança automática.
        </p>
      </header>

      {MERCADOPAGO_SANDBOX && MERCADOPAGO_CHECKOUT_ENABLED ? (
        <Alert tone="info" title="Ambiente de teste (sandbox)">
          As cobranças desta tela usam as credenciais de teste do Mercado Pago. Nenhum valor real é
          movimentado.
        </Alert>
      ) : null}

      {unknownPlanCode ? (
        <Alert tone="warning" title="Código de plano não reconhecido">
          O código <code className="rounded bg-white/70 px-1">{subscription?.plan}</code> registrado na
          assinatura não está no catálogo atual. Os valores exibidos usam o plano {CURRENT_PLAN.name} como
          referência; fale com o suporte antes de qualquer alteração.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{currentPlan.name}</CardTitle>
            <p className="mt-0.5 text-[12.5px] text-muted">{currentPlan.priceLabel} por mês · sem fidelidade</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">{currentPlan.description}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{billingModeLabel[recurringActive ? "CARD_RECURRING" : "PIX_MANUAL"]}</Badge>
            {subscription ? (
              <Badge tone={subscriptionStatusTone[subscription.status]} dot>
                {subscriptionStatusLabel[subscription.status]}
              </Badge>
            ) : (
              <Badge tone="warning" dot>
                Aguardando pagamento
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardBody className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">Valor mensal</p>
            <p className="mt-1 text-[15px] font-semibold text-ink">{formatCurrency(amountCents)}</p>
          </div>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
              {recurringActive ? "Próxima cobrança" : "Vencimento do período"}
            </p>
            <p className="mt-1 text-[15px] font-semibold text-ink">
              {nextCharge ? formatDate(nextCharge) : "A definir após ativação"}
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
          <div className="border-t border-line pt-3 text-[12px] leading-relaxed text-muted sm:col-span-3">
            Inclui IA com {currentPlan.aiMonthlyLimit} mensagens/mês por padrão e até{" "}
            {currentPlan.maxActiveApiKeys} chaves de API ativas.{" "}
            <Link href="/configuracoes/plano" className="font-medium text-brand hover:text-brand-strong">
              Ver plano e limites
            </Link>
          </div>
        </CardBody>
      </Card>

      {active && recurringActive ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardBody className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                <CheckCircle2 size={17} aria-hidden />
              </span>
              <div>
                <p className="text-[13.5px] font-semibold text-ink">Assinatura ativa</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  Renovação automática no cartão. Você não precisa gerar novas cobranças.
                </p>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
                <ShieldCheck size={17} aria-hidden />
              </span>
              <div>
                <p className="text-[13.5px] font-semibold text-ink">Cancelamento sem multa</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  Cancele quando quiser: paramos as cobranças futuras e você mantém o acesso até o
                  fim do período já pago.
                </p>
              </div>
            </CardBody>
          </Card>
        </div>
      ) : null}

      <BillingTabs
        defaultId={recurringActive ? "cartao" : "pix"}
        items={[
          { id: "pix", label: "Pix", hint: "via Mercado Pago", content: pixPane },
          { id: "cartao", label: "Cartão de crédito", hint: "cobrança recorrente", content: cardPane },
        ]}
      />

      {nonRecurring && subscription ? (
        <LegacyCancellationControls
          accessUntil={
            periodRemaining && subscription.currentPeriodEnd
              ? formatDate(subscription.currentPeriodEnd)
              : null
          }
          cancelledAtLabel={subscription.cancelledAt ? formatDateTime(subscription.cancelledAt) : null}
          cancelAtPeriodEnd={subscription.cancelAtPeriodEnd}
          closed={subscription.status === "CANCELADA"}
        />
      ) : null}

      {!active ? (
        <Alert tone="warning" title="Acesso operacional suspenso">
          O período pago terminou. Regularize a mensalidade para liberar os módulos novamente — os
          dados continuam salvos.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Receipt size={16} className="text-muted" aria-hidden />
            <CardTitle>Histórico de pagamentos</CardTitle>
          </div>
          <span className="text-[11.5px] text-muted">Confirmados automaticamente pelo Mercado Pago</span>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Data</TH>
              <TH>Valor</TH>
              <TH>Forma</TH>
              <TH>Status</TH>
              <TH>Origem</TH>
            </TR>
          </THead>
          <TBody>
            {payments.length === 0 ? (
              <TableEmpty colSpan={5}>
                <span className="flex flex-col items-center gap-1">
                  <Clock size={16} className="text-muted" aria-hidden />
                  Nenhum pagamento registrado ainda. Após o pagamento, a confirmação aparece aqui.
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
                    <span className="flex flex-col">
                      <span>{paymentOrigin(payment)}</span>
                      {payment.providerStatus && payment.status !== "CONFIRMADO" ? (
                        <span className="text-[11px]">{payment.providerStatus}</span>
                      ) : null}
                    </span>
                  </TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </Card>

      {MP_CARD_RECURRING_ENABLED ? (
        <div className="flex items-start gap-2 rounded-lg border border-line bg-white p-4 text-[12px] leading-relaxed text-muted">
          <CalendarClock size={15} className="mt-0.5 shrink-0 text-muted" aria-hidden />
          <p>
            A cobrança recorrente é processada pelo Mercado Pago, que guarda os dados do cartão. O
            ManageOne não armazena número do cartão nem código de segurança.
          </p>
        </div>
      ) : null}

      <div className="rounded-lg border border-line bg-white p-4 text-[12px] leading-relaxed text-muted">
        <p className="flex items-center gap-1.5 font-medium text-ink">
          <CreditCard size={13} aria-hidden /> Cancelamento
        </p>
        <p className="mt-1">
          Para encerrar a assinatura,{" "}
          {recurringActive ? (
            "cancele a cobrança automática acima"
          ) : nonRecurring ? (
            <>
              use o botão <span className="font-medium text-ink">Cancelar assinatura</span> acima
            </>
          ) : (
            "abra um chamado"
          )}{" "}
          ou fale com o{" "}
          <Link href="/suporte" className="font-medium text-brand hover:text-brand-strong">
            suporte
          </Link>
          . Veja também a{" "}
          <Link href="/cancelamento" className="font-medium text-brand hover:text-brand-strong">
            política de cancelamento
          </Link>
          . O cancelamento não apaga os dados imediatamente; eles ficam preservados pelo prazo legal.
        </p>
        {subscription?.lastPaymentAt ? (
          <p className="mt-2 text-[11.5px]">
            Último pagamento confirmado em {formatDateTime(subscription.lastPaymentAt)}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
