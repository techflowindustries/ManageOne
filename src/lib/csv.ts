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

/**
 * Detecta o separador da primeira linha (`;` ou `,`). O padrão é `;`, usado
 * pelas exportações da plataforma e pelo Excel em pt-BR.
 */
export function detectCsvDelimiter(input: string): ";" | "," {
  const firstLine = input.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;
  for (let index = 0; index < firstLine.length; index += 1) {
    const char = firstLine[index];
    if (char === '"') {
      if (inQuotes && firstLine[index + 1] === '"') {
        index += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (char === ";") semicolons += 1;
    else if (char === ",") commas += 1;
  }
  return commas > semicolons ? "," : ";";
}

/**
 * Parser CSV sem dependências: aceita BOM, CRLF, campos entre aspas com aspas
 * duplicadas e quebras de linha internas. Devolve todas as linhas, inclusive
 * vazias (o consumidor decide o que ignorar e mantém a numeração).
 */
export function parseCsv(input: string): { rows: string[][]; delimiter: ";" | "," } {
  const text = input.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = "";
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }

  if (inQuotes) {
    throw new Error("CSV inválido: aspas não fechadas.");
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, delimiter };
}
