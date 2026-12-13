import Link from "next/link";
import type { Metadata } from "next";
import { Compass } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Página não encontrada",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main id="conteudo" className="flex min-h-dvh flex-col bg-surface/60">
      <div className="container-page flex flex-1 flex-col justify-center py-16">
        <div className="mx-auto w-full max-w-lg rounded-2xl border border-line bg-white p-8 shadow-[0_1px_2px_rgba(11,27,51,0.06)]">
          <Logo size="sm" />
          <p className="mt-8 inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-muted">
            <Compass size={13} aria-hidden /> Erro 404
          </p>
          <h1 className="mt-4 text-[26px] font-semibold tracking-tight text-ink">Esta página não existe</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            O endereço pode ter sido digitado incorretamente ou o conteúdo foi movido. Volte ao início ou
            entre na sua conta para continuar de onde parou.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <ButtonLink href="/">Ir para o início</ButtonLink>
            <ButtonLink href="/painel" variant="outline">
              Abrir o painel
            </ButtonLink>
          </div>
          <p className="mt-6 text-[12.5px] text-muted">
            Precisa de ajuda?{" "}
            <Link href="/suporte" className="font-medium text-brand hover:underline">
              Fale com o suporte
            </Link>
            .
          </p>
        </div>
      </div>
    </main>
  );
}
