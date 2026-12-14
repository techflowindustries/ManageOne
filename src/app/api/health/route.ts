import { NextResponse } from "next/server";
import { db, PREVIEW_DATABASE } from "@/lib/db";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  let healthy = false;

  if (!PREVIEW_DATABASE.blocked && process.env.DATABASE_URL?.trim()) {
    try {
      await db.$queryRaw`SELECT 1`;
      healthy = true;
    } catch (error) {
      console.error("[health] banco indisponível", error instanceof Error ? error.name : "erro");
    }
  }

  // Endpoint público: retorna somente disponibilidade, sem revelar configuração,
  // variáveis presentes, ambiente, região, commit ou mensagens internas do banco.
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded" },
    { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
