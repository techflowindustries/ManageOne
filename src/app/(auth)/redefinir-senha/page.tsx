import Link from "next/link";
import type { Metadata } from "next";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Redefinir senha" };

type SearchParams = Promise<{ token?: string }>;

export default async function ResetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const { token } = await searchParams;

  return (
    <div>
      <div className="mb-7">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Redefinir senha</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
          Crie uma nova senha para acessar sua conta. Por segurança, todas as sessões ativas serão encerradas.
        </p>
      </div>

      {token ? (
        <ResetForm token={token} />
      ) : (
        <div className="rounded-lg border border-[#f5e3c6] bg-warning-soft px-4 py-4 text-[13px] leading-relaxed text-[#7a4807]">
          <p className="font-semibold">Link inválido.</p>
          <p className="mt-1">
            Este endereço não contém um token de redefinição. Solicite um novo link em{" "}
            <Link href="/recuperar-senha" className="font-medium underline">
              recuperar senha
            </Link>
            .
          </p>
        </div>
      )}
    </div>
  );
}
