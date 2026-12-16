import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Matriz Production × Preview × Sandbox.
 *
 * Usa o `config.ts` real (reexecutado com variáveis stubadas) e o portão único
 * de operações (`evaluateProviderOperationGate`). Nenhuma credencial real é
 * usada: todos os valores são fictícios.
 */

const ENV_KEYS = [
  "VERCEL_ENV",
  "VERCEL",
  "VERCEL_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "APP_URL",
  "MERCADOPAGO_ENV",
  "MERCADOPAGO_ACCESS_TOKEN",
  "MERCADOPAGO_PUBLIC_KEY",
  "MERCADOPAGO_WEBHOOK_SECRET",
  "MERCADOPAGO_PIX_ORDERS_ENABLED",
  "MERCADOPAGO_CARD_ONEOFF_ENABLED",
  "MERCADOPAGO_CARD_RECURRING_ENABLED",
  "MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL",
  "MERCADOPAGO_API_BASE",
  "MERCADOPAGO_TIMEOUT_MS",
  "PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED",
  "PREVIEW_ACCESS_OVERRIDE",
  "CRON_SECRET",
] as const;

const CREDS = {
  MERCADOPAGO_ACCESS_TOKEN: "APP_USR-token-ficticio",
  MERCADOPAGO_PUBLIC_KEY: "APP_USR-chave-publica-ficticia",
  MERCADOPAGO_WEBHOOK_SECRET: "segredo-webhook-ficticio",
};

const FLAGS = {
  MERCADOPAGO_PIX_ORDERS_ENABLED: "true",
  MERCADOPAGO_CARD_ONEOFF_ENABLED: "true",
  MERCADOPAGO_CARD_RECURRING_ENABLED: "true",
};

async function loadConfig(overrides: Record<string, string> = {}) {
  vi.resetModules();
  for (const key of ENV_KEYS) vi.stubEnv(key, "");
  for (const [key, value] of Object.entries(overrides)) vi.stubEnv(key, value);
  const [config, environment] = await Promise.all([
    import("@/lib/config"),
    import("@/lib/payments/environment"),
  ]);
  return { config, environment };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("evaluateProviderOperationGate: precedência e decisões", () => {
  it("bloqueia Preview antes de qualquer outra condição, inclusive para o cron", async () => {
    const { environment } = await loadConfig();

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: true,
        isPreviewDeployment: true,
        allowInPreview: false,
      }),
    ).toEqual({ allowed: false, reason: "preview_blocked" });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: false,
        isPreviewDeployment: true,
        allowInPreview: false,
        featureEnabled: false,
      }),
    ).toEqual({ allowed: false, reason: "preview_blocked" });
  });

  it("só permite operação em Preview quando explicitamente autorizada e o ambiente está apto", async () => {
    const { environment } = await loadConfig();

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: true,
        isPreviewDeployment: true,
        allowInPreview: true,
      }),
    ).toEqual({ allowed: true });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: false,
        isPreviewDeployment: true,
        allowInPreview: true,
      }),
    ).toEqual({ allowed: false, reason: "environment_not_ready" });
  });

  it("exige billingReady e featureEnabled fora de Preview", async () => {
    const { environment } = await loadConfig();

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: false,
        isPreviewDeployment: false,
        featureEnabled: false,
      }),
    ).toEqual({ allowed: false, reason: "environment_not_ready" });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: true,
        isPreviewDeployment: false,
        featureEnabled: false,
      }),
    ).toEqual({ allowed: false, reason: "feature_disabled" });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: true,
        isPreviewDeployment: false,
        featureEnabled: true,
      }),
    ).toEqual({ allowed: true });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: true,
        isPreviewDeployment: false,
      }),
    ).toEqual({ allowed: true });
  });
});

describe("Production", () => {
  it("com ambiente declarado, credenciais e flags fica apto; cron e ações liberados", async () => {
    const { config, environment } = await loadConfig({
      VERCEL_ENV: "production",
      MERCADOPAGO_ENV: "production",
      ...CREDS,
      ...FLAGS,
    });

    expect(config.IS_PREVIEW_DEPLOYMENT).toBe(false);
    expect(config.MERCADOPAGO_ENV).toBe("production");
    expect(config.MERCADOPAGO_SANDBOX).toBe(false);
    expect(config.MERCADOPAGO_BILLING_READY).toBe(true);
    expect(config.MERCADOPAGO_CARD_READY).toBe(true);
    expect(config.MERCADOPAGO_CHECKOUT_ENABLED).toBe(true);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBeNull();
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(true);
    expect(config.MP_CARD_ONEOFF_ENABLED).toBe(true);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(true);

    const cronGate = environment.evaluateProviderOperationGate({
      billingReady: config.MERCADOPAGO_BILLING_READY,
      isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
      allowInPreview: false,
      featureEnabled: config.MP_CARD_RECURRING_ENABLED || config.MP_PIX_ORDERS_ENABLED,
    });
    expect(cronGate).toEqual({ allowed: true });

    const actionGate = environment.evaluateProviderOperationGate({
      billingReady: config.MERCADOPAGO_BILLING_READY,
      isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
      allowInPreview: true,
    });
    expect(actionGate).toEqual({ allowed: true });
  });

  it("sem MERCADOPAGO_ENV declarado falha fechado e desliga as flags efetivas", async () => {
    const { config, environment } = await loadConfig({
      VERCEL_ENV: "production",
      ...CREDS,
      ...FLAGS,
    });

    expect(config.MERCADOPAGO_ENV).toBeNull();
    expect(config.MERCADOPAGO_BILLING_READY).toBe(false);
    expect(config.MERCADOPAGO_CARD_READY).toBe(false);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("missing_environment");
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(false);
    expect(config.MP_CARD_ONEOFF_ENABLED).toBe(false);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(false);
    // As flags pedidas continuam visíveis para diagnóstico, mas não valem.
    expect(config.MP_FEATURES_REQUESTED).toEqual({
      pixOrders: true,
      cardOneOff: true,
      cardRecurring: true,
    });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: true,
      }),
    ).toEqual({ allowed: false, reason: "environment_not_ready" });
  });

  it("com MERCADOPAGO_ENV inválido ou credencial faltando não opera", async () => {
    const invalid = await loadConfig({
      VERCEL_ENV: "production",
      MERCADOPAGO_ENV: "prod",
      ...CREDS,
      ...FLAGS,
    });
    expect(invalid.config.MERCADOPAGO_ENV).toBeNull();
    expect(invalid.config.MERCADOPAGO_BILLING_READY).toBe(false);
    expect(invalid.config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("invalid_environment");
    expect(invalid.config.MP_CARD_RECURRING_ENABLED).toBe(false);

    const missing = await loadConfig({
      VERCEL_ENV: "production",
      MERCADOPAGO_ENV: "production",
      MERCADOPAGO_ACCESS_TOKEN: "",
      MERCADOPAGO_WEBHOOK_SECRET: CREDS.MERCADOPAGO_WEBHOOK_SECRET,
      MERCADOPAGO_PUBLIC_KEY: CREDS.MERCADOPAGO_PUBLIC_KEY,
      ...FLAGS,
    });
    expect(missing.config.MERCADOPAGO_BILLING_READY).toBe(false);
    expect(missing.config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("missing_credentials");
    expect(missing.config.MP_PIX_ORDERS_ENABLED).toBe(false);
    expect(
      missing.environment.evaluateProviderOperationGate({
        billingReady: missing.config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: missing.config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: false,
      }),
    ).toEqual({ allowed: false, reason: "environment_not_ready" });
  });

  it("com credenciais válidas mas nenhuma flag ligada, o cron fica desativado", async () => {
    const { config, environment } = await loadConfig({
      VERCEL_ENV: "production",
      MERCADOPAGO_ENV: "production",
      ...CREDS,
    });

    expect(config.MERCADOPAGO_BILLING_READY).toBe(true);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("no_feature_enabled");
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(false);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(false);
    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: false,
        featureEnabled: config.MP_CARD_RECURRING_ENABLED || config.MP_PIX_ORDERS_ENABLED,
      }),
    ).toEqual({ allowed: false, reason: "feature_disabled" });
  });
});

describe("Preview", () => {
  it("com MERCADOPAGO_ENV=test e credenciais de teste: cron bloqueado, ações permitidas", async () => {
    const { config, environment } = await loadConfig({
      VERCEL_ENV: "preview",
      MERCADOPAGO_ENV: "test",
      ...CREDS,
      ...FLAGS,
      PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: "true",
    });

    expect(config.IS_PREVIEW_DEPLOYMENT).toBe(true);
    expect(config.MERCADOPAGO_ENV).toBe("test");
    expect(config.MERCADOPAGO_SANDBOX).toBe(true);
    expect(config.MERCADOPAGO_BILLING_READY).toBe(true);
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(true);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(true);
    expect(config.PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED).toBe(true);

    // Cron: allowInPreview=false → nunca concilia em Preview.
    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: false,
        featureEnabled: config.MP_CARD_RECURRING_ENABLED || config.MP_PIX_ORDERS_ENABLED,
      }),
    ).toEqual({ allowed: false, reason: "preview_blocked" });

    // Cancelar/sincronizar no Preview de teste continua permitido.
    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: true,
      }),
    ).toEqual({ allowed: true });
  });

  it("com MERCADOPAGO_ENV=production na Preview: ignora credenciais de produção", async () => {
    const { config, environment } = await loadConfig({
      VERCEL_ENV: "preview",
      MERCADOPAGO_ENV: "production",
      ...CREDS,
      ...FLAGS,
    });

    expect(config.IS_PREVIEW_DEPLOYMENT).toBe(true);
    expect(config.MERCADOPAGO_ENV).toBe("production");
    expect(config.MERCADOPAGO_SANDBOX).toBe(false);
    expect(config.MERCADOPAGO_BILLING_READY).toBe(false);
    expect(config.MERCADOPAGO_CARD_READY).toBe(false);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("preview_requires_test");
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(false);
    expect(config.MP_CARD_ONEOFF_ENABLED).toBe(false);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(false);

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: false,
        featureEnabled: config.MP_CARD_RECURRING_ENABLED || config.MP_PIX_ORDERS_ENABLED,
      }),
    ).toEqual({ allowed: false, reason: "preview_blocked" });

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: true,
      }),
    ).toEqual({ allowed: false, reason: "environment_not_ready" });
  });

  it("sem MERCADOPAGO_ENV na Preview também não opera (fail-closed)", async () => {
    const { config, environment } = await loadConfig({
      VERCEL_ENV: "preview",
      ...CREDS,
      ...FLAGS,
    });

    expect(config.IS_PREVIEW_DEPLOYMENT).toBe(true);
    expect(config.MERCADOPAGO_BILLING_READY).toBe(false);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("missing_environment");
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(false);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(false);
    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: true,
      }),
    ).toEqual({ allowed: false, reason: "environment_not_ready" });
  });

  it("simulador e override de acesso só ligam em Preview", async () => {
    const preview = await loadConfig({
      VERCEL_ENV: "preview",
      PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: "true",
      PREVIEW_ACCESS_OVERRIDE: "true",
    });
    expect(preview.config.PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED).toBe(true);
    expect(preview.config.PREVIEW_ACCESS_OVERRIDE).toBe(true);

    const production = await loadConfig({
      VERCEL_ENV: "production",
      PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED: "true",
      PREVIEW_ACCESS_OVERRIDE: "true",
    });
    expect(production.config.PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED).toBe(false);
    expect(production.config.PREVIEW_ACCESS_OVERRIDE).toBe(false);
  });
});

describe("Sandbox (local/desenvolvimento e Preview de teste)", () => {
  it("local com MERCADOPAGO_ENV=test e credenciais de teste opera normalmente", async () => {
    const { config, environment } = await loadConfig({
      MERCADOPAGO_ENV: "test",
      ...CREDS,
      ...FLAGS,
    });

    expect(config.IS_PREVIEW_DEPLOYMENT).toBe(false);
    expect(config.MERCADOPAGO_ENV).toBe("test");
    expect(config.MERCADOPAGO_SANDBOX).toBe(true);
    expect(config.MERCADOPAGO_BILLING_READY).toBe(true);
    expect(config.MERCADOPAGO_CARD_READY).toBe(true);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBeNull();
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(true);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(true);

    expect(
      environment.evaluateProviderOperationGate({
        billingReady: config.MERCADOPAGO_BILLING_READY,
        isPreviewDeployment: config.IS_PREVIEW_DEPLOYMENT,
        allowInPreview: false,
        featureEnabled: config.MP_CARD_RECURRING_ENABLED || config.MP_PIX_ORDERS_ENABLED,
      }),
    ).toEqual({ allowed: true });
  });

  it("sandbox não depende do prefixo da credencial (token fictício APP_USR funciona como teste declarado)", async () => {
    const { environment } = await loadConfig();
    const status = environment.evaluateMercadoPagoEnvironment({
      rawEnv: "test",
      accessToken: "APP_USR-token-ficticio",
      publicKey: "APP_USR-chave-ficticia",
      webhookSecret: "segredo-ficticio",
      featureRequested: true,
      isPreviewDeployment: false,
    });

    expect(status.environment).toBe("test");
    expect(status.billingReady).toBe(true);
    expect(status.issue).toBeNull();
  });

  it("sem Public Key o Pix continua apto e o cartão fica desligado", async () => {
    const { config } = await loadConfig({
      MERCADOPAGO_ENV: "test",
      MERCADOPAGO_ACCESS_TOKEN: CREDS.MERCADOPAGO_ACCESS_TOKEN,
      MERCADOPAGO_WEBHOOK_SECRET: CREDS.MERCADOPAGO_WEBHOOK_SECRET,
      ...FLAGS,
    });

    expect(config.MERCADOPAGO_BILLING_READY).toBe(true);
    expect(config.MERCADOPAGO_CARD_READY).toBe(false);
    expect(config.MERCADOPAGO_ENV_ISSUE_CODE).toBe("missing_public_key");
    expect(config.MP_PIX_ORDERS_ENABLED).toBe(true);
    expect(config.MP_CARD_ONEOFF_ENABLED).toBe(false);
    expect(config.MP_CARD_RECURRING_ENABLED).toBe(false);
  });
});
