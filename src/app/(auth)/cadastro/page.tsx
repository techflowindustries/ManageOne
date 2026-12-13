import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { RegisterForm } from "./register-form";

export const metadata: Metadata = { title: "Criar conta" };

export default async function RegisterPage() {
  const session = await getSession().catch(() => null);
  if (session?.user) redirect(session.user.isPlatformAdmin ? "/admin" : "/painel");

  return (
    <div>
      <div className="mb-7">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Criar sua conta</h1>
        <p className="mt-1.5 text-[13.5px] text-muted">
          Comece com o plano ManageOne Completo. Você só ativa após a confirmação do pagamento.
        </p>
      </div>

      <RegisterForm />

      <p className="mt-6 text-center text-[13px] text-muted">
        Já tem conta?{" "}
        <Link href="/login" className="font-medium text-brand hover:text-brand-strong">
          Entrar
        </Link>
      </p>
    </div>
  );
}
