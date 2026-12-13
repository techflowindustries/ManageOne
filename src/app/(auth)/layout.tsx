import Link from "next/link";
import type { Metadata } from "next";
import { BarChart3, Check, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = {
  robots: { index: false, follow: true },
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-navy lg:flex lg:flex-col lg:justify-between">
        <div className="hero-grid absolute inset-0" aria-hidden />
        <div className="absolute -left-24 top-1/3 h-80 w-80 rounded-full bg-brand/20 blur-[110px]" aria-hidden />

        <div className="relative p-10">
          <Link href="/" aria-label={`${APP_NAME} — página inicial`}>
            <Logo variant="light" showTagline size="md" />
          </Link>
        </div>

        <div className="relative px-10 pb-10">
          <p className="max-w-sm text-[26px] font-semibold leading-[1.2] tracking-tight text-white">
            Sua empresa sob controle.
            <span className="block text-white/55">Em um só lugar.</span>
          </p>

          <ul className="mt-8 space-y-3">
            {[
              "Agenda, orçamentos, clientes, estoque e ordens integrados",
              "Inteligência artificial analisando a operação",
              "Acesso multiusuário com permissões por perfil",
              "Dados isolados por empresa",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[13px] text-white/65">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/10">
                  <Check size={10} className="text-white" aria-hidden />
                </span>
                {item}
              </li>
            ))}
          </ul>

          <div className="mt-10 grid grid-cols-2 gap-3 border-t border-white/10 pt-6">
            <div className="flex items-center gap-2 text-[11.5px] text-white/45">
              <ShieldCheck size={14} className="text-accent" aria-hidden />
              Sessões seguras
            </div>
            <div className="flex items-center gap-2 text-[11.5px] text-white/45">
              <BarChart3 size={14} className="text-accent" aria-hidden />
              Indicadores reais
            </div>
          </div>
        </div>
      </aside>

      <main id="conteudo" className="flex flex-col bg-white">
        <div className="flex items-center justify-between border-b border-line px-5 py-4 lg:hidden">
          <Link href="/" aria-label={`${APP_NAME} — página inicial`}>
            <Logo size="sm" />
          </Link>
          <Link href="/" className="text-[12.5px] font-medium text-muted hover:text-ink">
            Voltar ao site
          </Link>
        </div>

        <div className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
          <div className="w-full max-w-[400px]">{children}</div>
        </div>

        <div className="border-t border-line px-5 py-4 text-center text-[11.5px] text-muted lg:px-10">
          © {new Date().getFullYear()} {APP_NAME} ·{" "}
          <Link href="/termos" className="hover:text-ink">
            Termos
          </Link>{" "}
          ·{" "}
          <Link href="/privacidade" className="hover:text-ink">
            Privacidade
          </Link>
        </div>
      </main>
    </div>
  );
}
