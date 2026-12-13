import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { APP_URL } from "@/lib/config";

/**
 * Diagnóstico de infraestrutura.
 * Não exige sessão e NUNCA devolve valores de variáveis — apenas se existem.
 * Use para saber, em um clique, se o problema é configuração ou banco.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

const REQUIRED = ["DATABASE_URL", "APP_URL"] as const;

export async function GET() {
  const missing = REQUIRED.filter((key) => !process.env[key]?.trim());

  const env = {
    DATABASE_URL: Boolean(process.env.DATABASE_URL?.trim()),
    APP_URL: Boolean(process.env.APP_URL?.trim()),
    SMTP: Boolean(process.env.SMTP_HOST?.trim()),
    AI: Boolean(process.env.AI_API_KEY?.trim() && process.env.AI_BASE_URL?.trim() && process.env.AI_MODEL?.trim()),
    PIX_AUTOMATICO: Boolean(
      process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() && process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim(),
    ),
  };

  let database: { reachable: boolean; latencyMs: number | null; error: string | null } = {
    reachable: false,
    latencyMs: null,
    error: null,
  };

  if (env.DATABASE_URL) {
    const started = Date.now();
    try {
      await db.$queryRaw`SELECT 1`;
      database = { reachable: true, latencyMs: Date.now() - started, error: null };
    } catch (error) {
      database = {
        reachable: false,
        latencyMs: Date.now() - started,
        // Mensagem do Prisma é segura: não contém a senha, só o motivo.
        error: error instanceof Error ? error.message.split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 200) ?? "erro" : "erro",
      };
    }
  } else {
    database.error = "DATABASE_URL não definida neste ambiente.";
  }

  const healthy = missing.length === 0 && database.reachable;

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      app: APP_URL,
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
      environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown",
      region: process.env.VERCEL_REGION ?? null,
      missing,
      env,
      database,
      checkedAt: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
