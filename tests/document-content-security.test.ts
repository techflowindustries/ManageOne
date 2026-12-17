import { deflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { File as NodeFile } from "node:buffer";

/**
 * Etapa 5 — validação real de arquivos e segurança de upload/download.
 *
 * Cobre magic bytes (PDF, PNG, JPEG, WebP), estrutura ZIP/OOXML (DOCX, XLSX),
 * rejeição de arquivos falsificados/corrompidos/inválidos e enforcement no
 * servidor (permissão, empresa da sessão e autenticação no download).
 */

const mocks = vi.hoisted(() => {
  const db = {
    document: { create: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() },
  };
  return {
    db,
    revalidatePath: vi.fn(),
    audit: vi.fn(),
    requireModule: vi.fn(),
    getSession: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/guards", () => ({ requireModule: mocks.requireModule }));
vi.mock("@/lib/auth/session", () => ({
  isManager: (role: string) => role === "PROPRIETARIO" || role === "ADMINISTRADOR",
  getSession: mocks.getSession,
}));

import { uploadDocumentAction } from "@/app/(app)/documentos/actions";
import { GET as downloadDocument } from "@/app/api/documents/[id]/route";
import {
  MAX_DOCUMENT_BYTES,
  validateDocumentContent,
} from "@/lib/document-files";

const COMPANY_A = "company_a";
const USER_A = "user_a";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(
  entries: Array<{ name: string; content: string | Buffer; method?: number }>,
  options: { corruptCrc?: boolean; bombRepeat?: number } = {},
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    let raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    if (options.bombRepeat) raw = Buffer.concat(Array(options.bombRepeat).fill(raw));
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(raw) : raw;
    const crc = options.corruptCrc ? crc32(raw) ^ 0xffffffff : crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += 30 + nameBytes.length + compressed.length;
  }

  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralDir, eocd]);
}

function docxEntries() {
  return [
    {
      name: "[Content_Types].xml",
      content:
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content:
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    },
    {
      name: "word/document.xml",
      content:
        '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>',
    },
  ];
}

function xlsxEntries() {
  return [
    {
      name: "[Content_Types].xml",
      content:
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content:
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    },
    {
      name: "xl/workbook.xml",
      content:
        '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"></workbook>',
    },
  ];
}

const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = (() => {
  const b = Buffer.alloc(16);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(8, 4);
  b.write("WEBP", 8, "ascii");
  b.write("VP8L", 12, "ascii");
  return b;
})();
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function documentForm(file: { name: string; type: string; bytes: Buffer }) {
  const form = new FormData();
  form.set("title", "Contrato");
  form.set("category", "CONTRATO");
  form.set("description", "");
  form.set("expiryDate", "");
  form.set(
    "file",
    new NodeFile([file.bytes], file.name, { type: file.type }) as unknown as Blob,
  );
  return form;
}

function sessionOf(role: string, moduleAccess: string[] = ["DOCUMENTOS"]) {
  return {
    sessionId: "sess_1",
    user: { id: USER_A, name: "Ana", status: "ATIVO" },
    membership: {
      companyId: COMPANY_A,
      role,
      moduleAccess,
      company: { id: COMPANY_A, modules: [{ key: "DOCUMENTOS", enabled: true }] },
    },
    subscription: {
      status: "ATIVA",
      currentPeriodEnd: new Date(Date.now() + 10 * 86_400_000),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireModule.mockResolvedValue(sessionOf("PROPRIETARIO"));
  mocks.db.document.create.mockResolvedValue({ id: "doc_a" });
});

// ---------------------------------------------------------------------------
// Validação do conteúdo real
// ---------------------------------------------------------------------------

describe("Etapa 5 — validação de conteúdo real (magic bytes e OOXML)", () => {
  it("aceita PDF, PNG, JPEG, WebP e texto com assinatura/estrutura válidas", () => {
    expect(validateDocumentContent({ bytes: PDF, mimeType: "application/pdf", fileName: "a.pdf" })).toEqual({ ok: true });
    expect(validateDocumentContent({ bytes: PNG, mimeType: "image/png", fileName: "a.png" })).toEqual({ ok: true });
    expect(validateDocumentContent({ bytes: JPEG, mimeType: "image/jpeg", fileName: "a.jpg" })).toEqual({ ok: true });
    expect(validateDocumentContent({ bytes: WEBP, mimeType: "image/webp", fileName: "a.webp" })).toEqual({ ok: true });
    expect(validateDocumentContent({ bytes: Buffer.from("texto simples"), mimeType: "text/plain", fileName: "a.txt" })).toEqual({ ok: true });
    expect(validateDocumentContent({ bytes: Buffer.from("a,b\n1,2\n"), mimeType: "text/csv", fileName: "a.csv" })).toEqual({ ok: true });
  });

  it("rejeita arquivos falsificados: extensão/MIME corretos com conteúdo de outro tipo", () => {
    expect(validateDocumentContent({ bytes: Buffer.from("MZ executavel"), mimeType: "application/pdf", fileName: "a.pdf" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: PDF, mimeType: "image/png", fileName: "a.png" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: PNG, mimeType: "image/jpeg", fileName: "a.jpg" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: JPEG, mimeType: "application/pdf", fileName: "a.pdf" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: Buffer.from("RIFFxxxxWAVE"), mimeType: "image/webp", fileName: "a.webp" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: Buffer.from("<html><script>alert(1)</script>"), mimeType: "application/pdf", fileName: "a.pdf" }).ok).toBe(false);
  });

  it("rejeita extensão divergente e MIME divergente mesmo com magic bytes válidos", () => {
    expect(validateDocumentContent({ bytes: PDF, mimeType: "application/pdf", fileName: "a.exe" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: PNG, mimeType: "image/png", fileName: "a.jpg" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: JPEG, mimeType: "image/jpeg", fileName: "a.txt" }).ok).toBe(false);
  });

  it("rejeita PDF truncado/corrompido sem EOF e arquivo vazio ou acima de 10 MB", () => {
    expect(validateDocumentContent({ bytes: Buffer.from("%PDF-1.7 sem fim"), mimeType: "application/pdf", fileName: "a.pdf" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: Buffer.alloc(0), mimeType: "application/pdf", fileName: "a.pdf" }).ok).toBe(false);
    const oversized = Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES)]);
    expect(validateDocumentContent({ bytes: oversized, mimeType: "application/pdf", fileName: "a.pdf" }).ok).toBe(false);
  });

  it("aceita DOCX e XLSX com estrutura ZIP e componentes OOXML mínimos", () => {
    const docx = buildZip(docxEntries());
    const xlsx = buildZip(xlsxEntries());
    expect(validateDocumentContent({ bytes: docx, mimeType: DOCX_MIME, fileName: "contrato.docx" })).toEqual({ ok: true });
    expect(validateDocumentContent({ bytes: xlsx, mimeType: XLSX_MIME, fileName: "planilha.xlsx" })).toEqual({ ok: true });
  });

  it("rejeita DOCX/XLSX falsos: ZIP aleatório, ZIP truncado, sem componentes OOXML ou com CRC inválido", () => {
    const randomZip = buildZip([{ name: "readme.txt", content: "não é office" }]);
    expect(validateDocumentContent({ bytes: randomZip, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);
    expect(validateDocumentContent({ bytes: randomZip, mimeType: XLSX_MIME, fileName: "a.xlsx" }).ok).toBe(false);

    const missingDocument = buildZip(docxEntries().slice(0, 2));
    expect(validateDocumentContent({ bytes: missingDocument, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);

    const missingWorkbook = buildZip(xlsxEntries().slice(0, 2));
    expect(validateDocumentContent({ bytes: missingWorkbook, mimeType: XLSX_MIME, fileName: "a.xlsx" }).ok).toBe(false);

    // ZIP com CRC corrompido (arquivo adulterado)
    const badCrc = buildZip(docxEntries(), { corruptCrc: true });
    expect(validateDocumentContent({ bytes: badCrc, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);

    // Bytes que apenas começam com assinatura ZIP, mas não são um ZIP válido
    expect(
      validateDocumentContent({
        bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]),
        mimeType: DOCX_MIME,
        fileName: "a.docx",
      }).ok,
    ).toBe(false);

    // ZIP normal servido como DOCX com conteúdo que não é XML de documento
    const wrongMain = buildZip([
      { name: "[Content_Types].xml", content: "<Types ContentType/>" },
      { name: "_rels/.rels", content: "<Relationships/>" },
      { name: "word/document.xml", content: "texto qualquer sem xml de documento" },
    ]);
    expect(validateDocumentContent({ bytes: wrongMain, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);
  });

  it("rejeita ZIP com caminho interno malicioso (path traversal) e ZIP com entrada duplicada", () => {
    const traversal = buildZip([
      { name: "word/../../evil.xml", content: "<x/>" },
      ...docxEntries(),
    ]);
    expect(validateDocumentContent({ bytes: traversal, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);

    const absolute = buildZip([{ name: "/etc/passwd", content: "x" }, ...docxEntries()]);
    expect(validateDocumentContent({ bytes: absolute, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);

    const backslash = buildZip([{ name: "word\\document.xml", content: "<w:document/>" }, ...docxEntries()]);
    expect(validateDocumentContent({ bytes: backslash, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);

    const duplicate = buildZip([...docxEntries(), { name: "word/document.xml", content: "<w:document/>" }]);
    expect(validateDocumentContent({ bytes: duplicate, mimeType: DOCX_MIME, fileName: "a.docx" }).ok).toBe(false);
  });

  it("rejeita ZIP bomb (razão de compressão excessiva) sem descompactar para disco", () => {
    // 9 MB de conteúdo repetido comprimem para poucos KB: razão muito acima do limite (200x).
    const zeros = Buffer.alloc(9 * 1024 * 1024, 0x41);
    const bomb = buildZip([
      { name: "[Content_Types].xml", content: "<Types ContentType/>" },
      { name: "_rels/.rels", content: "<Relationships/>" },
      { name: "word/document.xml", content: zeros },
    ]);
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    const result = validateDocumentContent({ bytes: bomb, mimeType: DOCX_MIME, fileName: "bomba.docx" });
    expect(result).toEqual({ ok: false, reason: "zip_bomba_descompressao" });
  });
});

// ---------------------------------------------------------------------------
// Enforcement na Server Action de upload
// ---------------------------------------------------------------------------

describe("Etapa 5 — upload rejeita conteúdo falsificado/corrompido no servidor", () => {
  it("rejeita PDF falso com extensão e MIME de PDF", async () => {
    const result = await uploadDocumentAction(
      {},
      documentForm({ name: "nota.pdf", type: "application/pdf", bytes: Buffer.from("MZ executável") }),
    );
    expect(result.fieldErrors?.file).toMatch(/conteúdo/i);
    expect(mocks.db.document.create).not.toHaveBeenCalled();
  });

  it("rejeita DOCX que na verdade é um ZIP comum sem componentes OOXML", async () => {
    const fake = buildZip([{ name: "readme.txt", content: "conteúdo" }]);
    const result = await uploadDocumentAction(
      {},
      documentForm({ name: "contrato.docx", type: DOCX_MIME, bytes: fake }),
    );
    expect(result.fieldErrors?.file).toBeTruthy();
    expect(mocks.db.document.create).not.toHaveBeenCalled();
  });

  it("aceita DOCX e XLSX válidos e armazena o MIME e o tamanho do servidor", async () => {
    const docx = buildZip(docxEntries());
    const okDocx = await uploadDocumentAction(
      {},
      documentForm({ name: "contrato.docx", type: DOCX_MIME, bytes: docx }),
    );
    expect(okDocx.success).toBeTruthy();
    expect(mocks.db.document.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ companyId: COMPANY_A, mimeType: DOCX_MIME, sizeBytes: docx.byteLength }),
    );

    mocks.db.document.create.mockClear();
    const xlsx = buildZip(xlsxEntries());
    const okXlsx = await uploadDocumentAction(
      {},
      documentForm({ name: "planilha.xlsx", type: XLSX_MIME, bytes: xlsx }),
    );
    expect(okXlsx.success).toBeTruthy();
    expect(mocks.db.document.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ companyId: COMPANY_A, mimeType: XLSX_MIME, sizeBytes: xlsx.byteLength }),
    );
  });

  it("funcionário sem permissão é bloqueado antes de ler o arquivo", async () => {
    mocks.requireModule.mockResolvedValueOnce(sessionOf("FUNCIONARIO"));
    const result = await uploadDocumentAction(
      {},
      documentForm({ name: "a.pdf", type: "application/pdf", bytes: PDF }),
    );
    expect(result.error).toMatch(/restrita/i);
    expect(mocks.db.document.create).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Download: autenticação, empresa e cabeçalhos
// ---------------------------------------------------------------------------

describe("Etapa 5 — download autenticado e isolado por empresa", () => {
  it("exige autenticação (401), empresa ativa (403), módulo (403) e nega documento de outra empresa (404)", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    expect(
      (
        await downloadDocument(new Request("http://localhost/api/documents/doc_a"), {
          params: Promise.resolve({ id: "doc_a" }),
        })
      ).status,
    ).toBe(401);

    mocks.getSession.mockResolvedValueOnce({
      ...sessionOf("PROPRIETARIO"),
      membership: null,
    });
    expect(
      (
        await downloadDocument(new Request("http://localhost/api/documents/doc_a"), {
          params: Promise.resolve({ id: "doc_a" }),
        })
      ).status,
    ).toBe(403);

    mocks.getSession.mockResolvedValueOnce(sessionOf("FUNCIONARIO", ["CRM"]));
    expect(
      (
        await downloadDocument(new Request("http://localhost/api/documents/doc_a"), {
          params: Promise.resolve({ id: "doc_a" }),
        })
      ).status,
    ).toBe(403);

    // Consulta sempre filtrada pelo companyId da sessão: o documento da Empresa B não é encontrado.
    mocks.getSession.mockResolvedValueOnce(sessionOf("FUNCIONARIO"));
    mocks.db.document.findFirst.mockResolvedValueOnce(null);
    const notFound = await downloadDocument(
      new Request("http://localhost/api/documents/doc_b"),
      { params: Promise.resolve({ id: "doc_b" }) },
    );
    expect(notFound.status).toBe(404);
    expect(mocks.db.document.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: "doc_b", companyId: COMPANY_A } }),
    );
  });

  it("entrega sempre como anexo com nosniff, CSP sandbox, no-store e sem execução de conteúdo", async () => {
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    mocks.getSession.mockResolvedValueOnce(sessionOf("FUNCIONARIO"));
    mocks.db.document.findFirst.mockResolvedValueOnce({
      fileName: "nota.pdf",
      // MIME desconhecido armazenado nunca é servido como ativo/HTML
      mimeType: "text/html",
      content: new Uint8Array(html),
      sizeBytes: html.byteLength,
    });

    const response = await downloadDocument(
      new Request("http://localhost/api/documents/doc_a"),
      { params: Promise.resolve({ id: "doc_a" }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
});
