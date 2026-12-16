/**
 * Separação entre sandbox e produção do Mercado Pago.
 *
 * Sem banco, sem rede e sem "server-only": a configuração, o diagnóstico e os
 * testes usam exatamente a mesma decisão.
 *
 * Por que o prefixo da credencial não basta:
 * a documentação atual do Mercado Pago diz que o Access Token de teste também
 * começa com `APP_USR` (a conta de teste é uma conta vendedora real). Ou seja,
 * `APP_USR-...` não prova que a credencial é de produção. O que separa os dois
 * ambientes é a declaração explícita `MERCADOPAGO_ENV` + a credencial copiada
 * do seletor "Teste" ou "Produção" do painel.
 *
 * Regra de ouro: **nunca inferir**. Sem `MERCADOPAGO_ENV` válido, nenhuma
 * cobrança automática roda — evita que uma credencial de produção seja usada
 * por engano em um ambiente que se acha de teste.
 */

export const MERCADOPAGO_ENVIRONMENTS = ["test", "production"] as const;
export type MercadoPagoEnvironment = (typeof MERCADOPAGO_ENVIRONMENTS)[number];

export type MercadoPagoEnvironmentInput = {
  /** Valor bruto de `MERCADOPAGO_ENV` (pode ser vazio, com espaços ou typo). */
  rawEnv: string | null | undefined;
  accessToken: string;
  publicKey: string;
  webhookSecret: string;
  /** Pelo menos uma flag de recurso pedida (`..._ENABLED=true`). */
  featureRequested: boolean;
  /**
   * `true` quando roda em uma Preview Deployment da Vercel.
   * Preview nunca usa credencial declarada como de produção: mesmo que a
   * variável de produção esteja no escopo "All Environments" por engano, a
   * cobrança automática fica desligada na Preview.
   */
  isPreviewDeployment?: boolean;
};

export type MercadoPagoEnvironmentIssue =
  | "missing_credentials"
  | "missing_webhook_secret"
  | "missing_public_key"
  | "invalid_environment"
  | "missing_environment"
  | "preview_requires_test"
  | "no_feature_enabled";

export type MercadoPagoEnvironmentStatus = {
  /** Ambiente declarado; `null` quando ausente ou inválido. Nunca inferido. */
  environment: MercadoPagoEnvironment | null;
  /** `true` quando o valor foi preenchido mas não é "test" nem "production". */
  invalidEnvironment: boolean;
  /** Token e secret presentes. */
  credentialsPresent: boolean;
  /** Ambiente válido + credenciais: cobrança automática pode existir. */
  billingReady: boolean;
  /** `billingReady` + Public Key: o CardForm pode montar. */
  cardReady: boolean;
  /** `billingReady` + alguma flag de recurso ligada. */
  checkoutEnabled: boolean;
  /** Motivo legível (sem segredo) para o diagnóstico humano. */
  issue: string | null;
  issueCode: MercadoPagoEnvironmentIssue | null;
};

function normalize(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

export function parseMercadoPagoEnvironment(raw: string | null | undefined): {
  environment: MercadoPagoEnvironment | null;
  invalid: boolean;
} {
  const value = normalize(raw);
  if (!value) return { environment: null, invalid: false };
  if ((MERCADOPAGO_ENVIRONMENTS as readonly string[]).includes(value)) {
    return { environment: value as MercadoPagoEnvironment, invalid: false };
  }
  return { environment: null, invalid: true };
}

export function evaluateMercadoPagoEnvironment(
  input: MercadoPagoEnvironmentInput,
): MercadoPagoEnvironmentStatus {
  const parsed = parseMercadoPagoEnvironment(input.rawEnv);

  const accessToken = input.accessToken.trim();
  const publicKey = input.publicKey.trim();
  const webhookSecret = input.webhookSecret.trim();

  const credentialsPresent = Boolean(accessToken && webhookSecret);
  const previewUsesProduction =
    Boolean(input.isPreviewDeployment) && parsed.environment === "production";
  const billingReady =
    credentialsPresent && parsed.environment !== null && !previewUsesProduction;
  const cardReady = billingReady && Boolean(publicKey);
  const checkoutEnabled = billingReady && input.featureRequested;

  let issueCode: MercadoPagoEnvironmentIssue | null = null;
  let issue: string | null = null;

  if (parsed.invalid) {
    issueCode = "invalid_environment";
    issue =
      'MERCADOPAGO_ENV deve ser exatamente "test" ou "production". Enquanto o valor for inválido, nenhuma cobrança automática é executada.';
  } else if (!accessToken || !webhookSecret) {
    issueCode = "missing_credentials";
    issue =
      "MERCADOPAGO_ACCESS_TOKEN e MERCADOPAGO_WEBHOOK_SECRET precisam estar definidos. Sem eles a cobrança automática fica desligada.";
  } else if (parsed.environment === null) {
    issueCode = "missing_environment";
    issue =
      'MERCADOPAGO_ENV não foi declarado. Defina "test" (sandbox) ou "production" — o ambiente nunca é inferido pelas credenciais.';
  } else if (previewUsesProduction) {
    issueCode = "preview_requires_test";
    issue =
      'Esta é uma Preview Deployment: use MERCADOPAGO_ENV="test" e credenciais de teste. Credenciais de produção são ignoradas fora da produção.';
  } else if (!publicKey) {
    issueCode = "missing_public_key";
    issue = "MERCADOPAGO_PUBLIC_KEY ausente: o cartão fica indisponível (Pix continua funcionando).";
  } else if (!input.featureRequested) {
    issueCode = "no_feature_enabled";
    issue = "Nenhum recurso de cobrança está ligado pelas flags.";
  }

  return {
    environment: parsed.environment,
    invalidEnvironment: parsed.invalid,
    credentialsPresent,
    billingReady,
    cardReady,
    checkoutEnabled,
    issue,
    issueCode,
  };
}

/** Rótulo curto para painel/diagnóstico. Nunca inclui credencial. */
export function describeMercadoPagoEnvironment(status: MercadoPagoEnvironmentStatus): string {
  if (status.invalidEnvironment) return "configuração inválida";
  if (!status.environment) return "não declarado";
  return status.environment === "test" ? "sandbox (teste)" : "produção";
}

export type ProviderOperationBlockReason =
  | "preview_blocked"
  | "environment_not_ready"
  | "feature_disabled";

export type ProviderOperationGateInput = {
  /** Ambiente declarado + credenciais + (não é Preview com credencial de produção). */
  billingReady: boolean;
  isPreviewDeployment: boolean;
  /**
   * Preview de teste pode cancelar/sincronizar uma assinatura real do sandbox;
   * o cron de conciliação nunca roda em Preview (`false`/omitido).
   */
  allowInPreview?: boolean;
  /** Quando informado, exige que a flag efetiva do recurso esteja ligada. */
  featureEnabled?: boolean;
};

export type ProviderOperationGateResult =
  | { allowed: true }
  | { allowed: false; reason: ProviderOperationBlockReason };

/**
 * Portão único para operações que consultam ou alteram o provedor fora do
 * checkout (cancelar, sincronizar, conciliar/cron).
 *
 * - Preview com credencial de produção já chega aqui com `billingReady=false`
 *   (`preview_requires_test`); o cron ainda é bloqueado em qualquer Preview.
 * - Sem `billingReady` (ambiente ausente/inválido ou credencial faltando),
 *   nenhuma chamada ao provedor deve acontecer.
 * - `featureEnabled=false` desliga a rotina daquele recurso.
 */
export function evaluateProviderOperationGate(
  input: ProviderOperationGateInput,
): ProviderOperationGateResult {
  if (input.isPreviewDeployment && !input.allowInPreview) {
    return { allowed: false, reason: "preview_blocked" };
  }
  if (!input.billingReady) {
    return { allowed: false, reason: "environment_not_ready" };
  }
  if (input.featureEnabled === false) {
    return { allowed: false, reason: "feature_disabled" };
  }
  return { allowed: true };
}
