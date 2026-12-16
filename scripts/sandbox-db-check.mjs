/**
 * Preflight/postflight do banco de SANDBOX para `migrate-sandbox.ps1`.
 *
 * Por que existe:
 *   O host de uma conexão direta do Neon é algo como
 *   `ep-<aleatorio>-<id>.sa-east-1.aws.neon.tech` e **não contém o nome do
 *   projeto**. Ou seja, olhar o host não prova que o banco é o
 *   `manageone-sandbox`. A prova objetiva é o conteúdo:
 *
 *   - um sandbox recém-criado tem 0 empresas e (no máximo) 0 migrações;
 *   - a produção tem empresas reais cadastradas.
 *
 *   Por isso o preflight consulta o banco (somente leitura) e **bloqueia** se
 *   houver qualquer dado de cliente. Melhor abortar do que migrar o banco
 *   errado.
 *
 * Uso (interno, chamado pelo script PowerShell):
 *   DATABASE_URL=... node scripts/sandbox-db-check.mjs pre
 *   DATABASE_URL=... node scripts/sandbox-db-check.mjs post
 *
 * Saída: um JSON de uma linha em stdout. Nunca imprime a URL nem a senha.
 * Códigos de saída:
 *   0  ok / seguro para migrar
 *   3  bloqueado (banco aparenta ter dados reais)
 *   4  falha de conexão ou de consulta
 *   5  pós-migração inconsistente (schema não bateu com o esperado)
 */
import { PrismaClient } from "@prisma/client";

const phase = (process.argv[2] || "pre").toLowerCase();
const url = process.env.DATABASE_URL?.trim();

/** Tabelas/colunas que a migração `20261213190000_mercadopago_fundacao` cria. */
const EXPECTED_COLUMNS = [
  { table: "Subscription", column: "billingMode" },
  { table: "Subscription", column: "providerPreapprovalId" },
  { table: "Subscription", column: "nextChargeAt" },
  { table: "Subscription", column: "cancelAtPeriodEnd" },
  { table: "Payment", column: "providerOrderId" },
  { table: "Payment", column: "providerAuthorizedPaymentId" },
  { table: "Payment", column: "providerStatus" },
  { table: "Payment", column: "pixTicketUrl" },
  { table: "WebhookEvent", column: "dedupeKey" },
];

function emit(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
}

async function main() {
  if (!url) {
    emit({ ok: false, code: "missing_url", message: "DATABASE_URL não informada ao verificador." });
    process.exit(4);
  }

  const db = new PrismaClient({ datasourceUrl: url, log: [] });

  try {
    const [identity] = await db.$queryRaw`
      SELECT current_database() AS database, current_user AS role,
             inet_server_addr()::text AS server,
             current_setting('server_version') AS version`;

    // Quantas migrações o banco já registrou (tabela pode não existir).
    const migTable = await db.$queryRaw`
      SELECT to_regclass('public."_prisma_migrations"')::text AS reg`;
    const hasMigrationsTable = Boolean(migTable[0]?.reg);

    let appliedMigrations = [];
    if (hasMigrationsTable) {
      appliedMigrations = await db.$queryRaw`
        SELECT migration_name FROM "_prisma_migrations"
        WHERE finished_at IS NOT NULL ORDER BY finished_at`;
    }

    // Dados de cliente: sinal mais forte de banco real/produção.
    const companyTable = await db.$queryRaw`
      SELECT to_regclass('public."Company"')::text AS reg`;
    const hasCompanyTable = Boolean(companyTable[0]?.reg);

    let companies = 0;
    if (hasCompanyTable) {
      const rows = await db.$queryRaw`SELECT count(*)::int AS n FROM "Company"`;
      companies = Number(rows[0]?.n ?? 0);
    }

    const columns = await db.$queryRaw`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public'`;

    const columnSet = new Set(columns.map((c) => `${c.table_name}.${c.column_name}`));
    const missing = EXPECTED_COLUMNS
      .filter((c) => !columnSet.has(`${c.table}.${c.column}`))
      .map((c) => `${c.table}.${c.column}`);

    const base = {
      database: identity?.database ?? null,
      role: identity?.role ?? null,
      version: String(identity?.version ?? "").split(" ").slice(0, 2).join(" "),
      hasMigrationsTable,
      appliedCount: appliedMigrations.length,
      hasCompanyTable,
      companies,
      missingColumns: missing,
    };

    if (phase === "pre") {
      // Bloqueio: qualquer empresa cadastrada indica banco em uso (produção).
      if (companies > 0) {
        emit({
          ...base,
          ok: false,
          code: "has_customer_data",
          message:
            `O banco "${base.database}" tem ${companies} empresa(s) cadastrada(s). ` +
            "Um sandbox de teste não deveria ter dados de clientes. Abortado para não migrar o banco errado.",
        });
        process.exit(3);
      }

      emit({
        ...base,
        ok: true,
        code: "safe",
        message:
          `Banco "${base.database}" sem dados de cliente (${base.appliedCount} migração(ões) aplicada(s)). ` +
          "Seguro para aplicar as migrações.",
      });
      process.exit(0);
    }

    if (phase === "post") {
      if (missing.length > 0) {
        emit({
          ...base,
          ok: false,
          code: "schema_incomplete",
          message: `Após a migração ainda faltam: ${missing.join(", ")}.`,
        });
        process.exit(5);
      }

      emit({
        ...base,
        ok: true,
        code: "schema_ok",
        message:
          `Schema completo (${appliedMigrations.length} migrações) e ${companies} empresa(s) no banco.`,
      });
      process.exit(0);
    }

    emit({ ok: false, code: "bad_phase", message: `Fase desconhecida: ${phase}` });
    process.exit(4);
  } catch (error) {
    // Mensagem do Prisma é segura (não traz senha), mas limitamos o tamanho.
    const message = error instanceof Error ? error.message.split("\n")[0].slice(0, 180) : "erro";
    emit({ ok: false, code: "connection_failed", message });
    process.exit(4);
  } finally {
    await db.$disconnect().catch(() => undefined);
  }
}

main();
