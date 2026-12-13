import { PageSkeleton } from "@/components/ui/skeleton";

/** Feedback de carregamento das rotas autenticadas (navegação entre módulos). */
export default function AppLoading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <div className="space-y-2">
        <div className="h-5 w-44 animate-pulse rounded bg-[#eaeef5]" aria-hidden />
        <div className="h-3 w-72 animate-pulse rounded bg-[#eaeef5]" aria-hidden />
      </div>
      <PageSkeleton />
      <span className="sr-only">Carregando conteúdo…</span>
    </div>
  );
}
