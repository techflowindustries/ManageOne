import "server-only";

export const WHATSAPP_GRAPH_DEFAULT_VERSION = "v21.0";

export type WhatsAppRuntimeConfig = {
  /** App Secret da Meta usado para validar `x-hub-signature-256`. Vazio = webhook desligado. */
  appSecret: string;
  /** Chave AES-256 (32 bytes em Base64) para cifrar o access token da conta. */
  tokenEncryptionKey: string;
  graphVersion: string;
};

const GRAPH_VERSION_PATTERN = /^v\d+\.\d{1,2}$/;

/**
 * Configuração lida do ambiente a cada chamada (fail-closed): sem App Secret
 * o webhook recusa tudo e sem chave de criptografia nenhum token é gravado.
 */
export function resolveWhatsAppRuntimeConfig(env: NodeJS.ProcessEnv = process.env): WhatsAppRuntimeConfig {
  const rawVersion = env.WHATSAPP_GRAPH_VERSION?.trim() ?? "";
  return {
    appSecret: env.WHATSAPP_APP_SECRET?.trim() ?? "",
    tokenEncryptionKey: env.WHATSAPP_TOKEN_ENCRYPTION_KEY?.trim() ?? "",
    graphVersion: GRAPH_VERSION_PATTERN.test(rawVersion) ? rawVersion : WHATSAPP_GRAPH_DEFAULT_VERSION,
  };
}

export function isWhatsAppWebhookConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveWhatsAppRuntimeConfig(env).appSecret.length > 0;
}

export function isWhatsAppEncryptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = resolveWhatsAppRuntimeConfig(env).tokenEncryptionKey;
  if (!raw) return false;
  try {
    return Buffer.from(raw, "base64").length === 32;
  } catch {
    return false;
  }
}
