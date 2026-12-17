import type { Metadata } from "next";
import Link from "next/link";
import { Bot, Building2, Gauge, KeyRound, MapPin, ShieldCheck, Upload } from "lucide-react";
import { requireActiveSubscription, isManager } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatDate } from "@/lib/format";
import { CURRENT_PLAN } from "@/lib/plans";
import { roleLabel, subscriptionStatusLabel, subscriptionStatusTone } from "@/lib/labels";
import { CompanySettingsForm } from "./company-form";
import { PasswordForm, ProfileForm } from "./account-forms";

export const metadata: Metadata = { title: "Configurações" };

export default async function SettingsPage() {
  const session = await requireActiveSubscription();
  const company = session.membership.company;
  const manager = isManager(session.membership.role);

  const settings = await db.companySettings.findUnique({ where: { companyId: company.id } });

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Configurações" description="Dados da empresa, preferências operacionais e sua conta." />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Empresa</p>
          <p className="mt-1 truncate text-[13.5px] font-semibold text-ink">{company.name}</p>
          <p className="mt-0.5 text-[11px] text-muted">{company.businessType}</p>
        </Card>
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Seu perfil</p>
          <p className="mt-1 text-[13.5px] font-semibold text-ink">{roleLabel[session.membership.role]}</p>
          <p className="mt-0.5 text-[11px] text-muted">{session.membership.jobTitle ?? session.user.email}</p>
        </Card>
        <Card className="p-4">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Assinatura</p>
          <div className="mt-1 flex items-center gap-1.5">
            {session.subscription ? (
              <Badge tone={subscriptionStatusTone[session.subscription.status]}>
                {subscriptionStatusLabel[session.subscription.status]}
              </Badge>
            ) : (
              // Pode acontecer no modo PREVIEW_ACCESS_OVERRIDE, em que o acesso é
              // liberado sem assinatura real registrada no banco.
              <Badge tone="neutral">Sem assinatura</Badge>
            )}
          </div>
          <p className="mt-1 text-[11px] text-muted">
            {session.subscription
              ? `até ${session.subscription.currentPeriodEnd ? formatDate(session.subscription.currentPeriodEnd) : "—"} · `
              : null}
            <Link href="/assinatura" className="font-medium text-brand hover:text-brand-strong">
              gerenciar
            </Link>
          </p>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin size={15} className="text-muted" aria-hidden /> Ferramentas da empresa
          </CardTitle>
        </CardHeader>
        <CardBody className="grid gap-2 sm:grid-cols-3">
          <Link
            href="/configuracoes/plano"
            className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
          >
            <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
              <Gauge size={13} aria-hidden /> Plano e limites
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
              Veja o plano vigente, o consumo real de IA e os limites da empresa.
            </span>
          </Link>
          {manager ? (
            <Link
              href="/configuracoes/ia"
              className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
            >
              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                <Bot size={13} aria-hidden /> Governança de IA
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
                Controle o uso da IA, permissões por perfil e os agentes especializados.
              </span>
            </Link>
          ) : null}
          <Link
            href="/configuracoes/unidades"
            className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
          >
            <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
              <MapPin size={13} aria-hidden /> Unidades
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
              Cadastre filiais, defina a unidade padrão e vincule membros da equipe.
            </span>
          </Link>
          {manager ? (
            <Link
              href="/configuracoes/api"
              className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
            >
              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                <KeyRound size={13} aria-hidden /> API pública
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
                Gere chaves com escopos para integrações somente leitura.
              </span>
            </Link>
          ) : null}
          {manager ? (
            <Link
              href="/configuracoes/importar"
              className="rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface"
            >
              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                <Upload size={13} aria-hidden /> Importar CSV
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">
                Importe clientes e produtos em lote. A exportação CSV fica em Relatórios.
              </span>
            </Link>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 size={15} className="text-muted" aria-hidden /> Dados da empresa
          </CardTitle>
          {!manager ? <Badge tone="neutral">somente leitura</Badge> : null}
        </CardHeader>
        <CardBody>
          {manager ? (
            <CompanySettingsForm
              defaults={{
                name: company.name,
                businessType: company.businessType,
                phone: company.phone ?? "",
                brandColor: settings?.brandColor ?? "",
                allowNegativeStock: settings?.allowNegativeStock ?? false,
                lowStockAlerts: settings?.lowStockAlerts ?? true,
                aiMonthlyLimit: settings?.aiMonthlyLimit ?? CURRENT_PLAN.aiMonthlyLimit,
                appointmentReminderHours: settings?.appointmentReminderHours ?? 24,
              }}
            />
          ) : (
            <dl className="grid gap-2 text-[12.5px] sm:grid-cols-2">
              <div>
                <dt className="text-muted">Nome</dt>
                <dd className="font-medium text-ink">{company.name}</dd>
              </div>
              <div>
                <dt className="text-muted">Segmento</dt>
                <dd className="font-medium text-ink">{company.businessType}</dd>
              </div>
              <div>
                <dt className="text-muted">Telefone</dt>
                <dd className="font-medium text-ink">{company.phone ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">Fuso</dt>
                <dd className="font-medium text-ink">{company.timezone}</dd>
              </div>
              <p className="sm:col-span-2 text-[11.5px] text-muted">
                Alterações de empresa exigem perfil de proprietário ou administrador.
              </p>
            </dl>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-muted" aria-hidden /> Sua conta
          </CardTitle>
        </CardHeader>
        <CardBody className="space-y-5">
          <ProfileForm name={session.user.name} email={session.user.email} />
          <div className="border-t border-line pt-4">
            <p className="mb-2 text-[12.5px] font-semibold text-ink">Senha</p>
            <PasswordForm />
          </div>
        </CardBody>
      </Card>

      <p className="text-[11.5px] text-muted">
        Precisa de ajuda com a conta?{" "}
        <Link href="/suporte" className="font-medium text-brand hover:text-brand-strong">
          Abra um ticket no suporte
        </Link>
        .
      </p>
    </div>
  );
}
