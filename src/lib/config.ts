export const APP_NAME = "ManageOne";
export const APP_TAGLINE = "Sua empresa sob controle. Em um só lugar.";
export const DEFAULT_TIMEZONE = "America/Sao_Paulo";
export const PLAN_NAME = "ManageOne Completo";
export const PLAN_PRICE_CENTS = 4990;
export const PLAN_PRICE_LABEL = "R$ 49,90";
export const PLAN_DESCRIPTION = "Todos os cinco módulos e a inteligência artificial incluídos.";

/**
 * Código Pix estático do plano único (R$ 49,90), fornecido pelo proprietário.
 * O valor está no campo 54 do próprio código; não altere para outro valor.
 */
export const PIX_CODE =
  "00020101021126580014br.gov.bcb.pix0136ca550ac0-aa49-438a-9f0a-1e694a2d8f87520400005303986540549.905802BR5917EDUARDO C DE LIMA6006ITAJAI62070503***6304CCAF";

/** Caminho da imagem ORIGINAL do QR Code. O arquivo deve ser fornecido pelo proprietário. */
export const PIX_QR_PATH = "/pix/pix-manageone.png";
export const PIX_RECEIVER_NAME = "EDUARDO C DE LIMA";

export const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL?.trim() || "";
export const SUPPORT_WHATSAPP = process.env.SUPPORT_WHATSAPP?.trim() || "";

/**
 * Cobrança Pix automática (Mercado Pago).
 *
 * Só fica ligada quando as duas credenciais existem. Sem elas, a tela de
 * assinatura continua mostrando o QR estático e a confirmação manual — o
 * produto nunca "finge" uma cobrança automática que não pode ser verificada.
 */
export const MERCADOPAGO_ACCESS_TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || "";
export const MERCADOPAGO_WEBHOOK_SECRET = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || "";
export const PIX_AUTOMATIC_ENABLED = Boolean(MERCADOPAGO_ACCESS_TOKEN && MERCADOPAGO_WEBHOOK_SECRET);

/** Nome do provedor gravado em Payment.provider. */
export const PIX_PROVIDER = "mercadopago";

export const LEGAL = {
  companyName: process.env.LEGAL_COMPANY_NAME?.trim() || "",
  cnpj: process.env.LEGAL_CNPJ?.trim() || "",
  address: process.env.LEGAL_ADDRESS?.trim() || "",
  dpoEmail: process.env.LEGAL_DPO_EMAIL?.trim() || "",
};

export const AI_CONFIGURED = Boolean(process.env.AI_API_KEY && process.env.AI_BASE_URL && process.env.AI_MODEL);
export const AI_MODEL = process.env.AI_MODEL || "";
export const AI_BASE_URL = process.env.AI_BASE_URL || "";

/** Tempo máximo de espera da IA, em ms. Aceita apenas valores plausíveis. */
const parsedAiTimeout = Number(process.env.AI_TIMEOUT_MS);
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

/** URL pública que o provedor chama depois do pagamento. */
export const PIX_WEBHOOK_URL = `${APP_URL}/api/pix/webhook`;

/** true quando a aplicação está rodando na Vercel (build ou runtime). */
export const IS_VERCEL = Boolean(process.env.VERCEL);

export const SESSION_COOKIE = "manageone_session";
export const SESSION_TTL_DAYS = 30;
