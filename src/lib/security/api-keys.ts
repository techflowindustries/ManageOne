import { randomBytes } from "node:crypto";
import { hashPassword } from "@/lib/auth/password";

/**
 * Geração e leitura de chaves de API pública (Etapa 8).
 * O token completo só existe no momento da criação; o banco guarda apenas o
 * prefixo (para localizar candidatos) e o hash lento scrypt do token.
 */

export const API_KEY_PREFIX = "moc_live_";
/** Prefixo persistido para novas chaves: 9 fixos + 15 aleatórios (~90 bits). */
export const API_KEY_PREFIX_LENGTH = 24;
/** Prefixo persistido pelas chaves emitidas antes da ampliação (9 + 7). */
export const LEGACY_API_KEY_PREFIX_LENGTH = 16;

/**
 * Prefixos usados para localizar a chave no banco (indexado). Inclui o formato
 * legado para que chaves já emitidas continuem autenticando sem migração.
 */
export function apiKeyPrefixCandidates(token: string): string[] {
  const prefixes: string[] = [];
  if (token.length >= API_KEY_PREFIX_LENGTH) {
    prefixes.push(token.slice(0, API_KEY_PREFIX_LENGTH));
  }
  if (token.length >= LEGACY_API_KEY_PREFIX_LENGTH) {
    prefixes.push(token.slice(0, LEGACY_API_KEY_PREFIX_LENGTH));
  }
  return Array.from(new Set(prefixes));
}

export type GeneratedApiKey = {
  token: string;
  prefix: string;
  hash: string;
};

export async function generateApiKeyToken(): Promise<GeneratedApiKey> {
  const token = `${API_KEY_PREFIX}${randomBytes(24).toString("base64url")}`;
  return {
    token,
    prefix: token.slice(0, API_KEY_PREFIX_LENGTH),
    hash: await hashPassword(token),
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
