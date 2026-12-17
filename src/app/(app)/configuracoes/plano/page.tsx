import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Gauge, Layers, ShieldCheck } from "lucide-react";
import { isManager, requireActiveSubscription } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatDate } from "@/lib/format";
import { subscriptionStatusLabel, subscriptionStatusTone } from "@/lib/labels";
import { CURRENT_PLAN, isApiKeyLimitReached, resolvePlan } from "@/lib/plans";
import { getAiUsage } from "@/lib/services/ai";

export const metadata: Metadata = { title: "Plano e limites" };

export default async function PlanPage() {
  const session = await requireActiveSubscription();
  const companyId = session.membership.companyId;
  const manager = isManager(session.membership.role);
  const subscription = session.subscription ?? null;

  const [usage, unitsCount, activeApiKeys, membersTotal, membersActive] = await Promise.all([
    getAiUsage(companyId),
    db.unit.count({ where: { companyId } }),
    db.apiKey.count({ where: { companyId, active: true, revokedAt: null } }),
    db.membership.count({ where: { companyId } }),
    db.membership.count({ where: { companyId, active: true } }),
  ]);

  const plan = resolvePlan(subscription?.plan ?? null);
  const catalogPlan = plan ?? CURRENT_PLAN;
  const unknownPlan = Boolean(subscription?.plan) && !plan;
  const noSubscription = !subscription;
  const usagePercent = usage.limit > 0 ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 100;
  const apiKeyLimitReached = isApiKeyLimitReached(activeApiKeys, catalogPlan);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Plano e limites"
        description="Plano vigente, o que está incluído e o consumo real da empresa."
        actions={
          <Link
            href="/configuracoes"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-strong hover:underline"
          >
            <ArrowLeft size={13} aria-hidden /> Configurações
          </Link>
        }
      />

      {unknownPlan ? (
        <Alert tone="warning" title="Código de plano não reconhecido">
          O código <code className="rounded bg-white/70 px-1">{subscription?.plan}</code> registrado na
          assinatura não está no catálogo atual. Os limites abaixo usam como referência o plano{" "}
          {CURRENT_PLAN.name}; fale com o suporte antes de qualquer alteração.
        </Alert>
      ) : null}

      {noSubscription ? (
        <Alert tone="info" title="Sem assinatura registrada para a empresa">
          Este ambiente está com acesso liberado sem assinatura registrada. Os limites abaixo usam como
          referência o plano {CURRENT_PLAN.name}.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Layers size={15} className="text-muted" aria-hidden /> {catalogPlan.name}
            </CardTitle>
            <p className="mt-0.5 text-[12.5px] text-muted">
              {catalogPlan.priceLabel} por mês · sem fidelidade
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">Plano {catalogPlan.code}</Badge>
            {subscription ? (
              <Badge tone={subscriptionStatusTone[subscription.status]} dot>
                {subscriptionStatusLabel[subscription.status]}
              </Badge>
            ) : (
              <Badge tone="neutral">Sem assinatura</Badge>
            )}
          </div>
        </CardHeader>
        <CardBody className="space-y-3">
          <p className="text-[12.5px] leading-relaxed text-muted">{catalogPlan.description}</p>
          <dl className="grid gap-3 text-[12px] sm:grid-cols-3">
            <div>
              <dt className="text-muted">Código do plano</dt>
              <dd className="mt-0.5 font-mono text-[11.5px] font-medium text-ink">{catalogPlan.code}</dd>
            </div>
            <div>
              <dt className="text-muted">Período atual</dt>
              <dd className="mt-0.5 font-medium text-ink">
                {subscription?.currentPeriodEnd
                  ? `até ${formatDate(subscription.currentPeriodEnd)}`
                  : "A definir após ativação"}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Limite padrão de IA</dt>
              <dd className="mt-0.5 font-medium text-ink">{catalogPlan.aiMonthlyLimit} mensagens/mês</dd>
            </div>
          </dl>
          {manager ? (
            <p className="border-t border-line pt-3 text-[12px] text-muted">
              Para pagar, trocar a forma de pagamento ou cancelar, use{" "}
              <Link href="/assinatura" className="font-medium text-brand hover:text-brand-strong">
                Assinatura
              </Link>
              . O plano é único e a cobrança é processada pelo Mercado Pago.
            </p>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Gauge size={15} className="text-muted" aria-hidden /> Limites e consumo
          </CardTitle>
          <span className="text-[11.5px] text-muted">dados reais da empresa</span>
        </CardHeader>
        <CardBody className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] font-medium text-ink">Mensagens de IA neste mês</p>
              <Badge tone={usage.limit <= 0 || usage.used >= usage.limit ? "warning" : "neutral"}>
                {usage.used} de {usage.limit}
              </Badge>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface">
              <div
                className={
                  usagePercent >= 90
                    ? "h-full rounded-full bg-danger"
                    : usagePercent >= 70
                      ? "h-full rounded-full bg-warning"
                      : "h-full rounded-full bg-brand"
                }
                style={{ width: `${usagePercent}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
              Período {usage.period}. O limite mensal efetivo é configurado em Configurações → Dados da
              empresa; o padrão do plano é {catalogPlan.aiMonthlyLimit} mensagens/mês e o valor 0 desativa o uso.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div>
              <p className="text-[12.5px] font-medium text-ink">Chaves de API ativas</p>
              <p className="mt-0.5 text-[11.5px] text-muted">
                Limite do plano: {catalogPlan.maxActiveApiKeys} chaves ativas por empresa.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={apiKeyLimitReached ? "warning" : "neutral"}>
                {activeApiKeys} de {catalogPlan.maxActiveApiKeys}
              </Badge>
              {manager ? (
                <Link href="/configuracoes/api" className="text-[11.5px] font-medium text-brand hover:text-brand-strong">
                  Gerenciar chaves
                </Link>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div>
              <p className="text-[12.5px] font-medium text-ink">Unidades cadastradas</p>
              <p className="mt-0.5 text-[11.5px] text-muted">O plano atual não define limite específico de unidades.</p>
            </div>
            <Badge tone="neutral">{unitsCount}</Badge>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div>
              <p className="text-[12.5px] font-medium text-ink">Pessoas com acesso</p>
              <p className="mt-0.5 text-[11.5px] text-muted">
                {membersActive} com acesso ativo de {membersTotal} cadastradas.
              </p>
            </div>
            <Badge tone="neutral">{membersTotal}</Badge>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-muted" aria-hidden /> Atalhos de governança
          </CardTitle>
        </CardHeader>
        <CardBody className="grid gap-2 sm:grid-cols-2">
          {manager ? (
            <Link
              href="/configuracoes/ia"
              className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
            >
              <span className="block text-[12.5px] font-semibold text-ink">Governança de IA</span>
              <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
                Ative ou desative a IA, libere perfis e configure os 12 agentes especializados.
              </span>
            </Link>
          ) : null}
          <Link
            href="/configuracoes"
            className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
          >
            <span className="block text-[12.5px] font-semibold text-ink">Configurações da empresa</span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
              Ajuste o limite mensal de IA e os demais dados da empresa (restrito a gestores).
            </span>
          </Link>
        </CardBody>
      </Card>
    </div>
  );
}
