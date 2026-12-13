/**
 * Proteção das Preview Deployments da Vercel.
 *
 * Por que isso existe: na Vercel, uma variável criada com escopo "All
 * Environments" é entregue também às Previews. Se `DATABASE_URL` estiver nesse
 * escopo (ou se alguém esquecer de separar), a Preview passa a ler e escrever
 * no banco de produção — exatamente o que não pode acontecer durante os testes
 * do Mercado Pago.
 *
 * A regra é fail-closed: em `VERCEL_ENV=preview`, o banco só é usado quando
 * quem configurou **declarou** que ele é isolado (`PREVIEW_DATABASE_ISOLATED=true`)
 * e a URL existe. Sem essa declaração, o acesso ao banco é bloqueado com
 * mensagem clara — melhor uma Preview indisponível do que uma Preview gravando
 * em produção.
 *
 * Módulo puro (sem Prisma, sem rede), para ser testado sem banco.
 */

export type PreviewDatabaseCode =
  | "not_preview"
  | "isolated"
  | "missing_database_url"
  | "not_confirmed";

export type PreviewDatabaseStatus = {
  /** A execução é uma Preview Deployment da Vercel. */
  isPreview: boolean;
  /** `true` quando o banco pode ser usado. */
  allowed: boolean;
  /** `true` quando é Preview e o uso do banco está bloqueado. */
  blocked: boolean;
  code: PreviewDatabaseCode;
  /** Explicação sem segredo; `null` quando não há nada a avisar. */
  message: string | null;
};

export const PREVIEW_BLOCKED_MESSAGE =
  "Preview bloqueada: o banco desta deployment não foi confirmado como isolado. " +
  "Crie um banco de teste separado, configure DATABASE_URL no escopo Preview e " +
  "defina PREVIEW_DATABASE_ISOLATED=true. Veja docs/PREVIEW.md.";

export type PreviewDatabaseInput = {
  /** `VERCEL_ENV` bruto ("production", "preview", "development"...). */
  vercelEnv: string | null | undefined;
  /** `PREVIEW_DATABASE_ISOLATED` bruto. */
  isolatedFlag: string | null | undefined;
  /** `DATABASE_URL` bruta (só para saber se existe; nunca é devolvida). */
  databaseUrl: string | null | undefined;
};

export function evaluatePreviewDatabase(
  input: PreviewDatabaseInput,
): PreviewDatabaseStatus {
  const isPreview = (input.vercelEnv ?? "").trim().toLowerCase() === "preview";

  if (!isPreview) {
    return { isPreview: false, allowed: true, blocked: false, code: "not_preview", message: null };
  }

  const hasUrl = Boolean((input.databaseUrl ?? "").trim());
  const confirmed = (input.isolatedFlag ?? "").trim().toLowerCase() === "true";

  if (!hasUrl) {
    return {
      isPreview: true,
      allowed: false,
      blocked: true,
      code: "missing_database_url",
      message:
        "Preview sem DATABASE_URL: crie um banco de teste isolado e configure a variável no escopo Preview.",
    };
  }

  if (!confirmed) {
    return {
      isPreview: true,
      allowed: false,
      blocked: true,
      code: "not_confirmed",
      message: PREVIEW_BLOCKED_MESSAGE,
    };
  }

  return {
    isPreview: true,
    allowed: true,
    blocked: false,
    code: "isolated",
    message: null,
  };
}
