/**
 * Regras de upload/download de documentos (Etapa 5).
 *
 * - Sanitização de nome, MIME/extensão e Content-Disposition: funções puras.
 * - Validação de CONTEÚDO REAL (magic bytes e estrutura ZIP/OOXML para DOCX/XLSX),
 *   sem confiar apenas em extensão, MIME do navegador ou tamanho.
 */
import { inflateRawSync } from "node:zlib";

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

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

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

// ---------------------------------------------------------------------------
// Validação de conteúdo real (magic bytes + estrutura OOXML)
// ---------------------------------------------------------------------------

export type DocumentContentValidation = { ok: true } | { ok: false; reason: string };

const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_TOTAL_UNCOMPRESSED = 64 * 1024 * 1024;
const MAX_ZIP_SINGLE_UNCOMPRESSED = 32 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 200;
const MAX_ZIP_NAME_LENGTH = 512;

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

type ZipEntry = {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  dataStart: number;
};

function safeZipEntryName(name: string): boolean {
  if (!name || name.length > MAX_ZIP_NAME_LENGTH) return false;
  if (name.includes("\u0000") || name.includes("\\")) return false;
  if (name.startsWith("/")) return false;
  const segments = name.split("/");
  for (const segment of segments) {
    if (segment === ".." || segment === ".") return false;
  }
  if (segments[0] && segments[0].includes(":")) return false;
  return true;
}

/**
 * Lê e valida o diretório central de um ZIP (sem extração para disco).
 * Rejeita ZIP inválido/corrompido, criptografado, com caminhos maliciosos,
 * entradas demais, tamanho declarado excessivo ou razão de compressão de bomba.
 */
function parseZip(bytes: Uint8Array): { ok: true; entries: Map<string, ZipEntry> } | { ok: false; reason: string } {
  if (bytes.length < 22) return { ok: false, reason: "zip_corrompido" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Localiza o End Of Central Directory (comentário máximo de 65535 bytes).
  let eocd = -1;
  const minEocd = Math.max(0, bytes.length - 22 - 0xffff);
  for (let pos = bytes.length - 22; pos >= minEocd; pos -= 1) {
    if (readU32(view, pos) !== 0x06054b50) continue;
    const commentLength = readU16(view, pos + 20);
    if (pos + 22 + commentLength === bytes.length) {
      eocd = pos;
      break;
    }
  }
  if (eocd < 0) return { ok: false, reason: "zip_corrompido" };

  const diskNumber = readU16(view, eocd + 4);
  const centralDisk = readU16(view, eocd + 6);
  const entriesOnDisk = readU16(view, eocd + 8);
  const entriesTotal = readU16(view, eocd + 10);
  const centralSize = readU32(view, eocd + 12);
  const centralOffset = readU32(view, eocd + 16);

  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
    return { ok: false, reason: "zip_multidisco_nao_suportado" };
  }
  if (entriesTotal <= 0 || entriesTotal > MAX_ZIP_ENTRIES) {
    return { ok: false, reason: "zip_entradas_invalidas" };
  }
  if (
    centralOffset === 0xffffffff ||
    centralSize === 0xffffffff ||
    entriesTotal === 0xffff ||
    centralOffset + centralSize > eocd
  ) {
    return { ok: false, reason: "zip_corrompido" };
  }

  const entries = new Map<string, ZipEntry>();
  let pos = centralOffset;
  let totalCompressed = 0;
  let totalUncompressed = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });

  for (let index = 0; index < entriesTotal; index += 1) {
    if (pos + 46 > centralOffset + centralSize) return { ok: false, reason: "zip_corrompido" };
    if (readU32(view, pos) !== 0x02014b50) return { ok: false, reason: "zip_corrompido" };

    const flags = readU16(view, pos + 8);
    const method = readU16(view, pos + 10);
    const crc = readU32(view, pos + 16);
    const compressedSize = readU32(view, pos + 20);
    const uncompressedSize = readU32(view, pos + 24);
    const nameLength = readU16(view, pos + 28);
    const extraLength = readU16(view, pos + 30);
    const commentLength = readU16(view, pos + 32);
    const localOffset = readU32(view, pos + 42);
    const nextPos = pos + 46 + nameLength + extraLength + commentLength;
    if (nextPos > centralOffset + centralSize) return { ok: false, reason: "zip_corrompido" };

    if ((flags & 0x1) !== 0 || (flags & 0x40) !== 0) {
      return { ok: false, reason: "zip_criptografado_nao_suportado" };
    }
    if (method !== 0 && method !== 8) return { ok: false, reason: "zip_metodo_nao_suportado" };
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return { ok: false, reason: "zip64_nao_suportado" };
    }
    if (uncompressedSize > MAX_ZIP_SINGLE_UNCOMPRESSED) {
      return { ok: false, reason: "zip_conteudo_excessivo" };
    }

    let name: string;
    try {
      name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    } catch {
      return { ok: false, reason: "zip_nome_invalido" };
    }
    if (!safeZipEntryName(name)) return { ok: false, reason: "zip_caminho_inseguro" };
    if (entries.has(name)) return { ok: false, reason: "zip_entrada_duplicada" };

    // Cabeçalho local correspondente precisa existir, ser coerente e caber no arquivo.
    if (localOffset + 30 > centralOffset) return { ok: false, reason: "zip_corrompido" };
    if (readU32(view, localOffset) !== 0x04034b50) return { ok: false, reason: "zip_corrompido" };
    const localMethod = readU16(view, localOffset + 8);
    const localNameLength = readU16(view, localOffset + 26);
    const localExtraLength = readU16(view, localOffset + 28);
    if (localNameLength !== nameLength || localMethod !== method) {
      return { ok: false, reason: "zip_corrompido" };
    }
    const localNameStart = localOffset + 30;
    if (localNameStart + localNameLength > centralOffset) {
      return { ok: false, reason: "zip_corrompido" };
    }
    for (let i = 0; i < nameLength; i += 1) {
      if (bytes[localNameStart + i] !== bytes[pos + 46 + i]) {
        return { ok: false, reason: "zip_corrompido" };
      }
    }
    const dataStart = localNameStart + localNameLength + localExtraLength;
    if (dataStart + compressedSize > centralOffset) return { ok: false, reason: "zip_corrompido" };

    totalCompressed += compressedSize;
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED) {
      return { ok: false, reason: "zip_conteudo_excessivo" };
    }

    entries.set(name, { name, method, crc, compressedSize, uncompressedSize, dataStart });
    pos = nextPos;
  }

  if (pos !== centralOffset + centralSize) return { ok: false, reason: "zip_corrompido" };
  // Bomba de descompressão: razão absurda com conteúdo total já relevante.
  if (
    totalUncompressed > 8 * 1024 * 1024 &&
    totalCompressed > 0 &&
    totalUncompressed > totalCompressed * MAX_ZIP_COMPRESSION_RATIO
  ) {
    return { ok: false, reason: "zip_bomba_descompressao" };
  }

  return { ok: true, entries };
}

function readZipEntryText(
  bytes: Uint8Array,
  entry: ZipEntry,
): { ok: true; text: string } | { ok: false; reason: string } {
  const compressed = bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let data: Buffer;
  try {
    if (entry.method === 0) {
      data = Buffer.from(compressed);
    } else {
      data = inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_SINGLE_UNCOMPRESSED });
    }
  } catch {
    return { ok: false, reason: "zip_corrompido" };
  }
  if (data.length !== entry.uncompressedSize) return { ok: false, reason: "zip_corrompido" };
  if (crc32(data) !== entry.crc) return { ok: false, reason: "zip_crc_invalido" };
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(data) };
  } catch {
    return { ok: false, reason: "zip_conteudo_invalido" };
  }
}

const OFFICE_REQUIRED: Record<string, { entries: string[]; marker: string; content: string }> = {
  [DOCX_MIME]: {
    entries: ["[Content_Types].xml", "_rels/.rels", "word/document.xml"],
    marker: "word/document.xml",
    content: "<w:document",
  },
  [XLSX_MIME]: {
    entries: ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml"],
    marker: "xl/workbook.xml",
    content: "<workbook",
  },
};

function validateOfficeZip(bytes: Uint8Array, mimeType: string): DocumentContentValidation {
  const spec = OFFICE_REQUIRED[mimeType];
  const zip = parseZip(bytes);
  if (!zip.ok) return { ok: false, reason: zip.reason };

  for (const required of spec.entries) {
    if (!zip.entries.has(required)) return { ok: false, reason: "office_componente_ausente" };
  }

  // Verifica conteúdo real dos manifestos e documento principal (CRC + XML básico).
  const contentTypes = zip.entries.get("[Content_Types].xml")!;
  const contentTypesText = readZipEntryText(bytes, contentTypes);
  if (!contentTypesText.ok) return { ok: false, reason: contentTypesText.reason };
  if (!contentTypesText.text.includes("<Types") || !contentTypesText.text.includes("ContentType")) {
    return { ok: false, reason: "office_content_types_invalido" };
  }

  const rels = zip.entries.get("_rels/.rels")!;
  const relsText = readZipEntryText(bytes, rels);
  if (!relsText.ok) return { ok: false, reason: relsText.reason };
  if (!relsText.text.includes("<Relationships")) {
    return { ok: false, reason: "office_rels_invalido" };
  }

  const main = zip.entries.get(spec.marker)!;
  const mainText = readZipEntryText(bytes, main);
  if (!mainText.ok) return { ok: false, reason: mainText.reason };
  if (!mainText.text.includes(spec.content) && !mainText.text.includes(spec.content.slice(1))) {
    return { ok: false, reason: "office_documento_invalido" };
  }

  return { ok: true };
}

function validateText(bytes: Uint8Array): DocumentContentValidation {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return { ok: false, reason: "texto_com_bytes_nulos" };
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "texto_invalido" };
  }
  return { ok: true };
}

/**
 * Valida o conteúdo real do arquivo de acordo com o MIME permitido.
 * A assinatura/extensão/MIME declarados devem corresponder ao conteúdo.
 */
export function validateDocumentContent(input: {
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
}): DocumentContentValidation {
  const { bytes } = input;
  const mimeType = input.mimeType.toLowerCase();
  const fileName = input.fileName;

  if (!isAllowedDocumentType(mimeType, fileName)) {
    return { ok: false, reason: "tipo_nao_permitido" };
  }
  if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES) {
    return { ok: false, reason: "tamanho_invalido" };
  }

  if (mimeType === "application/pdf") {
    if (!startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
      return { ok: false, reason: "pdf_assinatura_invalida" };
    }
    const tailStart = Math.max(0, bytes.length - 2048);
    const tail = Buffer.from(bytes.subarray(tailStart)).toString("latin1");
    if (!tail.includes("%%EOF")) return { ok: false, reason: "pdf_corrompido" };
    return { ok: true };
  }

  if (mimeType === "image/png") {
    return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      ? { ok: true }
      : { ok: false, reason: "png_assinatura_invalida" };
  }

  if (mimeType === "image/jpeg") {
    return startsWith(bytes, [0xff, 0xd8, 0xff])
      ? { ok: true }
      : { ok: false, reason: "jpeg_assinatura_invalida" };
  }

  if (mimeType === "image/webp") {
    if (bytes.length < 12 || !startsWith(bytes, [0x52, 0x49, 0x46, 0x46])) {
      return { ok: false, reason: "webp_assinatura_invalida" };
    }
    if (!startsWith(bytes.subarray(8, 12), [0x57, 0x45, 0x42, 0x50])) {
      return { ok: false, reason: "webp_assinatura_invalida" };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const riffSize = view.getUint32(4, true);
    if (riffSize < 4 || riffSize + 8 > bytes.length) {
      return { ok: false, reason: "webp_estrutura_invalida" };
    }
    return { ok: true };
  }

  if (mimeType === DOCX_MIME || mimeType === XLSX_MIME) {
    return validateOfficeZip(bytes, mimeType);
  }

  if (mimeType === "text/plain" || mimeType === "text/csv") {
    return validateText(bytes);
  }

  return { ok: false, reason: "tipo_nao_permitido" };
}
