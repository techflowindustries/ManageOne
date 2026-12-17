import "server-only";
import { db } from "@/lib/db";
import { parseCsv } from "@/lib/csv";
import { parseMoneyCents } from "@/lib/format";
import { customerSchema, productSchema } from "@/lib/validation/operations";
import type { ImportKind } from "@/lib/validation/platform";

/**
 * Importação CSV (Etapa 8).
 *
 * - Limites: 512 KB e 500 linhas de dados por arquivo.
 * - Nenhuma linha é sobrescrita: duplicidades (e-mail/telefone de cliente,
 *   código de produto) são ignoradas e contabilizadas em `skipped`.
 * - Cada linha é validada com os mesmos schemas das telas; erros são
 *   devolvidos com o número da linha (máximo de 50 detalhes).
 * - Todas as escritas usam o `companyId` e o `userId` recebidos da sessão.
 */

export const IMPORT_MAX_BYTES = 512 * 1024;
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_ERROR_LIMIT = 50;

export class ImportCsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportCsvError";
  }
}

export type ImportRowError = { line: number; message: string };

export type ImportResult = {
  imported: number;
  skipped: number;
  errors: ImportRowError[];
  truncatedErrors: boolean;
};

type ColumnMap = Record<string, number>;

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeHeader(value: string): string {
  return stripAccents(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function buildColumnMap(headerRow: string[], allowed: readonly string[], aliases: Record<string, string> = {}): ColumnMap {
  const map: ColumnMap = {};
  headerRow.forEach((raw, index) => {
    const original = raw.trim();
    if (!original) return;
    const normalized = normalizeHeader(original);
    const key = aliases[normalized] ?? normalized;
    if (!allowed.includes(key)) {
      throw new ImportCsvError(`Coluna desconhecida: "${original}".`);
    }
    if (map[key] !== undefined) {
      throw new ImportCsvError(`Coluna repetida: "${original}".`);
    }
    map[key] = index;
  });
  if (map.nome === undefined) {
    throw new ImportCsvError('A coluna obrigatória "Nome" não foi encontrada.');
  }
  return map;
}

function addError(result: ImportResult, line: number, message: string): void {
  if (result.errors.length < IMPORT_ERROR_LIMIT) {
    result.errors.push({ line, message });
  } else {
    result.truncatedErrors = true;
  }
}

const CUSTOMER_COLUMNS = ["nome", "telefone", "email", "optin"] as const;
const CUSTOMER_ALIASES: Record<string, string> = {
  email: "email",
  emailaddress: "email",
  marketingoptin: "optin",
  optin: "optin",
};

const PRODUCT_COLUMNS = [
  "nome",
  "codigo",
  "descricao",
  "estoqueminimo",
  "custo",
  "preco",
  "fornecedor",
  "quantidadeinicial",
] as const;
const PRODUCT_ALIASES: Record<string, string> = {
  codigo: "codigo",
  cod: "codigo",
  sku: "codigo",
  descricao: "descricao",
  estoqueminimo: "estoqueminimo",
  estoque: "estoqueminimo",
  custo: "custo",
  preco: "preco",
  fornecedor: "fornecedor",
  quantidadeinicial: "quantidadeinicial",
};

function cellValue(row: string[], map: ColumnMap, key: string): string {
  const index = map[key];
  if (index === undefined) return "";
  return (row[index] ?? "").trim();
}

async function importCustomers(
  companyId: string,
  dataRows: Array<{ line: number; row: string[] }>,
  map: ColumnMap,
  result: ImportResult,
): Promise<void> {
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();

  for (const { line, row } of dataRows) {
    const parsed = customerSchema.safeParse({
      name: cellValue(row, map, "nome"),
      phone: cellValue(row, map, "telefone"),
      email: cellValue(row, map, "email"),
    });
    if (!parsed.success) {
      addError(result, line, parsed.error.issues[0]?.message ?? "Dados inválidos.");
      continue;
    }

    const optRaw = stripAccents(cellValue(row, map, "optin")).toLowerCase();
    let marketingOptIn = false;
    if (optRaw !== "") {
      if (["sim", "s", "1", "true", "x"].includes(optRaw)) marketingOptIn = true;
      else if (["nao", "n", "0", "false"].includes(optRaw)) marketingOptIn = false;
      else {
        addError(result, line, "Opt-in inválido (use Sim ou Não).");
        continue;
      }
    }

    const preview = parsed.data;
    const email = preview.email || "";
    const phone = preview.phone || "";

    if ((email && seenEmails.has(email)) || (phone && seenPhones.has(phone))) {
      result.skipped += 1;
      continue;
    }
    const duplicateFilters: Array<{ email: string } | { phone: string }> = [];
    if (email) duplicateFilters.push({ email });
    if (phone) duplicateFilters.push({ phone });
    if (duplicateFilters.length > 0) {
      const existing = await db.customer.findFirst({
        where: { companyId, OR: duplicateFilters },
        select: { id: true },
      });
      if (existing) {
        result.skipped += 1;
        continue;
      }
    }

    try {
      await db.customer.create({
        data: {
          companyId,
          name: preview.name,
          phone: phone || null,
          email: email || null,
          marketingOptIn,
        },
      });
      if (email) seenEmails.add(email);
      if (phone) seenPhones.add(phone);
      result.imported += 1;
    } catch {
      addError(result, line, "Não foi possível salvar este cliente.");
    }
  }
}

async function importProducts(
  companyId: string,
  userId: string,
  dataRows: Array<{ line: number; row: string[] }>,
  map: ColumnMap,
  result: ImportResult,
): Promise<void> {
  const seenCodes = new Set<string>();

  for (const { line, row } of dataRows) {
    const minRaw = cellValue(row, map, "estoqueminimo");
    const parsed = productSchema.safeParse({
      name: cellValue(row, map, "nome"),
      code: cellValue(row, map, "codigo"),
      description: cellValue(row, map, "descricao"),
      minStock: minRaw === "" ? 0 : minRaw,
      cost: cellValue(row, map, "custo"),
      price: cellValue(row, map, "preco"),
      supplier: cellValue(row, map, "fornecedor"),
    });
    if (!parsed.success) {
      addError(result, line, parsed.error.issues[0]?.message ?? "Dados inválidos.");
      continue;
    }

    const costCents = parseMoneyCents(parsed.data.cost);
    if (costCents === null) {
      addError(result, line, "Custo inválido.");
      continue;
    }
    const priceCents = parseMoneyCents(parsed.data.price);
    if (priceCents === null) {
      addError(result, line, "Preço inválido.");
      continue;
    }

    const quantityRaw = cellValue(row, map, "quantidadeinicial");
    let initialQuantity = 0;
    if (quantityRaw !== "") {
      if (!/^\d{1,7}$/.test(quantityRaw) || Number(quantityRaw) > 1_000_000) {
        addError(result, line, "Quantidade inicial inválida (use um inteiro de 0 a 1.000.000).");
        continue;
      }
      initialQuantity = Number(quantityRaw);
    }

    const data = parsed.data;
    const code = data.code || "";
    if (code && seenCodes.has(code)) {
      result.skipped += 1;
      continue;
    }
    if (code) {
      const existing = await db.product.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        result.skipped += 1;
        continue;
      }
    }

    try {
      await db.$transaction(async (tx) => {
        const created = await tx.product.create({
          data: {
            companyId,
            name: data.name,
            code: code || null,
            description: data.description || null,
            minStock: data.minStock,
            costCents,
            priceCents,
            supplier: data.supplier || null,
            quantity: initialQuantity,
          },
        });
        if (initialQuantity > 0) {
          await tx.stockMovement.create({
            data: {
              companyId,
              productId: created.id,
              type: "ENTRADA",
              quantity: initialQuantity,
              previousQuantity: 0,
              newQuantity: initialQuantity,
              reason: "Saldo inicial importado via CSV",
              userId,
            },
          });
        }
      });
      if (code) seenCodes.add(code);
      result.imported += 1;
    } catch {
      addError(result, line, "Não foi possível salvar este produto.");
    }
  }
}

export async function importCsv(input: {
  companyId: string;
  userId: string;
  kind: ImportKind;
  content: string;
}): Promise<ImportResult> {
  const { companyId, userId, kind } = input;
  if (typeof input.content !== "string" || input.content.trim() === "") {
    throw new ImportCsvError("O arquivo CSV está vazio.");
  }

  let rows: string[][];
  try {
    rows = parseCsv(input.content).rows;
  } catch {
    throw new ImportCsvError("CSV inválido: verifique aspas e quebras de linha.");
  }

  const headerRow = rows[0];
  if (!headerRow || headerRow.every((cell) => cell.trim() === "")) {
    throw new ImportCsvError("O arquivo CSV não contém cabeçalho.");
  }

  const map =
    kind === "clientes"
      ? buildColumnMap(headerRow, CUSTOMER_COLUMNS, CUSTOMER_ALIASES)
      : buildColumnMap(headerRow, PRODUCT_COLUMNS, PRODUCT_ALIASES);

  const dataRows: Array<{ line: number; row: string[] }> = [];
  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row || row.every((cell) => cell.trim() === "")) continue;
    dataRows.push({ line: index + 1, row });
  }

  if (dataRows.length === 0) {
    throw new ImportCsvError("O arquivo não contém linhas de dados.");
  }
  if (dataRows.length > IMPORT_MAX_ROWS) {
    throw new ImportCsvError(`O arquivo excede o limite de ${IMPORT_MAX_ROWS} linhas por importação.`);
  }

  const result: ImportResult = {
    imported: 0,
    skipped: 0,
    errors: [],
    truncatedErrors: false,
  };

  if (kind === "clientes") {
    await importCustomers(companyId, dataRows, map, result);
  } else {
    await importProducts(companyId, userId, dataRows, map, result);
  }

  return result;
}
