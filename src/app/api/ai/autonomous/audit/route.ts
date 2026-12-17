import { isManager } from "@/lib/permissions";
import { autonomousOperationsEngine } from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  if (!isManager(ctx.role)) {
    return jsonNoStore(
      { ok: false, code: "FORBIDDEN", message: "Apenas gestores podem consultar a trilha de auditoria." },
      403,
    );
  }

  const { searchParams } = new URL(request.url);
  const limit = Number(searchParams.get("limit") ?? 50);
  const offset = Number(searchParams.get("offset") ?? 0);
  const page = await autonomousOperationsEngine.listAuditLogs(ctx.companyId, {
    limit: Number.isFinite(limit) ? limit : 50,
    offset: Number.isFinite(offset) ? offset : 0,
  });

  return jsonNoStore(
    { ok: true, logs: page.items, pagination: page.pagination },
    200,
  );
}
