import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { resolveWhatsAppRuntimeConfig } from "./config";

/**
 * Access token da WhatsApp Cloud API: AES-256-GCM com AAD = phoneNumberId.
 * O ciphertext só descriptografa junto com o Phone Number ID da conta; copiar o
 * valor para outra empresa/linha não restaura o token. Nunca é persistido em
 * texto puro nem devolvido para a interface.
 */
const AAD_PREFIX = "wa1.";

function getKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = resolveWhatsAppRuntimeConfig(env).tokenEncryptionKey;
  if (!raw) throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY ausente");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY deve representar 32 bytes em Base64");
  return key;
}

export function encryptWhatsAppToken(plainText: string, aad: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!plainText) throw new Error("Token do WhatsApp vazio");
  if (!aad) throw new Error("Phone Number ID obrigatório para cifrar o token");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(env), iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, encrypted]).toString("base64");
  return `${AAD_PREFIX}${packed}`;
}

export function decryptWhatsAppToken(payload: string, aad: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!aad) throw new Error("Phone Number ID obrigatório para decifrar o token");
  if (!payload.startsWith(AAD_PREFIX)) throw new Error("Token do WhatsApp cifrado inválido");
  const packed = Buffer.from(payload.slice(AAD_PREFIX.length), "base64");
  if (packed.length < 29) throw new Error("Token do WhatsApp cifrado inválido");
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const encrypted = packed.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", getKey(env), iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

const VERIFY_TOKEN_PEPPER_LABEL = "whatsapp-verify-token-pepper:v2";

/**
 * Chave derivada do segredo de ambiente para o HMAC do verify token. Usa
 * `WHATSAPP_TOKEN_ENCRYPTION_KEY` (já obrigatória para gravar contas) com
 * separação de domínio, sem novo segredo. Sem chave válida, lança erro
 * (fail-closed): nenhum verify token novo é gravado com hash sem pepper.
 */
function verifyTokenPepperKey(env: NodeJS.ProcessEnv): Buffer {
  return createHmac("sha256", getKey(env)).update(VERIFY_TOKEN_PEPPER_LABEL, "utf8").digest();
}

/**
 * O verify token escolhido pela empresa é gravado apenas como HMAC-SHA256
 * com pepper derivado do ambiente (protege contra dicionário se o hash vazar).
 */
export function hashWhatsAppVerifyToken(token: string, env: NodeJS.ProcessEnv = process.env): string {
  return createHmac("sha256", verifyTokenPepperKey(env)).update(token, "utf8").digest("hex");
}

/**
 * Hash legado (SHA-256 sem pepper) usado somente para localizar contas
 * cadastradas antes da migração para HMAC. Ao casar, o hash é atualizado
 * para o formato com pepper. Não deve ser usado para gravar novos tokens.
 */
export function legacyHashWhatsAppVerifyToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Compara dois hashes em tempo constante (evita distinguir por tempo de resposta). */
export function safeEqualHex(left: string, right: string): boolean {
  if (!left || !right) return false;
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
