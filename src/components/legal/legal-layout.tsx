import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { Alert } from "@/components/ui/alert";
import { APP_NAME, LEGAL } from "@/lib/config";

export const legalMetadata: Metadata = {
  robots: { index: true, follow: true },
};

export function LegalLayout({
  title,
  updatedAt,
  children,
}: {
  title: string;
  updatedAt: string;
  children: React.ReactNode;
}) {
  const pending = [
    ["Nome ou razão social", LEGAL.companyName],
    ["CNPJ ou CPF", LEGAL.cnpj],
    ["Endereço", LEGAL.address],
    ["E-mail do encarregado de dados (DPO)", LEGAL.dpoEmail],
  ].filter(([, value]) => !value);

  return (
    <div className="min-h-dvh bg-white">
      <header className="border-b border-line">
        <div className="container-page flex h-16 items-center justify-between">
          <Link href="/">
            <Logo size="sm" />
          </Link>
          <Link href="/" className="text-[12.5px] font-medium text-muted hover:text-ink">
            Voltar ao site
          </Link>
        </div>
      </header>

      <main id="conteudo" className="container-page max-w-3xl py-10 sm:py-14">
        <p className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand">Documento legal</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{title}</h1>
        <p className="mt-1.5 text-[12px] text-muted">Última atualização: {updatedAt}</p>

        {pending.length > 0 ? (
          <Alert tone="warning" title="Informações a preencher antes da publicação" className="mt-6">
            <p className="text-[12px] leading-relaxed">
              Os campos abaixo ainda não foram configurados e precisam ser preenchidos pelo responsável
              legal do {APP_NAME} nas variáveis de ambiente:
            </p>
            <ul className="mt-1.5 list-inside list-disc text-[12px]">
              {pending.map(([label]) => (
                <li key={label}>{label}</li>
              ))}
            </ul>
            <p className="mt-1.5 text-[11.5px]">
              Este aviso desaparece automaticamente quando os dados estiverem configurados.
            </p>
          </Alert>
        ) : null}

        <div className="prose-legal mt-8 space-y-6 text-[13.5px] leading-relaxed text-slate-700">{children}</div>

        <div className="mt-10 border-t border-line pt-5 text-[12px] text-muted">
          <p>
            Dúvidas sobre este documento?{" "}
            <Link href="/suporte" className="font-medium text-brand hover:text-brand-strong">
              Fale com o suporte
            </Link>
            .
          </p>
        </div>
      </main>

      <footer className="border-t border-line">
        <div className="container-page flex flex-col gap-2 py-6 text-[11.5px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>
            © {new Date().getFullYear()} {APP_NAME}
          </span>
          <span className="flex flex-wrap gap-3">
            <Link href="/termos" className="hover:text-ink">Termos de uso</Link>
            <Link href="/privacidade" className="hover:text-ink">Privacidade</Link>
            <Link href="/cancelamento" className="hover:text-ink">Cancelamento</Link>
            <Link href="/dados" className="hover:text-ink">Tratamento de dados</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <div className="mt-2 space-y-2.5">{children}</div>
    </section>
  );
}
