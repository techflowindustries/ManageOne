import { describe, expect, it } from "vitest";
import {
  evaluatePreviewDatabase,
  PREVIEW_BLOCKED_MESSAGE,
} from "@/lib/env/preview-safety";

/**
 * Guard das Preview Deployments.
 *
 * O contrato é simples e deliberadamente rígido: em `VERCEL_ENV=preview`, o
 * banco só é usado se alguém declarou `PREVIEW_DATABASE_ISOLATED=true`. Assim,
 * uma `DATABASE_URL` de produção herdada por engano não é usada.
 */

const URL_TESTE = "postgresql://user:senha-secreta@ep-teste.neon.tech/manageone";

function evaluate(overrides: Partial<Parameters<typeof evaluatePreviewDatabase>[0]> = {}) {
  return evaluatePreviewDatabase({
    vercelEnv: "preview",
    isolatedFlag: "true",
    databaseUrl: URL_TESTE,
    ...overrides,
  });
}

describe("evaluatePreviewDatabase", () => {
  it("não interfere em produção", () => {
    const status = evaluate({ vercelEnv: "production", isolatedFlag: null });

    expect(status.isPreview).toBe(false);
    expect(status.allowed).toBe(true);
    expect(status.blocked).toBe(false);
    expect(status.code).toBe("not_preview");
  });

  it("não interfere no desenvolvimento local", () => {
    const status = evaluate({ vercelEnv: undefined, isolatedFlag: undefined });

    expect(status.allowed).toBe(true);
    expect(status.code).toBe("not_preview");
  });

  it("bloqueia Preview sem confirmação explícita do banco", () => {
    const status = evaluate({ isolatedFlag: undefined });

    expect(status.blocked).toBe(true);
    expect(status.allowed).toBe(false);
    expect(status.code).toBe("not_confirmed");
    expect(status.message).toBe(PREVIEW_BLOCKED_MESSAGE);
  });

  it("não aceita confirmação falsa", () => {
    for (const flag of ["false", "1", "yes", ""]) {
      expect(evaluate({ isolatedFlag: flag }).blocked).toBe(true);
    }
  });

  it("exige DATABASE_URL na Preview", () => {
    const status = evaluate({ databaseUrl: "" });

    expect(status.blocked).toBe(true);
    expect(status.code).toBe("missing_database_url");
  });

  it("libera quando o banco foi declarado isolado", () => {
    const status = evaluate();

    expect(status.allowed).toBe(true);
    expect(status.blocked).toBe(false);
    expect(status.code).toBe("isolated");
    expect(status.message).toBeNull();
  });

  it("aceita a flag com caixa/espaços diferentes", () => {
    expect(evaluate({ isolatedFlag: " TRUE " }).allowed).toBe(true);
  });

  it("a mensagem nunca contém a URL do banco nem a senha", () => {
    for (const flag of [undefined, "false"]) {
      const status = evaluate({ isolatedFlag: flag });
      const text = `${status.message ?? ""}`;
      expect(text).not.toContain("senha-secreta");
      expect(text).not.toContain(URL_TESTE);
    }
  });
});
