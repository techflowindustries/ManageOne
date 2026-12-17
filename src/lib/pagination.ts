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

/**
 * Monta o href de paginação preservando os demais filtros. `pageParam` permite
 * mais de uma listagem paginada na mesma rota (ex.: `page` e `linksPage`).
 * Página 1 não é escrita na URL para manter endereços limpos.
 */
export function buildPaginationHref(
  basePath: string,
  params: Record<string, string | undefined>,
  page: number,
  pageParam = "page",
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && key !== pageParam) search.set(key, value);
  }
  if (page > 1) search.set(pageParam, String(page));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}
