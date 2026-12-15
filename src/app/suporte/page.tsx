import type { Metadata } from "next";
import Link from "next/link";
import { LifeBuoy, Mail, MessageCircle } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { Logo } from "@/components/brand/logo";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP } from "@/lib/config";
import { TicketForm } from "./ticket-form";

export const metadata: Metadata = { title: "Suporte" };

const faqs = [
  {
    q: "Não consigo entrar na minha conta",
    a: "Verifique o e-mail usado no cadastro e use 'Esqueci minha senha' na tela de login. Se a conta estiver suspensa, o acesso é bloqueado até a regularização.",
  },
  {
    q: "Meu pagamento Pix não liberou o acesso",
    a: "Dependendo da configuração da plataforma, a confirmação é automática pelo Mercado Pago ou manual por um administrador. Se o acesso não liberar em alguns minutos, abra um chamado com a data, o valor e o identificador do Pix.",
  },
  {
    q: "Como adiciono um funcionário?",
    a: "O proprietário ou um administrador pode criar usuários em Equipe, definindo o perfil e os módulos permitidos. Funcionários não alteram a assinatura.",
  },
  {
    q: "A IA está mostrando 'não ativada'",
    a: "Isso significa que a chave do provedor de IA ainda não foi configurada no servidor. Todos os outros módulos continuam funcionando normalmente.",
  },
  {
    q: "Como exporto meus dados?",
    a: "Os relatórios permitem exportar CSV por período. Para uma cópia completa, use a página de tratamento de dados e registre uma solicitação de portabilidade.",
  },
];

export default async function SupportPage() {
  const session = await getSession().catch(() => null);
  const loggedIn = Boolean(session?.user);

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-line bg-white">
        <div className="container-page flex h-16 items-center justify-between">
          <Link href="/">
            <Logo size="sm" />
          </Link>
          <div className="flex items-center gap-3">
            {loggedIn ? (
              <Link href="/painel" className="text-[12.5px] font-medium text-ink hover:text-brand">
                Ir para o painel
              </Link>
            ) : (
              <>
                <Link href="/login" className="text-[12.5px] font-medium text-muted hover:text-ink">
                  Entrar
                </Link>
                <Link href="/cadastro" className="text-[12.5px] font-medium text-brand hover:text-brand-strong">
                  Criar conta
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="conteudo" className="container-page max-w-4xl py-10">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand-strong">
            <LifeBuoy size={17} aria-hidden />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">Suporte</h1>
            <p className="text-[12.5px] text-muted">Ajuda para usar o ManageOne no dia a dia.</p>
          </div>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Canais de contato</CardTitle>
              <Badge tone={SUPPORT_EMAIL || SUPPORT_WHATSAPP ? "success" : "warning"} dot>
                {SUPPORT_EMAIL || SUPPORT_WHATSAPP ? "Disponível" : "Não configurado"}
              </Badge>
            </CardHeader>
            <CardBody className="space-y-3">
              {SUPPORT_EMAIL ? (
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-[13px] text-ink hover:bg-surface"
                >
                  <Mail size={15} className="text-brand" aria-hidden /> {SUPPORT_EMAIL}
                </a>
              ) : (
                <div className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[12px] text-muted">
                  E-mail de suporte ainda não configurado nesta instalação.
                </div>
              )}

              {SUPPORT_WHATSAPP ? (
                <a
                  href={`https://wa.me/${SUPPORT_WHATSAPP.replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-[13px] text-ink hover:bg-surface"
                >
                  <MessageCircle size={15} className="text-success" aria-hidden /> WhatsApp {SUPPORT_WHATSAPP}
                </a>
              ) : (
                <div className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[12px] text-muted">
                  WhatsApp de suporte ainda não configurado nesta instalação.
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-muted">
                Os números e e-mails são configurados pelo proprietário da instalação. Nenhum contato é
                inventado pelo sistema.
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Abrir chamado</CardTitle>
              <span className="text-[11.5px] text-muted">Registro interno</span>
            </CardHeader>
            <CardBody>
              <TicketForm loggedIn={loggedIn} />
            </CardBody>
          </Card>
        </div>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Perguntas frequentes</CardTitle>
          </CardHeader>
          <div className="divide-y divide-line">
            {faqs.map((faq) => (
              <details key={faq.q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[13px] font-medium text-ink">
                  {faq.q}
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line text-muted transition-transform group-open:rotate-45">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                      <path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                  </span>
                </summary>
                <p className="mt-2 pr-8 text-[12.5px] leading-relaxed text-muted">{faq.a}</p>
              </details>
            ))}
          </div>
        </Card>
      </main>

      <footer className="border-t border-line bg-white">
        <div className="container-page flex flex-col gap-2 py-6 text-[11.5px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} ManageOne</span>
          <span className="flex gap-3">
            <Link href="/termos" className="hover:text-ink">Termos</Link>
            <Link href="/privacidade" className="hover:text-ink">Privacidade</Link>
            <Link href="/dados" className="hover:text-ink">Dados</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
