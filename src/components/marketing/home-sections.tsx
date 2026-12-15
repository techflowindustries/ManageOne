import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BellRing,
  Boxes,
  CalendarClock,
  CalendarX2,
  Check,
  ClipboardList,
  Clock3,
  Cloud,
  FileWarning,
  Layers,
  LineChart,
  MessageSquareText,
  PackageSearch,
  ShieldCheck,
  Sparkles,
  UserRoundX,
  Users,
  Wallet,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { PLAN_PRICE_LABEL } from "@/lib/config";
import { cn } from "@/lib/cn";

function SectionHeading({
  eyebrow,
  title,
  description,
  align = "left",
  tone = "dark",
}: {
  eyebrow: string;
  title: string;
  description?: string;
  align?: "left" | "center";
  tone?: "dark" | "light";
}) {
  return (
    <div className={cn("max-w-2xl", align === "center" && "mx-auto text-center")}>
      <p
        className={cn(
          "text-[11.5px] font-semibold uppercase tracking-[0.16em]",
          tone === "light" ? "text-white/55" : "text-brand",
        )}
      >
        {eyebrow}
      </p>
      <h2
        className={cn(
          "mt-3 text-2xl font-semibold sm:text-[32px] sm:leading-[1.15]",
          tone === "light" ? "text-white" : "text-ink",
        )}
      >
        {title}
      </h2>
      {description ? (
        <p className={cn("mt-3 text-[14.5px] leading-relaxed", tone === "light" ? "text-white/60" : "text-muted")}>
          {description}
        </p>
      ) : null}
    </div>
  );
}

const problems = [
  {
    icon: CalendarX2,
    title: "Agendamentos desorganizados",
    text: "Horários anotados em cadernos, mensagens espalhadas e faltas que ninguém consegue prever.",
  },
  {
    icon: UserRoundX,
    title: "Clientes que não retornam",
    text: "Sem histórico de atendimento, o cliente simplesmente desaparece e ninguém percebe a tempo.",
  },
  {
    icon: FileWarning,
    title: "Orçamentos esquecidos",
    text: "Propostas enviadas e nunca acompanhadas. O dinheiro fica parado na caixa de entrada.",
  },
  {
    icon: PackageSearch,
    title: "Falta de controle do estoque",
    text: "Descobrir que o produto acabou só na hora do atendimento, ou comprar duplicado por insegurança.",
  },
  {
    icon: Clock3,
    title: "Serviços atrasados",
    text: "Ordens de serviço sem prazo claro, sem responsável e sem visão do que está travado.",
  },
];

export function ProblemsSection() {
  return (
    <section id="problemas" className="border-y border-line bg-surface/60 py-16 sm:py-20">
      <div className="container-page">
        <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
          <SectionHeading
            eyebrow="O dia a dia hoje"
            title="Cinco problemas que consomem o seu tempo — e o seu faturamento."
            description="Não é falta de trabalho. É falta de visão sobre a operação. Cada informação em um lugar diferente custa cliente, dinheiro e tranquilidade."
          />

          <div className="grid gap-3 sm:grid-cols-2">
            {problems.map((problem, index) => {
              const Icon = problem.icon;
              return (
                <article
                  key={problem.title}
                  className={cn(
                    "rounded-card border border-line bg-white p-5",
                    index === 0 && "sm:col-span-2 sm:flex sm:items-start sm:gap-4",
                  )}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger">
                    <Icon size={17} strokeWidth={1.8} aria-hidden />
                  </span>
                  <div className={cn(index === 0 ? "mt-3 sm:mt-0" : "mt-4")}>
                    <h3 className="text-[14px] font-semibold text-ink">{problem.title}</h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">{problem.text}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

const modules = [
  {
    key: "01",
    name: "Agenda",
    icon: CalendarClock,
    text: "Agenda diária, semanal e mensal com confirmação, histórico e registro de faltas.",
    bullets: ["Conflitos de horário bloqueados", "Status de cada atendimento", "Alertas de próximos agendamentos"],
  },
  {
    key: "02",
    name: "Orçamento",
    icon: Wallet,
    text: "Propostas com itens, desconto, validade e acompanhamento até a resposta do cliente.",
    bullets: ["Histórico e filtros por status", "Indicadores de conversão", "Versão para impressão ou PDF"],
  },
  {
    key: "03",
    name: "Clientes",
    icon: Users,
    text: "Base única de clientes com todo o histórico e quem precisa de acompanhamento.",
    bullets: ["Último atendimento visível", "Clientes inativos identificados", "Filtros por período"],
  },
  {
    key: "04",
    name: "Estoque",
    icon: Boxes,
    text: "Produtos, entradas, saídas e ajustes com rastreabilidade e alerta de estoque mínimo.",
    bullets: ["Movimentações auditáveis", "Impede estoque negativo", "Relatório de posição atual"],
  },
  {
    key: "05",
    name: "Ordens de Serviço",
    icon: Wrench,
    text: "Ordens de serviço com número, responsável, prazo, prioridade e atrasos destacados.",
    bullets: ["Visão por status", "Controle de prazos", "Valor e histórico do serviço"],
  },
];

export function ModulesSection() {
  return (
    <section id="recursos" className="scroll-mt-20 py-16 sm:py-24">
      <div className="container-page">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHeading
            eyebrow="Os cinco módulos"
            title="Uma operação inteira dentro de um só sistema."
            description="Cada módulo resolve uma dor específica. Juntos, dão a visão completa do negócio — sem planilhas paralelas."
          />
          <ButtonLink href="#precos" variant="outline" size="sm" className="shrink-0">
            Ver o plano <ArrowRight size={15} aria-hidden />
          </ButtonLink>
        </div>

        <div className="mt-10 grid gap-3 lg:grid-cols-6">
          {modules.map((module, index) => {
            const Icon = module.icon;
            return (
              <article
                key={module.key}
                className={cn(
                  "group rounded-card border border-line bg-white p-5 transition-shadow hover:shadow-card",
                  index < 2 ? "lg:col-span-3" : "lg:col-span-2",
                )}
              >
                <div className="flex items-start justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
                    <Icon size={18} strokeWidth={1.8} aria-hidden />
                  </span>
                  <span className="font-mono text-[11px] font-medium text-slate-300">{module.key}</span>
                </div>
                <h3 className="mt-4 text-[15px] font-semibold text-ink">{module.name}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{module.text}</p>
                <ul className="mt-4 space-y-1.5 border-t border-line pt-3.5">
                  {module.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2 text-[12.5px] text-slate-600">
                      <Check size={13} className="mt-0.5 shrink-0 text-success" aria-hidden />
                      {bullet}
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const aiCapabilities = [
  { icon: MessageSquareText, title: "Responde com dados reais", text: "Consulta apenas o que a sua permissão permite e nunca inventa números." },
  { icon: LineChart, title: "Analisa a operação", text: "Cruza agenda, orçamentos, clientes, estoque e ordens para achar gargalos." },
  { icon: BellRing, title: "Cria lembretes", text: "Aponta o que precisa de atenção sem duplicar alertas já existentes." },
  { icon: ShieldCheck, title: "Executa com autorização", text: "Qualquer ação que altere dados exige a sua confirmação explícita." },
];

export function AiSection() {
  return (
    <section id="ia" className="relative scroll-mt-20 overflow-hidden bg-navy py-16 sm:py-24">
      <div className="hero-grid absolute inset-0 opacity-70" aria-hidden />
      <div className="absolute -right-32 top-0 h-80 w-80 rounded-full bg-brand/20 blur-3xl" aria-hidden />
      <div className="container-page relative">
        <div className="grid gap-12 lg:grid-cols-[1fr_1fr] lg:items-center">
          <div>
            <SectionHeading
              tone="light"
              eyebrow="ManageOne IA"
              title="Seu negócio acompanhado por inteligência artificial."
              description="A IA analisa as informações da empresa, identifica problemas e recomenda ações. Não é um chatbot genérico: é um assistente administrativo conectado aos seus dados."
            />

            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {aiCapabilities.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="rounded-lg border border-white/10 bg-white/5 p-4">
                    <Icon size={16} className="text-accent" strokeWidth={1.8} aria-hidden />
                    <p className="mt-2.5 text-[13px] font-semibold text-white">{item.title}</p>
                    <p className="mt-1 text-[12px] leading-relaxed text-white/55">{item.text}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-white/12 bg-[#0a1c33]/80 p-1.5 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.7)] backdrop-blur">
            <div className="rounded-lg bg-[#f7f9fc] p-4">
              <div className="flex items-center gap-2 border-b border-line pb-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-navy text-accent">
                  <Sparkles size={13} aria-hidden />
                </span>
                <div>
                  <p className="text-[11px] font-semibold text-ink">ManageOne IA</p>
                  <p className="text-[9.5px] text-muted">Analisando os dados da empresa</p>
                </div>
                <Badge tone="success" className="ml-auto text-[9px]">
                  online
                </Badge>
              </div>

              <div className="mt-3 space-y-2.5">
                <div className="ml-auto w-fit max-w-[85%] rounded-lg rounded-br-sm bg-navy px-3 py-2 text-[11px] text-white">
                  O que devo resolver primeiro hoje?
                </div>
                <div className="max-w-[92%] rounded-lg rounded-bl-sm border border-line bg-white px-3 py-2.5">
                  <p className="text-[11px] leading-relaxed text-ink">
                    Prioridades com base nos registros:
                  </p>
                  <ol className="mt-1.5 space-y-1 text-[10.5px] leading-relaxed text-slate-600">
                    <li>1. Orçamentos aguardando resposta há mais tempo.</li>
                    <li>2. Clientes sem atendimento recente.</li>
                    <li>3. Produtos abaixo do estoque mínimo.</li>
                  </ol>
                  <p className="mt-2 border-t border-line pt-1.5 text-[9.5px] text-muted">
                    Fonte: módulos de orçamentos, clientes e estoque.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[9.5px] text-muted">
                  <span className="h-1 w-1 animate-pulse rounded-full bg-brand" />
                  processando dados
                </div>
              </div>
            </div>
          </div>
        </div>

        <p className="mt-10 border-t border-white/10 pt-5 text-[12px] text-white/40">
          A IA consulta os dados por uma camada segura no servidor, respeitando permissões e limites de uso.
          Nenhuma senha ou credencial é enviada ao provedor do modelo.
        </p>
      </div>
    </section>
  );
}

const benefits = [
  { icon: Layers, title: "Organização centralizada", text: "Tudo o que a empresa precisa em um único lugar, sem planilhas paralelas." },
  { icon: BadgeCheck, title: "Informações em um único lugar", text: "Cliente, histórico, orçamento, estoque e serviço conectados." },
  { icon: BarChart3, title: "Acompanhamento da operação", text: "Indicadores reais dos seus registros, com filtros por período." },
  { icon: Cloud, title: "Acesso de qualquer dispositivo", text: "Funciona no computador, tablet e celular, com a mesma informação." },
  { icon: Sparkles, title: "Inteligência artificial integrada", text: "Análises e recomendações dentro do contexto da sua empresa." },
];

export function BenefitsSection() {
  return (
    <section id="beneficios" className="scroll-mt-20 border-b border-line py-16 sm:py-20">
      <div className="container-page">
        <SectionHeading
          align="center"
          eyebrow="Por que ManageOne"
          title="Menos improviso. Mais controle."
        />
        <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {benefits.map((benefit) => {
            const Icon = benefit.icon;
            return (
              <div key={benefit.title} className="rounded-card border border-line bg-white p-5">
                <Icon size={18} className="text-brand" strokeWidth={1.7} aria-hidden />
                <h3 className="mt-4 text-[13.5px] font-semibold text-ink">{benefit.title}</h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{benefit.text}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const steps = [
  { number: "1", title: "Crie sua conta", text: "Cadastre seus dados e o nome da empresa em menos de dois minutos." },
  { number: "2", title: "Cadastre sua empresa", text: "Informe o tipo de negócio e finalize o onboarding guiado." },
  { number: "3", title: "Contrate o plano", text: "Pagamento via Pix ou cartão de crédito pelo Mercado Pago. A ativação acontece automaticamente após a confirmação." },
  { number: "4", title: "Organize sua operação", text: "Clientes, agenda, orçamentos, estoque e ordens em um só painel." },
];

export function HowItWorksSection() {
  return (
    <section id="como-funciona" className="scroll-mt-20 py-16 sm:py-24">
      <div className="container-page">
        <SectionHeading
          eyebrow="Como funciona"
          title="Do cadastro ao controle da operação."
          description="Sem implantação complicada, sem consultoria e sem treinamento longo."
        />
        <ol className="mt-10 grid gap-4 md:grid-cols-4">
          {steps.map((step, index) => (
            <li key={step.number} className="relative">
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[12px] font-semibold text-white">
                  {step.number}
                </span>
                {index < steps.length - 1 ? (
                  <span className="hidden h-px flex-1 bg-line md:block" aria-hidden />
                ) : null}
              </div>
              <h3 className="mt-3 text-[14px] font-semibold text-ink">{step.title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function PricingSection() {
  const included = [
    "Módulo Agenda",
    "Módulo Orçamento",
    "Módulo Clientes",
    "Módulo Estoque",
    "Módulo Ordens de Serviço",
    "ManageOne IA com limite de uso",
    "Relatórios e indicadores",
    "Central de lembretes e notificações",
    "Acesso multiusuário com permissões",
  ];

  return (
    <section id="precos" className="scroll-mt-20 border-y border-line bg-surface/70 py-16 sm:py-24">
      <div className="container-page">
        <SectionHeading
          align="center"
          eyebrow="Preços"
          title="Um único plano. Tudo incluído."
          description="Sem taxas de implantação, sem fidelidade obrigatória e sem módulos vendidos separadamente."
        />

        <div className="mx-auto mt-10 max-w-lg">
          <div className="overflow-hidden rounded-xl border border-line bg-white shadow-lift">
            <div className="border-b border-line bg-[#fbfcfe] px-6 py-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand">Plano único</p>
                  <h3 className="mt-1 text-lg font-semibold text-ink">ManageOne Completo</h3>
                </div>
                <Badge tone="accent">Tudo incluído</Badge>
              </div>
            </div>

            <div className="px-6 py-6">
              <div className="flex items-end gap-1.5">
                <span className="text-[38px] font-semibold leading-none tracking-tight text-ink">{PLAN_PRICE_LABEL}</span>
                <span className="pb-1 text-[13px] text-muted">/mês</span>
              </div>
              <p className="mt-2 text-[13px] text-muted">
                Os cinco módulos, a inteligência artificial e todos os usuários da sua empresa.
              </p>

              <ul className="mt-6 space-y-2.5">
                {included.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-[13px] text-slate-700">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-success-soft">
                      <Check size={11} className="text-success" aria-hidden />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>

              <ButtonLink href="/cadastro" size="lg" className="mt-7 w-full">
                Começar agora
              </ButtonLink>
              <p className="mt-3 text-center text-[11.5px] leading-relaxed text-muted">
                Pagamento via Pix ou cartão recorrente pelo Mercado Pago. A conta é ativada automaticamente após a confirmação do pagamento.
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            {[
              { icon: ShieldCheck, label: "Dados isolados por empresa" },
              { icon: Cloud, label: "Acesso em qualquer dispositivo" },
              { icon: BadgeCheck, label: "Sem fidelidade" },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2">
                  <Icon size={14} className="shrink-0 text-brand" aria-hidden />
                  <span className="text-[11.5px] text-slate-600">{item.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

const faqs = [
  {
    question: "O que é o ManageOne?",
    answer:
      "É uma plataforma de gestão para pequenos negócios. Ela reúne clientes, agendamentos, orçamentos, estoque e ordens de serviço em um único sistema, com uma camada de inteligência artificial que analisa os dados da sua empresa.",
  },
  {
    question: "Para quais empresas serve?",
    answer:
      "Pequenos comércios e prestadores de serviço: barbearias, salões, oficinas, lojas, clínicas, pet shops, estúdios e negócios similares. O cadastro pede o tipo de negócio para ajustar a experiência.",
  },
  {
    question: "Como funciona a assinatura?",
    answer:
      `Existe um único plano, o ManageOne Completo, por ${PLAN_PRICE_LABEL} por mês. Ele inclui os cinco módulos, a inteligência artificial e os usuários da sua empresa. A assinatura fica ativa enquanto o pagamento estiver em dia.`,
  },
  {
    question: "Como funciona o pagamento?",
    answer:
      "O pagamento é processado pelo Mercado Pago. Você pode pagar por Pix, com QR Code e código copia e cola exclusivos da sua empresa, ou cadastrar um cartão de crédito para cobrança recorrente. Quando o Mercado Pago confirma o pagamento, o sistema libera o acesso automaticamente, sem precisar enviar comprovante.",
  },
  {
    question: "Posso acessar pelo celular?",
    answer:
      "Sim. A interface foi construída para funcionar em computadores, tablets e celulares, com o mesmo conteúdo e as mesmas permissões.",
  },
  {
    question: "A IA analisa minha empresa?",
    answer:
      "Sim, mas somente os dados que o seu perfil tem permissão de acessar. A IA recebe um contexto estruturado montado pelo servidor, sem senhas, tokens ou informações de outras empresas. As respostas sempre indicam de onde vêm os números.",
  },
  {
    question: "Como cancelar?",
    answer:
      "O cancelamento pode ser solicitado nas configurações da conta ou pelo suporte. O acesso permanece até o fim do período já pago. Os dados ficam preservados pelo prazo legal e podem ser exportados antes do encerramento.",
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="scroll-mt-20 py-16 sm:py-24">
      <div className="container-page grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
        <SectionHeading
          eyebrow="Perguntas frequentes"
          title="Dúvidas antes de começar?"
          description="Se ficar alguma dúvida, fale com o suporte. Respondemos com base no que o sistema realmente faz — sem promessas genéricas."
        />

        <div className="divide-y divide-line rounded-card border border-line bg-white">
          {faqs.map((faq) => (
            <details key={faq.question} className="group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[13.5px] font-medium text-ink">
                {faq.question}
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line text-muted transition-transform group-open:rotate-45">
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                    <path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  </svg>
                </span>
              </summary>
              <p className="mt-2.5 pr-8 text-[13px] leading-relaxed text-muted">{faq.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FinalCtaSection() {
  return (
    <section className="border-t border-line bg-ink py-14">
      <div className="container-page flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-semibold text-white sm:text-2xl">Sua empresa sob controle. Em um só lugar.</h2>
          <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed text-white/55">
            Crie sua conta, cadastre a empresa e organize a operação. A ativação acontece após a
            confirmação do pagamento pelo Mercado Pago.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <ButtonLink href="/cadastro" size="lg" variant="primary">
            Começar agora
          </ButtonLink>
          <Link
            href="/login"
            className="inline-flex h-12 items-center rounded-lg border border-white/20 px-5 text-[14px] font-medium text-white transition-colors hover:bg-white/10"
          >
            Já tenho conta
          </Link>
        </div>
      </div>
    </section>
  );
}
