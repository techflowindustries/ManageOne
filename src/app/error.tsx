"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Limite de erro das rotas. Mostra uma mensagem neutra (sem detalhes internos)
 * e oferece tentar novamente. O erro completo fica registrado no console do servidor.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app-error]", error.digest ?? error.message);
  }, [error]);

  return (
    <main id="conteudo" className="flex min-h-[60vh] items-center justify-center px-4 py-16">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 text-center shadow-[0_1px_2px_rgba(11,27,51,0.06)]">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-danger/10 text-danger">
          <AlertTriangle size={20} aria-hidden />
        </span>
        <h1 className="mt-4 text-[20px] font-semibold text-ink">Não foi possível carregar esta página</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          Ocorreu um erro inesperado. Nenhum dado foi alterado. Você pode tentar novamente ou voltar ao
          painel.
        </p>
        {error.digest ? (
          <p className="mt-3 text-[11.5px] text-muted">
            Referência para o suporte: <span className="font-mono">{error.digest}</span>
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={reset}>
            <RotateCcw size={15} aria-hidden /> Tentar novamente
          </Button>
          <Link
            href="/painel"
            className="inline-flex h-10 items-center rounded-lg border border-line bg-white px-4 text-sm font-medium text-ink hover:bg-surface"
          >
            Voltar ao painel
          </Link>
        </div>
      </div>
    </main>
  );
}
