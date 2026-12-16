import { describe, expect, it } from "vitest";
import {
  describeMercadoPagoEnvironment,
  evaluateMercadoPagoEnvironment,
  parseMercadoPagoEnvironment,
} from "@/lib/payments/environment";

/**
 * Separação sandbox × produção.
 *
 * O contrato é "fail-closed": sem ambiente declarado, nada de cobrança
 * automática. O prefixo da credencial não é usado porque a documentação atual
 * mostra credencial de teste com `APP_USR` também.
 */

const CREDS = {
  accessToken: "APP_USR-token-de-teste",
  publicKey: "APP_USR-public-key",
  webhookSecret: "segredo-do-webhook",
};

function evaluate(overrides: Partial<Parameters<typeof evaluateMercadoPagoEnvironment>[0]> = {}) {
  return evaluateMercadoPagoEnvironment({
    rawEnv: "test",
    featureRequested: true,
    ...CREDS,
    ...overrides,
  });
}

describe("parseMercadoPagoEnvironment", () => {
  it("aceita apenas test e production, sem diferenciar caixa/espaços", () => {
    expect(parseMercadoPagoEnvironment("  TEST ").environment).toBe("test");
    expect(parseMercadoPagoEnvironment("Production").environment).toBe("production");
  });

  it("não inventa ambiente quando o valor está vazio", () => {
    expect(parseMercadoPagoEnvironment("")).toEqual({ environment: null, invalid: false });
    expect(parseMercadoPagoEnvironment(undefined)).toEqual({ environment: null, invalid: false });
  });

  it("marca typo como inválido em vez de assumir teste", () => {
    expect(parseMercadoPagoEnvironment("prod")).toEqual({ environment: null, invalid: true });
    expect(parseMercadoPagoEnvironment("staging")).toEqual({ environment: null, invalid: true });
    expect(parseMercadoPagoEnvironment("true")).toEqual({ environment: null, invalid: true });
  });
});

describe("evaluateMercadoPagoEnvironment", () => {
  it("libera cobrança no sandbox com ambiente declarado", () => {
    const status = evaluate();

    expect(status.environment).toBe("test");
    expect(status.billingReady).toBe(true);
    expect(status.cardReady).toBe(true);
    expect(status.checkoutEnabled).toBe(true);
    expect(status.issue).toBeNull();
  });

  it("libera cobrança em produção somente quando declarada", () => {
    const status = evaluate({ rawEnv: "production" });

    expect(status.environment).toBe("production");
    expect(status.billingReady).toBe(true);
  });

  it("bloqueia tudo quando o ambiente não foi declarado", () => {
    const status = evaluate({ rawEnv: "" });

    expect(status.environment).toBeNull();
    expect(status.billingReady).toBe(false);
    expect(status.checkoutEnabled).toBe(false);
    expect(status.issueCode).toBe("missing_environment");
  });

  it("bloqueia tudo quando o ambiente é inválido", () => {
    const status = evaluate({ rawEnv: "prod" });

    expect(status.invalidEnvironment).toBe(true);
    expect(status.environment).toBeNull();
    expect(status.billingReady).toBe(false);
    expect(status.issueCode).toBe("invalid_environment");
  });

  it("bloqueia quando falta token ou segredo", () => {
    for (const partial of [
      { accessToken: "", webhookSecret: CREDS.webhookSecret },
      { accessToken: CREDS.accessToken, webhookSecret: "" },
    ]) {
      const status = evaluate(partial);
      expect(status.credentialsPresent).toBe(false);
      expect(status.billingReady).toBe(false);
      expect(status.issueCode).toBe("missing_credentials");
    }
  });

  it("mantém o Pix funcionando sem Public Key, mas desliga o cartão", () => {
    const status = evaluate({ publicKey: "" });

    expect(status.billingReady).toBe(true);
    expect(status.cardReady).toBe(false);
    expect(status.issueCode).toBe("missing_public_key");
  });

  it("não anuncia checkout quando nenhuma flag foi pedida", () => {
    const status = evaluate({ featureRequested: false });

    expect(status.billingReady).toBe(true);
    expect(status.checkoutEnabled).toBe(false);
    expect(status.issueCode).toBe("no_feature_enabled");
  });

  it("a mensagem de diagnóstico nunca contém o token ou o segredo", () => {
    for (const rawEnv of ["", "prod", "test"]) {
      const status = evaluate({ rawEnv });
      const text = `${status.issue ?? ""} ${describeMercadoPagoEnvironment(status)}`;
      expect(text).not.toContain(CREDS.accessToken);
      expect(text).not.toContain(CREDS.webhookSecret);
    }
  });

  it("Preview usa sandbox: credencial declarada como produção é ignorada", () => {
    const status = evaluate({ rawEnv: "production", isPreviewDeployment: true });

    expect(status.environment).toBe("production");
    expect(status.billingReady).toBe(false);
    expect(status.cardReady).toBe(false);
    expect(status.checkoutEnabled).toBe(false);
    expect(status.issueCode).toBe("preview_requires_test");
  });

  it("Preview com ambiente de teste continua apta", () => {
    const status = evaluate({ rawEnv: "test", isPreviewDeployment: true });

    expect(status.billingReady).toBe(true);
    expect(status.checkoutEnabled).toBe(true);
    expect(status.issue).toBeNull();
  });

  it("produção declarada em produção não é afetada pela regra de Preview", () => {
    const status = evaluate({ rawEnv: "production", isPreviewDeployment: false });

    expect(status.billingReady).toBe(true);
    expect(status.issueCode).toBeNull();
  });
});

describe("describeMercadoPagoEnvironment", () => {
  it("rotula os três estados sem expor configuração", () => {
    expect(describeMercadoPagoEnvironment(evaluate())).toBe("sandbox (teste)");
    expect(describeMercadoPagoEnvironment(evaluate({ rawEnv: "production" }))).toBe("produção");
    expect(describeMercadoPagoEnvironment(evaluate({ rawEnv: "" }))).toBe("não declarado");
    expect(describeMercadoPagoEnvironment(evaluate({ rawEnv: "prod" }))).toBe("configuração inválida");
  });
});
