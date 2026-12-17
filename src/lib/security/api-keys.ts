import { randomBytes } from "node:crypto";
import { hashToken } from "@/lib/auth/tokens";

/**
 * Geração e leitura de chaves de API pública (Etapa 8).
 * O token completo só existe no momento da criação; o banco guarda apenas o
 * hash SHA-256 e o prefixo para identificação na tela.
 */

export const API_KEY_PREFIX = "moc_live_";
export const API_KEY_PREFIX_LENGTH = 16;

export type GeneratedApiKey = {
  token: string;
  prefix: string;
  hash: string;
};

export function generateApiKeyToken(): GeneratedApiKey {
  const token = `${API_KEY_PREFIX}${randomBytes(24).toString("base64url")}`;
  return {
    token,
    prefix: token.slice(0, API_KEY_PREFIX_LENGTH),
    hash: hashToken(token),
  };
}

/** Extrai o token de `Authorization: Bearer <token>`, recusando formato inválido. */
export function extractBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  if (!token.startsWith(API_KEY_PREFIX)) return null;
  if (token.length < API_KEY_PREFIX.length + 16 || token.length > 200) return null;
  return token;
}
