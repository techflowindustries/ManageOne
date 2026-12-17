import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Etapa 8 — serviço de importação CSV.
 * O banco é simulado de forma estrita: toda consulta/escrita precisa carregar
 * o companyId recebido (sessão) e nunca tocar em outra empresa.
 */

const mocks = vi.hoisted(() => ({
  db: {
    customer: { findFirst: vi.fn(), create: vi.fn() },
    product: { findFirst: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));

import {
  IMPORT_ERROR_LIMIT,
  IMPORT_MAX_ROWS,
  ImportCsvError,
  importCsv,
} from "@/lib/services/import";

const COMPANY_A = "company_a";
const COMPANY_B = "company_b";
const USER_A = "user_a";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.customer.findFirst.mockResolvedValue(null);
  mocks.db.customer.create.mockResolvedValue({ id: "customer_1" });
  mocks.db.product.findFirst.mockResolvedValue(null);
  mocks.db.product.create.mockResolvedValue({ id: "product_1" });
  mocks.db.stockMovement.create.mockResolvedValue({ id: "movement_1" });
  mocks.db.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
    callback({
      product: mocks.db.product,
      stockMovement: mocks.db.stockMovement,
    }),
  );
});

describe("importCsv — clientes", () => {
  it("importa linhas válidas com companyId da sessão e opt-in normalizado", async () => {
    const csv = [
      "Nome;Telefone;E-mail;Opt-in",
      "Ana Silva;(11) 99999-0000;ANA@Example.com;Sim",
      "Bruno Lima;(11) 98888-0000;;Não",
    ].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: csv });

    expect(result).toEqual({ imported: 2, skipped: 0, errors: [], truncatedErrors: false });
    expect(mocks.db.customer.create).toHaveBeenNthCalledWith(1, {
      data: {
        companyId: COMPANY_A,
        name: "Ana Silva",
        phone: "(11) 99999-0000",
        email: "ana@example.com",
        marketingOptIn: true,
      },
    });
    expect(mocks.db.customer.create).toHaveBeenNthCalledWith(2, {
      data: {
        companyId: COMPANY_A,
        name: "Bruno Lima",
        phone: "(11) 98888-0000",
        email: null,
        marketingOptIn: false,
      },
    });
  });

  it("ignora duplicidades por e-mail/telefone tanto no arquivo quanto no banco da mesma empresa", async () => {
    mocks.db.customer.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "existing" });

    const csv = [
      "Nome,Telefone,E-mail,Opt-in",
      "Ana,111,ana@example.test,Sim",
      "Ana de novo,111,outra@example.test,Sim",
      "Outra Ana,333,ana@example.test,Sim",
      "Carlos,222,carlos@example.test,Sim",
      "Dora,444,dora@example.test,Sim",
    ].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: csv });

    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(3);
    expect(result.errors).toEqual([]);
    // Consulta de duplicidade sempre limitada à empresa da sessão.
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: COMPANY_A }) }),
    );
    expect(mocks.db.customer.create).toHaveBeenCalledTimes(2);
    expect(mocks.db.customer.create.mock.calls[0][0].data.name).toBe("Ana");
    expect(mocks.db.customer.create.mock.calls[1][0].data.name).toBe("Dora");
  });

  it("não considera duplicidade de outra empresa: a checagem usa companyId da sessão", async () => {
    // Simula banco estrito: só encontra registro se companyId for COMPANY_A.
    mocks.db.customer.findFirst.mockImplementation(async ({ where }: { where: { companyId: string; OR?: unknown[] } }) =>
      where.companyId === COMPANY_A ? null : { id: "other_company_customer" },
    );

    const result = await importCsv({
      companyId: COMPANY_A,
      userId: USER_A,
      kind: "clientes",
      content: "Nome;E-mail\nAna;ana@example.test",
    });
    expect(result.imported).toBe(1);
    expect(mocks.db.customer.findFirst.mock.calls[0][0].where.companyId).toBe(COMPANY_A);
    expect(mocks.db.customer.findFirst.mock.calls[0][0].where.companyId).not.toBe(COMPANY_B);
  });

  it("reporta erros por linha com numeração original e continua as demais", async () => {
    const csv = [
      "Nome;Telefone;E-mail;Opt-in",
      "A;111;;Sim", // linha 2: nome curto
      "Ana;111;email-invalido;Sim", // linha 3: e-mail inválido
      "Bruno;222;;Talvez", // linha 4: opt-in inválido
      "", // linha 5 vazia
      "Carlos;333;;Sim", // linha 6: válida
    ].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: csv });
    expect(result.imported).toBe(1);
    expect(result.errors.map((error) => error.line)).toEqual([2, 3, 4]);
    expect(result.truncatedErrors).toBe(false);
  });

  it("limita detalhes de erro a 50 e sinaliza truncamento", async () => {
    const rows = Array.from({ length: IMPORT_ERROR_LIMIT + 7 }, () => "X;123;;Sim");
    const csv = ["Nome;Telefone;E-mail;Opt-in", ...rows].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: csv });
    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(IMPORT_ERROR_LIMIT);
    expect(result.truncatedErrors).toBe(true);
  });
});

describe("importCsv — produtos", () => {
  const header = "Nome;Código;Descrição;Estoque mínimo;Custo;Preço;Fornecedor;Quantidade inicial";

  it("importa produtos e gera entrada de estoque para quantidade inicial maior que zero", async () => {
    const csv = [
      header,
      "Óleo 5W30;OLEO-5W30;Frasco;5;28,50;49,90;Distribuidora;12",
      "Filtro;FILTRO-01;;3;12,00;25,00;;0",
      "Sem código;;;;;;;",
    ].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "produtos", content: csv });

    expect(result).toEqual({ imported: 3, skipped: 0, errors: [], truncatedErrors: false });
    expect(mocks.db.product.create).toHaveBeenNthCalledWith(1, {
      data: {
        companyId: COMPANY_A,
        name: "Óleo 5W30",
        code: "OLEO-5W30",
        description: "Frasco",
        minStock: 5,
        costCents: 2850,
        priceCents: 4990,
        supplier: "Distribuidora",
        quantity: 12,
      },
    });
    expect(mocks.db.stockMovement.create).toHaveBeenCalledTimes(1);
    expect(mocks.db.stockMovement.create).toHaveBeenCalledWith({
      data: {
        companyId: COMPANY_A,
        productId: "product_1",
        type: "ENTRADA",
        quantity: 12,
        previousQuantity: 0,
        newQuantity: 12,
        reason: "Saldo inicial importado via CSV",
        userId: USER_A,
      },
    });
    expect(mocks.db.product.create.mock.calls[1][0].data).toMatchObject({
      code: "FILTRO-01",
      quantity: 0,
      costCents: 1200,
      priceCents: 2500,
      supplier: null,
    });
    expect(mocks.db.product.create.mock.calls[2][0].data).toMatchObject({
      name: "Sem código",
      code: null,
      quantity: 0,
      costCents: 0,
      priceCents: 0,
    });
  });

  it("ignora produtos com código já cadastrado na empresa ou repetido no arquivo", async () => {
    mocks.db.product.findFirst
      .mockResolvedValueOnce({ id: "existing" })
      .mockResolvedValueOnce(null);

    const csv = [
      header,
      "Produto A;COD-1;;;;;;",
      "Produto B;COD-2;;;;;;",
      "Produto B repetido;COD-2;;;;;;",
      "Produto sem código;;;;;;;",
      "Outro sem código;;;;;;;",
    ].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "produtos", content: csv });
    expect(result.imported).toBe(3);
    expect(result.skipped).toBe(2);
    expect(mocks.db.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: COMPANY_A, code: "COD-2" } }),
    );
  });

  it("reporta custo, preço e quantidade inicial inválidos por linha", async () => {
    const csv = [
      header,
      "Produto A;A1;;0;abc;10,00;;0",
      "Produto B;B1;;0;10,00;abc;;0",
      "Produto C;C1;;0;10,00;20,00;;-3",
      "Produto D;D1;;0;10,00;20,00;;1.5",
      "Produto E;E1;;0;10,00;20,00;;2",
    ].join("\n");

    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "produtos", content: csv });
    expect(result.imported).toBe(1);
    expect(result.errors.map((error) => error.line)).toEqual([2, 3, 4, 5]);
    expect(result.errors[0].message).toMatch(/Custo inválido/);
    expect(result.errors[1].message).toMatch(/Preço inválido/);
    expect(result.errors[2].message).toMatch(/Quantidade inicial inválida/);
    expect(mocks.db.stockMovement.create).toHaveBeenCalledTimes(1);
  });
});

describe("importCsv — validação do arquivo", () => {
  it("recusa arquivo vazio, sem cabeçalho ou sem dados", async () => {
    await expect(importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: "  " })).rejects.toBeInstanceOf(ImportCsvError);
    await expect(importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: "Nome;Telefone" })).rejects.toThrow(/não contém linhas de dados/);
    await expect(importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: "; ;\n; ;" })).rejects.toThrow(/cabeçalho/);
  });

  it("recusa coluna desconhecida, coluna repetida, falta de Nome e CSV malformado", async () => {
    await expect(
      importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: "Nome;Senha\nAna;123" }),
    ).rejects.toThrow(/Coluna desconhecida/);
    await expect(
      importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: "Nome;nome\nAna;Bia" }),
    ).rejects.toThrow(/Coluna repetida/);
    await expect(
      importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "produtos", content: "Código;Preço\nA1;10" }),
    ).rejects.toThrow(/obrigatória "Nome"/);
    await expect(
      importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content: 'Nome;Telefone\n"Ana;123' }),
    ).rejects.toThrow(/CSV inválido/);
  });

  it("recusa mais de 500 linhas de dados", async () => {
    const rows = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, index) => `Cliente ${index};;;Sim`);
    const content = ["Nome;Telefone;E-mail;Opt-in", ...rows].join("\n");
    await expect(
      importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content }),
    ).rejects.toThrow(/limite de 500 linhas/);
    expect(mocks.db.customer.create).not.toHaveBeenCalled();
  });

  it("aceita exatamente 500 linhas de dados", async () => {
    const rows = Array.from({ length: IMPORT_MAX_ROWS }, (_, index) => `Cliente ${index};;;`);
    const content = ["Nome;Telefone;E-mail;Opt-in", ...rows].join("\n");
    const result = await importCsv({ companyId: COMPANY_A, userId: USER_A, kind: "clientes", content });
    expect(result.imported).toBe(IMPORT_MAX_ROWS);
    expect(result.errors).toEqual([]);
  });

  it("conta falha de gravação como erro da linha sem derrubar a importação", async () => {
    mocks.db.customer.create
      .mockRejectedValueOnce(new Error("falha simulada"))
      .mockResolvedValueOnce({ id: "ok" });

    const result = await importCsv({
      companyId: COMPANY_A,
      userId: USER_A,
      kind: "clientes",
      content: "Nome;Telefone\nAna;111\nBruno;222",
    });
    expect(result.imported).toBe(1);
    expect(result.errors).toEqual([{ line: 2, message: "Não foi possível salvar este cliente." }]);
  });
});
