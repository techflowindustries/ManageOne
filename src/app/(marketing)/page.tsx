import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import { DashboardPreview } from "@/components/marketing/dashboard-preview";
import {
  AiSection,
  BenefitsSection,
  FaqSection,
  FinalCtaSection,
  HowItWorksSection,
  ModulesSection,
  PricingSection,
  ProblemsSection,
} from "@/components/marketing/home-sections";
import { ButtonLink } from "@/components/ui/button";
import { PLAN_PRICE_LABEL } from "@/lib/config";

export const metadata: Metadata = {
  title: "ManageOne — Sua empresa sob controle. Em um só lugar.",
  description:
    "Organize clientes, agendamentos, orçamentos, estoque e serviços em uma única plataforma. Tenha mais controle sobre sua operação com o ManageOne.",
};

export default function HomePage() {
  return (
    <>
      <section id="inicio" className="relative scroll-mt-20 overflow-hidden bg-navy">
        <div className="hero-grid absolute inset-0" aria-hidden />
        <div
          className="absolute -left-40 -top-40 h-[28rem] w-[28rem] rounded-full bg-brand/25 blur-[120px]"
          aria-hidden
        />
        <div
          className="absolute -bottom-32 right-0 h-80 w-80 rounded-full bg-accent/10 blur-[100px]"
          aria-hidden
        />

        <div className="container-page relative grid gap-12 py-14 lg:grid-cols-[1.02fr_1fr] lg:items-center lg:py-20">
          <div className="animate-fade-up">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
              <span className="text-[11.5px] font-medium tracking-wide text-white/75">
                Gestão completa para pequenos negócios
              </span>
            </div>

            <h1 className="mt-6 text-[34px] font-semibold leading-[1.08] tracking-tight text-white sm:text-[46px] lg:text-[52px]">
              Sua empresa sob controle.
              <span className="block text-white/60">Em um só lugar.</span>
            </h1>

            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-white/65 sm:text-[16px]">
              Organize clientes, agendamentos, orçamentos, estoque e serviços em uma única plataforma.
              Tenha mais controle sobre sua operação com o ManageOne.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <ButtonLink href="/cadastro" size="lg" className="group">
                Começar agora
                <ArrowRight size={17} className="transition-transform group-hover:translate-x-0.5" aria-hidden />
              </ButtonLink>
              <Link
                href="#recursos"
                className="inline-flex h-12 items-center gap-2 rounded-lg border border-white/20 px-5 text-[14px] font-medium text-white transition-colors hover:bg-white/10"
              >
                Conhecer a plataforma
              </Link>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/10 pt-5 text-[12px] text-white/45">
              <span className="flex items-center gap-1.5">
                <Sparkles size={13} className="text-accent" aria-hidden /> IA incluída no plano
              </span>
              <span>5 módulos integrados</span>
              <span>{PLAN_PRICE_LABEL}/mês</span>
              <span>Sem fidelidade</span>
            </div>
          </div>

          <DashboardPreview className="animate-fade-up lg:mt-0" />
        </div>
      </section>

      <ProblemsSection />
      <ModulesSection />
      <AiSection />
      <BenefitsSection />
      <HowItWorksSection />
      <PricingSection />
      <FaqSection />
      <FinalCtaSection />
    </>
  );
}
