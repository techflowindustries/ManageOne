"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { IMPORT_MAX_BYTES, ImportCsvError, importCsv } from "@/lib/services/import";
import { importKindSchema } from "@/lib/validation/platform";
import type { ActionState } from "@/lib/action-state";

// Defesa em profundidade: além da extensão e do conteúdo interpretado como
// texto (CSV não tem assinatura binária), recusa tipos MIME claramente alheios.
// Navegadores variam entre text/csv, text/plain, vnd.ms-excel e vazio.
const ALLOWED_CSV_CONTENT_TYPES = new Set([
  "text/csv",
  "application/csv",
  "text/plain",
  "application/vnd.ms-excel",
  "application/octet-stream",
  "",
]);

function normalizeContentType(type: string | undefined): string {
  return (type ?? "").split(";")[0]!.trim().toLowerCase();
}

export async function importCsvAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const kindParsed = importKindSchema.safeParse(String(formData.get("kind") ?? ""));
  if (!kindParsed.success) return { error: "Selecione o tipo de importação." };
  const kind = kindParsed.data;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Selecione um arquivo CSV com conteúdo." };
  }
  if (file.size > IMPORT_MAX_BYTES) {
    return { error: "Arquivo maior que 512 KB. Divida os dados em partes menores." };
  }
  if (!file.name.toLowerCase().endsWith(".csv")) {
    return { error: "Envie um arquivo com extensão .csv." };
  }
  if (!ALLOWED_CSV_CONTENT_TYPES.has(normalizeContentType(file.type))) {
    return { error: "Tipo de arquivo não permitido. Envie um arquivo CSV (text/csv)." };
  }

  const content = await file.text();

  let result;
  try {
    result = await importCsv({
      companyId,
      userId: session.user.id,
      kind,
      content,
    });
  } catch (error) {
    if (error instanceof ImportCsvError) return { error: error.message };
    console.error("[import] falha inesperada", {
      kind,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return { error: "Não foi possível importar o arquivo." };
  }

  const details = result.errors.map((rowError) => `Linha ${rowError.line}: ${rowError.message}`);
  if (result.truncatedErrors) details.push("Outros erros foram omitidos.");

  if (result.imported === 0 && result.errors.length > 0) {
    return {
      error: "Nenhuma linha foi importada. Corrija os erros e tente novamente.",
      details,
    };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "data.imported",
    entity: "Import",
    entityId: kind,
    metadata: {
      kind,
      imported: result.imported,
      skipped: result.skipped,
      errorCount: result.errors.length,
    },
  });

  revalidatePath("/configuracoes/importar");
  revalidatePath(kind === "clientes" ? "/clientes" : "/estoque");
  revalidatePath("/painel");

  const parts = [`${result.imported} registro(s) importado(s)`];
  if (result.skipped > 0) parts.push(`${result.skipped} ignorado(s) por duplicidade`);
  if (result.errors.length > 0) parts.push(`${result.errors.length} linha(s) com erro`);

  return {
    success: `${parts.join(", ")}.`,
    details: details.length > 0 ? details : undefined,
  };
}
