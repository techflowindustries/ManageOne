/**
 * Parâmetros de listagem: teto de página (evita `skip` acima do Int do
 * PostgreSQL e varreduras profundas) e limite de tamanho da busca.
 */
export const MAX_PAGE = 10_000;
export const MAX_SEARCH_LENGTH = 100;

export function parsePage(value: string | undefined, maxPage = MAX_PAGE): number {
  const parsed = Math.floor(Number(value ?? 1));
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, maxPage);
}

export function sanitizeSearch(value: string | undefined): string {
  return (value ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
}
