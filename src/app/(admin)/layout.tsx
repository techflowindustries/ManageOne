import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { adminLogoutAction } from "./admin/actions";

export const metadata: Metadata = {
  title: { default: "Administração global", template: "%s · Administração" },
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePlatformAdmin();

  return (
    <div className="min-h-dvh bg-[#f4f7fb]">
      <header className="border-b border-line bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <Link href="/admin" className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={17} aria-hidden /> ManageOne · Administração global
          </Link>
          <Link href="/admin/solicitacoes" className="rounded-md border border-white/20 px-2.5 py-1 font-medium text-white/90 hover:bg-white/10">
            Solicitações LGPD
          </Link>
          <Link href="/admin/suporte" className="rounded-md border border-white/20 px-2.5 py-1 font-medium text-white/90 hover:bg-white/10">
            Chamados de suporte
          </Link>
          <Link href="/admin/email" className="rounded-md border border-white/20 px-2.5 py-1 font-medium text-white/90 hover:bg-white/10">
            E-mail da plataforma
          </Link>
          <div className="ml-auto flex flex-wrap items-center gap-2 text-[12px]">
            <span className="text-white/60">{session.user.email}</span>
            {session.membership ? (
              <Link href="/painel" className="rounded-md border border-white/20 px-2.5 py-1 font-medium text-white/90 hover:bg-white/10">
                Ir para minha empresa
              </Link>
            ) : null}
            <form action={adminLogoutAction}>
              <button type="submit" className="rounded-md bg-white/10 px-2.5 py-1 font-medium text-white hover:bg-white/20">
                Sair
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-4 flex items-center gap-2 text-[11.5px] text-muted">
          <ArrowLeft size={12} aria-hidden />
          <Link href="/" className="hover:text-ink">
            Site
          </Link>
          <span aria-hidden>/</span>
          <span>Painel administrativo — acesso restrito</span>
        </div>
        {children}
      </main>
    </div>
  );
}
