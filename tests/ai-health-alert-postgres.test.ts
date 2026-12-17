import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Testes reais em PostgreSQL descartável (PGlite) para a deduplicação atômica
 * dos alertas internos de saúde da IA (Etapa 4).
 *
 * Aplicam todas as migrations reais e exercitam o mesmo SQL de reivindicação
 * usado por `emitAiHealthAlerts`: INSERT ... ON CONFLICT DO UPDATE ... WHERE
 * lastEmittedAt <= cutoff RETURNING id.
 */

function loadAllMigrationsInOrder(): string[] {
  const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
  return readdirSync(migrationsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((name) => readFileSync(path.join(migrationsRoot, name, "migration.sql"), "utf8"));
}

function claimSql(input: {
  id: string;
  companyId: string;
  kind: string;
  now: string;
  cutoff: string;
}) {
  return `INSERT INTO "AiHealthAlert" ("id", "companyId", "kind", "lastEmittedAt", "createdAt", "updatedAt")
    VALUES ('${input.id}', '${input.companyId}', '${input.kind}', '${input.now}'::timestamp, '${input.now}'::timestamp, '${input.now}'::timestamp)
    ON CONFLICT ("companyId", "kind") DO UPDATE
      SET "lastEmittedAt" = EXCLUDED."lastEmittedAt", "updatedAt" = EXCLUDED."updatedAt"
      WHERE "AiHealthAlert"."lastEmittedAt" <= '${input.cutoff}'::timestamp
    RETURNING "id"`;
}

describe("PostgreSQL real descartável — Etapa 4 (deduplicação atômica de alertas de saúde)", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    for (const sql of loadAllMigrationsInOrder()) {
      await pg.exec(sql);
    }
    await pg.exec(`
      INSERT INTO "Company" ("id", "name", "businessType", "updatedAt")
      VALUES
        ('comp_a', 'Empresa Alpha', 'SERVICOS', NOW()),
        ('comp_b', 'Empresa Beta', 'SERVICOS', NOW());
    `);
  }, 60_000);

  afterAll(async () => {
    await pg?.close();
  });

  it("só uma de duas reivindicações simultâneas vence e a janela de cooldown é respeitada", async () => {
    const now = "2026-12-17 10:00:00";
    const cutoff = "2026-12-17 04:00:00"; // now - 6h

    const [first, second] = await Promise.all([
      pg.query(claimSql({ id: "claim_1", companyId: "comp_a", kind: "provider_failures", now, cutoff })),
      pg.query(claimSql({ id: "claim_2", companyId: "comp_a", kind: "provider_failures", now, cutoff })),
    ]);
    expect(first.rows.length + second.rows.length).toBe(1);

    // Nova execução dentro da janela: nenhuma linha reivindicada.
    const withinCooldown = await pg.query(
      claimSql({
        id: "claim_3",
        companyId: "comp_a",
        kind: "provider_failures",
        now: "2026-12-17 11:00:00",
        cutoff: "2026-12-17 05:00:00",
      }),
    );
    expect(withinCooldown.rows).toHaveLength(0);

    // Após a janela: a mesma empresa pode emitir novamente o mesmo alerta.
    const afterCooldown = await pg.query(
      claimSql({
        id: "claim_4",
        companyId: "comp_a",
        kind: "provider_failures",
        now: "2026-12-17 17:00:00",
        cutoff: "2026-12-17 11:00:00",
      }),
    );
    expect(afterCooldown.rows).toHaveLength(1);
  });

  it("empresas diferentes não compartilham alertas e o índice único bloqueia duplicata direta", async () => {
    const now = "2026-12-17 10:00:00";
    const cutoff = "2026-12-17 04:00:00";

    // Empresa B, mesmo tipo de alerta, é independente da Empresa A.
    const companyB = await pg.query(
      claimSql({ id: "claim_b1", companyId: "comp_b", kind: "provider_failures", now, cutoff }),
    );
    expect(companyB.rows).toHaveLength(1);

    // Inserção direta duplicada para a mesma empresa/tipo é rejeitada pelo banco.
    await expect(
      pg.query(
        `INSERT INTO "AiHealthAlert" ("id", "companyId", "kind", "lastEmittedAt", "createdAt", "updatedAt")
         VALUES ('dup_1', 'comp_b', 'provider_failures', '2026-12-17 10:00:00'::timestamp, NOW(), NOW())`,
      ),
    ).rejects.toThrow(/AiHealthAlert_companyId_kind_key|duplicate key value violates unique constraint/i);

    const rows = await pg.query<{ companyId: string; kind: string; total: string }>(
      `SELECT "companyId", "kind", COUNT(*)::text AS total FROM "AiHealthAlert"
       WHERE "kind" = 'provider_failures' GROUP BY "companyId", "kind" ORDER BY "companyId";`,
    );
    expect(rows.rows).toEqual([
      { companyId: "comp_a", kind: "provider_failures", total: "1" },
      { companyId: "comp_b", kind: "provider_failures", total: "1" },
    ]);
  });
});
