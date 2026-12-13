import type { Metadata } from "next";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Recuperar senha" };

export default function ForgotPasswordPage() {
  return (
    <div>
      <div className="mb-7">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Recuperar senha</h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
          Informe o e-mail da sua conta. Enviaremos um link válido por 1 hora para você criar uma nova senha.
        </p>
      </div>

      <ForgotForm />
    </div>
  );
}
