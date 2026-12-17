/**
 * Regras puras de upload/download de documentos (Etapa 5).
 * Sem dependência de servidor para permitir testes unitários.
 */

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const ALLOWED_DOCUMENT_TYPES: Record<string, { extensions: readonly string[]; label: string }> = {
  "application/pdf": { extensions: [".pdf"], label: "PDF" },
  "image/png": { extensions: [".png"], label: "PNG" },
  "image/jpeg": { extensions: [".jpg", ".jpeg"], label: "JPEG" },
  "image/webp": { extensions: [".webp"], label: "WebP" },
  "text/plain": { extensions: [".txt"], label: "Texto" },
  "text/csv": { extensions: [".csv"], label: "CSV" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    extensions: [".docx"],
    label: "Word",
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    extensions: [".xlsx"],
    label: "Excel",
  },
};

/** Remove diretórios, caracteres de controle e limita o tamanho do nome do arquivo. */
export function sanitizeDocumentFileName(input: string): string {
  const withoutPath = String(input ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = withoutPath.replace(/[\u0000-\u001f\u007f]/g, "").replace(/["<>|:*?]/g, "_").trim();
  const limited = cleaned.slice(-180);
  return limited && limited !== "." && limited !== ".." ? limited : "documento";
}

export function documentExtension(fileName: string): string {
  const match = /\.([a-zA-Z0-9]{1,10})$/.exec(fileName);
  return match ? `.${match[1].toLowerCase()}` : "";
}

/** MIME precisa estar na lista permitida e a extensão do nome precisa corresponder a ele. */
export function isAllowedDocumentType(mimeType: string, fileName: string): boolean {
  const allowed = ALLOWED_DOCUMENT_TYPES[mimeType.toLowerCase()];
  if (!allowed) return false;
  const ext = documentExtension(fileName);
  return ext !== "" && allowed.extensions.includes(ext);
}

export function resolveDocumentMimeType(stored: string): string {
  return ALLOWED_DOCUMENT_TYPES[stored] ? stored : "application/octet-stream";
}

/**
 * Monta Content-Disposition sempre como anexo, com fallback ASCII seguro
 * e nome UTF-8 codificado (RFC 5987).
 */
export function contentDispositionAttachment(fileName: string): string {
  const safe = sanitizeDocumentFileName(fileName);
  const ascii = safe
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_")
    .trim() || "documento";
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
