/** Converte issues do Zod em erros por campo para os formulários. */
export function toFieldErrors(
  issues: { path: (string | number | symbol)[]; message: string }[],
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fieldErrors;
}
