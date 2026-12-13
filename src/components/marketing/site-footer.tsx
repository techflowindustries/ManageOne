import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { APP_NAME } from "@/lib/config";

const columns = [
  {
    title: "Produto",
    links: [
      { href: "/#recursos", label: "Recursos" },
      { href: "/#como-funciona", label: "Como funciona" },
      { href: "/#precos", label: "Preços" },
      { href: "/#faq", label: "Perguntas frequentes" },
    ],
  },
  {
    title: "Conta",
    links: [
      { href: "/login", label: "Entrar" },
      { href: "/cadastro", label: "Criar conta" },
      { href: "/recuperar-senha", label: "Recuperar senha" },
      { href: "/suporte", label: "Suporte" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/termos", label: "Termos de uso" },
      { href: "/privacidade", label: "Política de privacidade" },
      { href: "/cancelamento", label: "Política de cancelamento" },
      { href: "/dados", label: "Tratamento de dados" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-white">
      <div className="container-page py-14">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div>
            <Logo size="sm" showTagline />
            <p className="mt-4 max-w-xs text-[13px] leading-relaxed text-muted">
              Sua empresa sob controle. Em um só lugar. Clientes, agendamentos, orçamentos, estoque e
              ordens de serviço com inteligência artificial integrada.
            </p>
            <p className="mt-4 text-[12px] text-muted">Feito para pequenos negócios brasileiros.</p>
          </div>

          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <p className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-muted">{column.title}</p>
              <ul className="mt-3 space-y-2.5">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="text-[13px] text-slate-600 transition-colors hover:text-ink">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-line pt-6 text-[12px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {APP_NAME}. Todos os direitos reservados.
          </p>
          <p>Pagamento via Pix · Feito para pequenos negócios brasileiros</p>
        </div>
      </div>
    </footer>
  );
}
