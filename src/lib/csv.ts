/**
 * Helpers de CSV (sem banco) usados pelas exportações de relatórios.
 * Formato: separador ";" (padrão pt-BR no Excel), campos sempre entre aspas,
 * aspas internas duplicadas e conteúdo vindo do usuário escapado.
 */

export const STATUS_LABEL: Record<string, string> = {
  AGENDADO: "Agendado",
  CONFIRMADO: "Confirmado",
  CONCLUIDO: "Concluído",
  CANCELADO: "Cancelado",
  NAO_COMPARECEU: "Não compareceu",
  RASCUNHO: "Rascunho",
  ENVIADO: "Enviado",
  AGUARDANDO: "Aguardando",
  APROVADO: "Aprovado",
  RECUSADO: "Recusado",
  EXPIRADO: "Expirado",
  ABERTA: "Aberta",
  EM_ANDAMENTO: "Em andamento",
  CONCLUIDA: "Concluída",
  CANCELADA: "Cancelada",
  ENTRADA: "Entrada",
  SAIDA: "Saída",
  AJUSTE: "Ajuste",
};

/** Escapa um campo para CSV com aspas. Uma fórmula iniciada por = + - @ é neutralizada. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Centavos -> "1234,56" (sem símbolo, como o Excel espera). */
export function csvMoney(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

/** Data/hora em America/Sao_Paulo, formato dd/mm/aaaa hh:mm. */
export function csvDateTime(value: Date | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

/** Monta uma linha já com quebras e separador. */
export function csvLine(cells: unknown[]): string {
  return cells.map(csvCell).join(";");
}
