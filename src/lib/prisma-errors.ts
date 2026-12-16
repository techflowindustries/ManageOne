/**
 * Verdadeiro quando o erro é uma violação de restrição única do Prisma
 * (P2002). Útil para transformar corridas de cadastro em erro de campo em vez
 * de erro 500.
 */
export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return (error as { code?: unknown }).code === "P2002";
}
