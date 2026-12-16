import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Tokens novos usam AES-256-GCM com AAD (o e-mail da caixa): o ciphertext só
 * descriptografa na linha daquele e-mail, então copiar o valor para outra linha
 * de GmailMailbox não restaura o token. Tokens legados (sem prefixo) continuam
 * sendo lidos até a próxima reconexão.
 */
const AAD_PREFIX = "v2.";

function getKey(): Buffer {
  const raw = process.env.GMAIL_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("GMAIL_TOKEN_ENCRYPTION_KEY ausente");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("GMAIL_TOKEN_ENCRYPTION_KEY deve representar 32 bytes em Base64");
  return key;
}

/**
 * AES-256-GCM: o refresh token nunca é persistido em texto puro.
 * Quando `aad` (e-mail da caixa) é informado, ele é autenticado junto com o
 * ciphertext e deixa de ser opcional na decifragem.
 */
export function encryptGmailToken(plainText: string, aad?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, encrypted]).toString("base64");
  return aad ? `${AAD_PREFIX}${packed}` : packed;
}

export function decryptGmailToken(payload: string, aad?: string): string {
  const hasAad = payload.startsWith(AAD_PREFIX);
  const packed = Buffer.from(hasAad ? payload.slice(AAD_PREFIX.length) : payload, "base64");
  if (packed.length < 29) throw new Error("Token Gmail cifrado inválido");
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const encrypted = packed.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
  if (hasAad) {
    if (!aad) throw new Error("Token Gmail cifrado exige o e-mail da caixa");
    decipher.setAAD(Buffer.from(aad, "utf8"));
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
