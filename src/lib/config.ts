import { evaluateMercadoPagoEnvironment } from "@/lib/payments/environment";

export const APP_NAME = "ManageOne";
export const APP_TAGLINE = "Sua empresa sob controle. Em um só lugar.";
export const DEFAULT_TIMEZONE = "America/Sao_Paulo";
export const PLAN_NAME = "ManageOne Completo";
export const PLAN_PRICE_CENTS = 4990;
export const PLAN_PRICE_LABEL = "R$ 49,90";
export const PLAN_DESCRIPTION = "Todos os cinco módulos e a inteligência artificial incluídos.";

export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL?.trim() || "";
export const SUPPORT_WHATSAPP = process.env.SUPPORT_WHATSAPP?.trim() || "";

/**
 * Cobrança via Mercado Pago (Pix pela Orders API e cartão recorrente).
 *
 * Só fica ligada quando as credenciais existem, o ambiente foi declarado e a
 * flag do recurso está ligada. Sem isso, a tela de assinatura informa que o
 * pagamento está indisponível — o produto nunca "finge" uma cobrança que não
 * pode ser verificada nem arrisca cobrar em produção por engano.
 */
export const MERCADOPAGO_ACCESS_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || "";
export const MERCADOPAGO_WEBHOOK_SECRET = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || "";
export const MERCADOPAGO_PUBLIC_KEY = process.env.MERCADOPAGO_PUBLIC_KEY?.trim() || "";

/** Nome do provedor gravado em Payment.provider. */
export const PIX_PROVIDER = "mercadopago";

/**
 * Mercado Pago - fundação (Orders API + Assinaturas).
 *
 * O ambiente é **declarado**, nunca inferido. A documentação atual mostra que
 * a credencial de teste também começa com `APP_USR`, então o prefixo não serve
 * como prova de produção/teste. Sem `MERCADOPAGO_ENV` válido, a cobrança
 * automática fica desligada (fail-closed): melhor indisponível do que cobrar
 * de verdade em um ambiente que se acha de teste.
 */
function envFlag(name: string): boolean {
  return process.env[name]?.trim().toLowerCase() === "true";
}

const requestedFeatures = {
  pixOrders: envFlag("MERCADOPAGO_PIX_ORDERS_ENABLED"),
  cardOneOff: envFlag("MERCADOPAGO_CARD_ONEOFF_ENABLED"),
  cardRecurring: envFlag("MERCADOPAGO_CARD_RECURRING_ENABLED"),
};

/** `true` em Preview Deployment da Vercel (nunca em produção nem local). */
export const IS_PREVIEW_DEPLOYMENT =
  process.env.VERCEL_ENV?.trim().toLowerCase() === "preview";

/**
 * Liberação temporária para testes: só pode funcionar em Preview da Vercel.
 * Nunca altera status de assinatura nem registra pagamento.
 */
export const PREVIEW_ACCESS_OVERRIDE =
  IS_PREVIEW_DEPLOYMENT && envFlag("PREVIEW_ACCESS_OVERRIDE");

/** Simulador de assinatura sem provedor: permitido somente em Preview e com opt-in explícito. */
export const PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED =
  IS_PREVIEW_DEPLOYMENT && envFlag("PREVIEW_SUBSCRIPTION_SIMULATION_ENABLED");

const mpEnvironment = evaluateMercadoPagoEnvironment({
  rawEnv: process.env.MERCADOPAGO_ENV,
  accessToken: MERCADOPAGO_ACCESS_TOKEN,
  publicKey: MERCADOPAGO_PUBLIC_KEY,
  webhookSecret: MERCADOPAGO_WEBHOOK_SECRET,
  featureRequested:
    requestedFeatures.pixOrders || requestedFeatures.cardOneOff || requestedFeatures.cardRecurring,
  isPreviewDeployment: IS_PREVIEW_DEPLOYMENT,
});

/** "test" | "production" | null (ausente/inválido). Nunca inferido. */
export const MERCADOPAGO_ENV = mpEnvironment.environment;
/** Diagnóstico legível, sem credencial. `null` quando está tudo certo. */
export const MERCADOPAGO_ENV_ISSUE = mpEnvironment.issue;
export const MERCADOPAGO_ENV_ISSUE_CODE = mpEnvironment.issueCode;
/** Credenciais + ambiente declarado. */
export const MERCADOPAGO_BILLING_READY = mpEnvironment.billingReady;
/** Cobrança no cartão (exige Public Key para montar o CardForm). */
export const MERCADOPAGO_CARD_READY = mpEnvironment.cardReady;
/** `true` somente no sandbox. Usado para avisos de interface/diagnóstico. */
export const MERCADOPAGO_SANDBOX = MERCADOPAGO_ENV === "test";

export const MERCADOPAGO_API_BASE = (
  process.env.MERCADOPAGO_API_BASE?.trim() || "https://api.mercadopago.com"
).replace(/\/$/, "");

/** Timeout das chamadas ao provedor. Entre 3s e 25s (o webhook precisa responder em 22s). */
const parsedMpTimeout = Number(process.env.MERCADOPAGO_TIMEOUT_MS);
export const MERCADOPAGO_TIMEOUT_MS =
  Number.isFinite(parsedMpTimeout) && parsedMpTimeout >= 3_000 && parsedMpTimeout <= 25_000 ? parsedMpTimeout : 12_000;

/** Caminho do webhook unificado desta integração. */
export const MERCADOPAGO_WEBHOOK_PATH = "/api/webhooks/mercadopago";

/**
 * Flags por recurso. Todas nascem desligadas: o código está pronto, mas
 * nenhuma cobrança real acontece até a migração ser aplicada e a flag do
 * recurso ser ligada explicitamente no ambiente.
 *
 * O valor efetivo é `flag solicitada` **e** `ambiente apto` — o sandbox nunca
 * "vaza" para produção por esquecimento de uma variável.
 */
export const MP_PIX_ORDERS_ENABLED = requestedFeatures.pixOrders && mpEnvironment.billingReady;
export const MP_CARD_ONEOFF_ENABLED = requestedFeatures.cardOneOff && mpEnvironment.cardReady;
export const MP_CARD_RECURRING_ENABLED = requestedFeatures.cardRecurring && mpEnvironment.cardReady;

/** Flags como foram pedidas no ambiente (para diagnóstico). */
export const MP_FEATURES_REQUESTED = {
  pixOrders: requestedFeatures.pixOrders,
  cardOneOff: requestedFeatures.cardOneOff,
  cardRecurring: requestedFeatures.cardRecurring,
} as const;

/**
 * Envia `notification_url` na criação da preapproval.
 *
 * A referência do `POST /preapproval` não lista o campo, mas a documentação de
 * notificações diz que Assinaturas não usam a configuração do painel e que o
 * aviso deve ser configurado na criação. É uma contradição do provedor: deixe
 * `false` até o sandbox provar que os eventos chegam; se o painel não aceitar
 * os tópicos de Assinaturas, ligue a flag e valide os eventos.
 */
export const MP_PREAPPROVAL_NOTIFICATION_URL_ENABLED = envFlag(
  "MERCADOPAGO_PREAPPROVAL_NOTIFICATION_URL",
);

/** Checkout novo disponível: ambiente válido + credenciais + um recurso ligado. */
export const MERCADOPAGO_CHECKOUT_ENABLED = mpEnvironment.checkoutEnabled;

/**
 * Tolerância de acesso após o vencimento, em dias. Zero mantém o bloqueio no
 * vencimento (comportamento histórico). A cobrança recorrente usa 3–5 dias para
 * o provedor tentar de novo sem cortar o cliente no primeiro erro.
 */
const parsedGraceDays = Number(process.env.SUBSCRIPTION_GRACE_DAYS);
export const SUBSCRIPTION_GRACE_DAYS =
  Number.isFinite(parsedGraceDays) && parsedGraceDays >= 0 && parsedGraceDays <= 30
    ? Math.floor(parsedGraceDays)
    : 0;

/** Segredo das rotinas agendadas (`/api/cron/payments`). Sem ele, a rota fica fechada. */
export const CRON_SECRET = process.env.CRON_SECRET?.trim() || "";

/**
 * Dados públicos do responsável/encarregado (LGPD) e canal de contato.
 * Têm padrão com os dados fornecidos pela responsável; podem ser
 * sobrescritos por variável de ambiente sem alterar o código.
 */
export const LEGAL_DPO_NAME =
  process.env.LEGAL_DPO_NAME?.trim() || "Maria Madalena Barbosa Cabral de Lima";
export const LEGAL_CONTACT_EMAIL =
  process.env.LEGAL_CONTACT_EMAIL?.trim() || "manageone.servicess@gmail.com";

export const LEGAL = {
  companyName: process.env.LEGAL_COMPANY_NAME?.trim() || "",
  cnpj: process.env.LEGAL_CNPJ?.trim() || "",
  address: process.env.LEGAL_ADDRESS?.trim() || "",
  dpoName: LEGAL_DPO_NAME,
  dpoEmail: process.env.LEGAL_DPO_EMAIL?.trim() || LEGAL_CONTACT_EMAIL,
};

const aiApiKeyConfigured = Boolean(process.env.AI_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim());
export const AI_BASE_URL =
  process.env.AI_BASE_URL?.trim() ||
  process.env.GROQ_BASE_URL?.trim() ||
  (process.env.GROQ_API_KEY?.trim() ? "https://api.groq.com/openai/v1" : "");
export const AI_MODEL =
  process.env.AI_MODEL?.trim() ||
  process.env.GROQ_MODEL?.trim() ||
  (process.env.GROQ_API_KEY?.trim() ? "llama-3.3-70b-versatile" : "");
export const AI_CONFIGURED = Boolean(aiApiKeyConfigured && AI_BASE_URL && AI_MODEL);

/** Tempo máximo de espera da IA, em ms. Aceita apenas valores plausíveis. */
const parsedAiTimeout = Number(process.env.GROQ_TIMEOUT_MS || process.env.AI_TIMEOUT_MS);
export const AI_TIMEOUT_MS =
  Number.isFinite(parsedAiTimeout) && parsedAiTimeout >= 5_000 && parsedAiTimeout <= 120_000 ? parsedAiTimeout : 45_000;
export const AI_MONTHLY_DEFAULT_LIMIT = 100;

/**
 * URL pública da aplicação.
 * Ordem: APP_URL explícita → domínio informado pela Vercel → domínio do deploy
 * atual → localhost. Sem esse fallback, robots.txt, sitemap.xml e metadados
 * saem apontando para localhost em produção.
 */
function resolveAppUrl(): string {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");

  const fromVercel =
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || process.env.VERCEL_URL?.trim();
  if (fromVercel) {
    return `https://${fromVercel.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  }

  return "http://localhost:3000";
}

export const APP_URL = resolveAppUrl();

/** URL pública do webhook da integração (Orders + Assinaturas). */
export const MERCADOPAGO_WEBHOOK_URL = `${APP_URL}${MERCADOPAGO_WEBHOOK_PATH}`;

/** true quando a aplicação está rodando na Vercel (build ou runtime). */
export const IS_VERCEL = Boolean(process.env.VERCEL);

export const SESSION_COOKIE = "manageone_session";
export const SESSION_TTL_DAYS = 30;
