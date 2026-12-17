import { isManager } from "@/lib/permissions";
import { getAiHealthReport } from "@/lib/ai/core/health";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Endpoint autenticado de saúde da IA ("Saúde da IA" — Etapa 4).
 *
 * - Restrito a gestores (PROPRIETARIO/ADMINISTRADOR) da empresa da sessão.
 * - Resposta sempre `no-store`, sem segredos/chaves/prompts.
 * - Exclusivamente de leitura: não cria notificações nem altera registros.
 *   A emissão de alertas internos ocorre no cron protegido (`/api/cron/autonomous`).
 */
export async function GET(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  if (!isManager(ctx.role)) {
    return jsonNoStore(
      {
        ok: false,
        code: "FORBIDDEN",
        message: "Apenas gestores podem consultar a saúde da IA.",
      },
      403,
    );
  }

  const { searchParams } = new URL(request.url);
  const rawDays = Number(searchParams.get("days") ?? 30);
  const periodDays = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.trunc(rawDays))) : 30;

  const health = await getAiHealthReport({ ctx, periodDays });

  return jsonNoStore({ ok: true, health }, 200);
}
