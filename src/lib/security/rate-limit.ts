import "server-only";
import { db } from "@/lib/db";

export type RateLimitResult = { ok: boolean; count: number; limit: number };

/**
 * Rate limit de janela fixa, atômico no PostgreSQL.
 * Usado em login, cadastro, recuperação de senha e IA.
 */
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart", "updatedAt")
    VALUES (${key}, 1, now(), now())
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimit"."windowStart" < now() - (${windowSeconds} * interval '1 second') THEN 1
        ELSE "RateLimit"."count" + 1
      END,
      "windowStart" = CASE
        WHEN "RateLimit"."windowStart" < now() - (${windowSeconds} * interval '1 second') THEN now()
        ELSE "RateLimit"."windowStart"
      END,
      "updatedAt" = now()
    RETURNING "count"
  `;

  const count = Number(rows[0]?.count ?? 1);

  // Limpeza oportunista (1 em 50 chamadas) para a tabela não crescer indefinidamente.
  if (Math.random() < 0.02) {
    await db.$executeRaw`
      DELETE FROM "RateLimit" WHERE "updatedAt" < now() - interval '2 days'
    `.catch(() => undefined);
  }

  return { ok: count <= limit, count, limit };
}

export async function resetRateLimit(key: string): Promise<void> {
  await db.rateLimit.deleteMany({ where: { key } }).catch(() => undefined);
}
