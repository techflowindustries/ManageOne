import type { Metadata } from "next";
import Link from "next/link";
import { Check, Sparkles } from "lucide-react";
import { requireMembership } from "@/lib/auth/session";
import { Logo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { PLAN_NAME, PLAN_PRICE_LABEL } from "@/lib/config";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Bem-vindo ao ManageOne", robots: { index: false, follow: false } };

export default async function OnboardingPage() {
  const session = await requireMembership();
  const company = session.membership.company;
  const modules = company.modules.map((m) => m.key);

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <Logo size="sm" />
          <Link href="/assinatura" className="text-[12.5px] font-medium text-muted hover:text-ink">
            Pular para o pagamento
          </Link>
        </div>
      </header>

      <main id="conteudo" className="mx-auto max-w-5xl px-5 py-8 sm:py-12">
        <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.16em] text-brand">Passo 1 de 2</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              Vamos confirmar os dados da sua empresa
            </h1>
            <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed text-muted">
              Essas informações aparecem no painel, nos orçamentos e nas ordens de serviço. Você pode
              alterar depois em Configurações.
            </p>

            <div className="mt-6 rounded-card border border-line bg-white p-5">
              <OnboardingForm
                defaultCompanyName={company.name}
                defaultBusinessType={company.businessType}
                defaultPhone={company.phone ?? ""}
              />
            </div>

            <div className="mt-6 rounded-card border border-line bg-white p-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted">Módulos disponíveis</p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {[
                  ["AGENDA", "Agenda", "Agendamentos e faltas"],
                  ["ORCAMENTOS", "Orçamento", "Propostas e aprovações"],
                  ["CLIENTES", "Clientes", "Base e histórico de atendimentos"],
                  ["ESTOQUE", "Estoque", "Produtos e movimentações"],
                  ["ORDENS", "Ordens de Serviço", "Prazos, prioridades e atendimentos"],
                  ["IA", "ManageOne IA", "Análises e recomendações"],
                ].map(([key, name, description]) => (
                  <li key={key} className="flex items-start gap-2 rounded-lg border border-line px-3 py-2.5">
                    <Check size={13} className="mt-0.5 shrink-0 text-success" aria-hidden />
                    <span>
                      <span className="block text-[12.5px] font-medium text-ink">{name}</span>
                      <span className="block text-[11px] text-muted">{description}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[11px] text-muted">
                {modules.length} módulos habilitados na sua empresa.
              </p>
            </div>
          </div>

          <aside className="lg:sticky lg:top-6 lg:self-start">
            <div className="overflow-hidden rounded-card border border-line bg-white shadow-card">
              <div className="border-b border-line bg-[#fbfcfe] px-5 py-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand">Passo 2 de 2</p>
                <h2 className="mt-1 text-[15px] font-semibold text-ink">{PLAN_NAME}</h2>
              </div>
              <div className="px-5 py-5">
                <div className="flex items-end gap-1.5">
                  <span className="text-[30px] font-semibold leading-none tracking-tight text-ink">{PLAN_PRICE_LABEL}</span>
                  <span className="pb-0.5 text-[12px] text-muted">/mês</span>
                </div>
                <Badge tone="warning" className="mt-3" dot>
                  Aguardando pagamento
                </Badge>

                <ul className="mt-4 space-y-2 border-t border-line pt-4 text-[12.5px] text-slate-600">
                  <li className="flex items-start gap-2">
                    <Check size={13} className="mt-0.5 shrink-0 text-success" aria-hidden /> Todos os cinco módulos
                  </li>
                  <li className="flex items-start gap-2">
                    <Check size={13} className="mt-0.5 shrink-0 text-success" aria-hidden /> Inteligência artificial incluída
                  </li>
                  <li className="flex items-start gap-2">
                    <Check size={13} className="mt-0.5 shrink-0 text-success" aria-hidden /> Usuários ilimitados da empresa
                  </li>
                  <li className="flex items-start gap-2">
                    <Check size={13} className="mt-0.5 shrink-0 text-success" aria-hidden /> Sem fidelidade
                  </li>
                </ul>

                <div className="mt-5 rounded-lg border border-[#f0dfd3] bg-accent-soft px-3.5 py-3">
                  <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#7a4a2c]">
                    <Sparkles size={13} aria-hidden /> Ativação após confirmação
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[#8a5733]">
                    O pagamento é via Pix. A conta é liberada quando um administrador confirmar o recebimento.
                  </p>
                </div>

                <p className="mt-4 text-[11px] leading-relaxed text-muted">
                  Você só será cobrado depois de concluir a etapa seguinte. Nenhum dado é apagado se o
                  pagamento atrasar.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
