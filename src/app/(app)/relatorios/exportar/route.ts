import { NextResponse } from "next/server";
import { canManage, requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { buildCsv, EXPORT_TITLE, resolveRange, type ExportType } from "@/lib/services/reports";

const VALID: ExportType[] = ["agendamentos", "clientes", "orcamentos", "ordens", "estoque"];

export async function GET(request: Request) {
  const session = await requireModule("RELATORIOS");
  const url = new URL(request.url);
  const type = url.searchParams.get("tipo") as ExportType | null;
  const preset = url.searchParams.get("periodo") ?? "mes";

  if (!type || !VALID.includes(type)) {
    return new NextResponse("Tipo de exportação inválido.", { status: 400 });
  }

  if (type === "clientes" && !canManage(session)) {
    return new NextResponse("Exportação de dados pessoais restrita a proprietários e administradores.", { status: 403 });
  }

  const range = resolveRange(preset);
  const csv = await buildCsv(session.membership.companyId, type, range);
  const stamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  await audit({
    companyId: session.membership.companyId,
    actorUserId: session.user.id,
    action: "report.exported",
    entity: "Report",
    entityId: type,
    metadata: { type, preset: range.preset },
  });

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${EXPORT_TITLE[type]}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
