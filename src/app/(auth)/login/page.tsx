import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession, safeNextPath } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Entrar" };

type SearchParams = Promise<{ next?: string; redefinida?: string; erro?: string }>;

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const session = await getSession().catch(() => null);
  if (session?.user) {
    if (session.user.isPlatformAdmin) redirect("/admin");
    if (session.membership) redirect("/painel");
    // Autenticado, porém sem vínculo ativo em nenhuma empresa: mostra o login
    // com o aviso em vez de redirecionar (evita loop entre /painel e /login).
    if (params.erro !== "sem-vinculo") redirect("/login?erro=sem-vinculo");
  }

  const notice = params.redefinida
    ? "Senha redefinida com sucesso. Entre com a nova senha."
    : params.erro === "sessao"
      ? "Sua sessão expirou. Entre novamente para continuar."
      : params.erro === "sem-vinculo"
        ? "Sua conta não está vinculada a nenhuma empresa ativa. Fale com o suporte ou entre com outra conta."
        : undefined;

  return (
    <div>
      <div className="mb-7">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Entrar na sua conta</h1>
        <p className="mt-1.5 text-[13.5px] text-muted">
          Acesse o painel da sua empresa e continue de onde parou.
        </p>
      </div>

      <LoginForm next={safeNextPath(params.next, "")} notice={notice} />

      <p className="mt-6 text-center text-[13px] text-muted">
        Ainda não tem conta?{" "}
        <Link href="/cadastro" className="font-medium text-brand hover:text-brand-strong">
          Criar conta
        </Link>
      </p>
    </div>
  );
}
