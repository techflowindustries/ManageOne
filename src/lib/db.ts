import { PrismaClient } from "@prisma/client";
import { evaluatePreviewDatabase } from "@/lib/env/preview-safety";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Trava das Preview Deployments (ver `src/lib/env/preview-safety.ts`).
 *
 * Em Preview, o Prisma Client só é criado quando o banco foi declarado como
 * isolado. Sem isso, qualquer consulta lança um erro explícito em vez de ler ou
 * gravar no banco de produção — inclusive quando a `DATABASE_URL` de produção
 * está no escopo "All Environments" da Vercel por engano.
 */
export const PREVIEW_DATABASE = evaluatePreviewDatabase({
  vercelEnv: process.env.VERCEL_ENV,
  isolatedFlag: process.env.PREVIEW_DATABASE_ISOLATED,
  databaseUrl: process.env.DATABASE_URL,
});

function createBlockedClient(message: string): PrismaClient {
  const fail = (): never => {
    throw new Error(message);
  };

  // O alvo é uma função para que `db.user.findMany()` (acesso + chamada) caia
  // no trap `apply` e produza a mensagem certa, em vez de um TypeError genérico.
  const target = fail as unknown as PrismaClient;
  const proxy: PrismaClient = new Proxy(target, {
    get: () => proxy,
    apply: () => fail(),
    construct: () => fail(),
    has: () => true,
  });

  return proxy;
}

if (PREVIEW_DATABASE.blocked) {
  // Uma linha no log da deployment; sem credencial, sem URL.
  console.error(`[db] ${PREVIEW_DATABASE.message}`);
}

export const db: PrismaClient = PREVIEW_DATABASE.blocked
  ? createBlockedClient(PREVIEW_DATABASE.message ?? "Preview bloqueada pelo guard de banco.")
  : (globalForPrisma.prisma ??
    new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    }));

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}
