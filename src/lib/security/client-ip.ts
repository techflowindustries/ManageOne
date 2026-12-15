import { isIP } from "node:net";

/**
 * Resolve o IP do cliente usado como chave de rate limiting.
 *
 * Por que isso existe: fora da Vercel, os cabeçalhos `x-real-ip` e
 * `x-forwarded-for` chegam do próprio cliente. Confiar neles sempre permitia
 * trocar o valor a cada requisição e zerar todos os limites por IP.
 *
 * Regra:
 * - na Vercel (`VERCEL=1`), `x-real-ip` é definido pela infraestrutura e é a
 *   fonte confiável; o último item de `x-forwarded-for` é apenas fallback;
 * - em instalação própria, só confia nos cabeçalhos quando o operador declara
 *   que há um proxy confiável à frente (`TRUST_PROXY=1`);
 * - fora disso, devolve `"local"` (bucket compartilhado);
 * - o valor só é aceito se for um IP válido (IPv4 ou IPv6), o que também evita
 *   crescimento ilimitado da tabela RateLimit com strings arbitrárias.
 *
 * Módulo puro (sem cookies/Next), para ser testado isoladamente.
 */
export type ClientIpInput = {
  vercel: boolean;
  trustProxy: boolean;
  realIp?: string | null;
  forwardedFor?: string | null;
};

export function resolveClientIp(input: ClientIpInput): string {
  if (!input.vercel && !input.trustProxy) return "local";

  const realIp = input.realIp?.trim();
  if (realIp && isIP(realIp) !== 0) return realIp.slice(0, 100);

  const chain = (input.forwardedFor ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  // Em Vercel, x-real-ip é a única fonte confiável; o fallback percorre a
  // cadeia de trás para frente (o último salto é o mais próximo do proxy).
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    if (isIP(chain[index]) !== 0) return chain[index].slice(0, 100);
  }
  return "local";
}
