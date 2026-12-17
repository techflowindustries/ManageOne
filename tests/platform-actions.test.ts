import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Etapa 8 — actions de unidades, chaves de API e importação CSV.
 * Sessão = Empresa A. As guardas, o banco e a auditoria são simulados:
 * toda escrita precisa carregar o companyId da sessão e nunca vazar token/hash.
 */

const mocks = vi.hoisted(() => ({
  db: {
    unit: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    membership: { findFirst: vi.fn(), updateMany: vi.fn() },
    apiKey: {
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
    customer: { findFirst: vi.fn(), create: vi.fn() },
    product: { findFirst: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn() },
    subscription: { findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  },
  requireManager: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/auth/guards", () => ({
  requireManager: (...args: unknown[]) => mocks.requireManager(...args),
}));
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => mocks.audit(...args) }));
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mocks.revalidatePath(...args),
}));

import {
  assignMemberUnitAction,
  createUnitAction,
  deleteUnitAction,
  setDefaultUnitAction,
  toggleUnitActiveAction,
} from "@/app/(app)/configuracoes/unidades/actions";
import { API_KEY_PREFIX_LENGTH } from "@/lib/security/api-keys";
import { createApiKeyAction, revokeApiKeyAction } from "@/app/(app)/configuracoes/api/actions";
import { importCsvAction } from "@/app/(app)/configuracoes/importar/actions";
import type { ActionState } from "@/lib/action-state";

const COMPANY_A = "company_a";
const USER_A = "user_a";
const INITIAL: ActionState = {};

function session(role = "PROPRIETARIO") {
  return {
    sessionId: "sess_1",
    user: { id: USER_A, name: "Usuário", email: "u@example.test" },
    membership: {
      companyId: COMPANY_A,
      userId: USER_A,
      role,
      company: { id: COMPANY_A },
    },
    subscription: null,
  };
}

function formData(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) value.forEach((item) => fd.append(key, item));
    else fd.set(key, value);
  }
  return fd;
}

const UNIT_FORM = {
  name: "Unidade Centro",
  code: "centro",
  phone: "(11) 99999-0000",
  address: "Rua A, 1",
  city: "São Paulo",
  state: "sp",
  active: "on",
  isDefault: "on",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireManager.mockResolvedValue(session());
  mocks.db.unit.findFirst.mockResolvedValue(null);
  mocks.db.unit.create.mockResolvedValue({ id: "unit_1" });
  mocks.db.unit.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.unit.deleteMany.mockResolvedValue({ count: 1 });
  mocks.db.membership.findFirst.mockResolvedValue({ id: "membership_1" });
  mocks.db.membership.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.apiKey.count.mockResolvedValue(0);
  mocks.db.apiKey.create.mockResolvedValue({ id: "key_1" });
  mocks.db.apiKey.updateMany.mockResolvedValue({ count: 1 });
  mocks.db.customer.findFirst.mockResolvedValue(null);
  mocks.db.customer.create.mockResolvedValue({ id: "customer_1" });
  mocks.db.subscription.findUnique.mockResolvedValue({ plan: "GESTAO360_COMPLETO" });
  mocks.db.$queryRaw.mockResolvedValue([]);
  mocks.db.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
    callback({
      unit: mocks.db.unit,
      membership: mocks.db.membership,
      product: mocks.db.product,
      stockMovement: mocks.db.stockMovement,
      apiKey: mocks.db.apiKey,
      $queryRaw: mocks.db.$queryRaw,
    }),
  );
});

describe("guardas de permissão", () => {
  it("todas as escritas exigem requireManager antes de tocar no banco", async () => {
    mocks.requireManager.mockRejectedValue(new Error("FORBIDDEN"));

    await expect(createUnitAction(INITIAL, formData(UNIT_FORM))).rejects.toThrow("FORBIDDEN");
    await expect(toggleUnitActiveAction(INITIAL, formData({ unitId: "u1", active: "true" }))).rejects.toThrow("FORBIDDEN");
    await expect(setDefaultUnitAction(INITIAL, formData({ unitId: "u1" }))).rejects.toThrow("FORBIDDEN");
    await expect(deleteUnitAction(INITIAL, formData({ unitId: "u1" }))).rejects.toThrow("FORBIDDEN");
    await expect(
      assignMemberUnitAction(INITIAL, formData({ membershipId: "m1", unitId: "u1" })),
    ).rejects.toThrow("FORBIDDEN");
    await expect(createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: ["CUSTOMERS_READ"] }))).rejects.toThrow("FORBIDDEN");
    await expect(revokeApiKeyAction(INITIAL, formData({ keyId: "k1" }))).rejects.toThrow("FORBIDDEN");
    await expect(
      importCsvAction(
        INITIAL,
        (() => {
          const fd = new FormData();
          fd.set("kind", "clientes");
          fd.set("file", new File(["Nome;Telefone\nAna;111"], "clientes.csv", { type: "text/csv" }));
          return fd;
        })(),
      ),
    ).rejects.toThrow("FORBIDDEN");

    expect(mocks.db.unit.create).not.toHaveBeenCalled();
    expect(mocks.db.unit.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.unit.deleteMany).not.toHaveBeenCalled();
    expect(mocks.db.apiKey.create).not.toHaveBeenCalled();
    expect(mocks.db.customer.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("unidades", () => {
  it("cria unidade normalizando código/UF, com companyId da sessão e auditoria", async () => {
    const state = await createUnitAction(INITIAL, formData(UNIT_FORM));

    expect(state.success).toBe("Unidade criada.");
    expect(mocks.db.unit.findFirst).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, code: "CENTRO" },
      select: { id: true },
    });
    // Ao marcar como padrão, limpa a padrão anterior da mesma empresa dentro da transação.
    expect(mocks.db.unit.updateMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, isDefault: true },
      data: { isDefault: false },
    });
    expect(mocks.db.unit.create).toHaveBeenCalledWith({
      data: {
        companyId: COMPANY_A,
        name: "Unidade Centro",
        code: "CENTRO",
        phone: "(11) 99999-0000",
        address: "Rua A, 1",
        city: "São Paulo",
        state: "SP",
        active: true,
        isDefault: true,
      },
      select: { id: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: USER_A,
      action: "unit.created",
      entity: "Unit",
      entityId: "unit_1",
      metadata: { code: "CENTRO", isDefault: true },
    });
  });

  it("recusa código duplicado na mesma empresa e campos inválidos", async () => {
    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "existing" });
    const duplicate = await createUnitAction(INITIAL, formData(UNIT_FORM));
    expect(duplicate.error).toBeTruthy();
    expect(duplicate.fieldErrors?.code).toMatch(/já existe/i);
    expect(mocks.db.unit.create).not.toHaveBeenCalled();

    const invalid = await createUnitAction(INITIAL, formData({ ...UNIT_FORM, code: "A", state: "SPX" }));
    expect(invalid.error).toBeTruthy();
    expect(invalid.fieldErrors).toHaveProperty("code");
    expect(invalid.fieldErrors).toHaveProperty("state");
    expect(mocks.db.unit.findFirst).toHaveBeenCalledTimes(1);
  });

  it("recusa unidade padrão inativa", async () => {
    const fd = formData(UNIT_FORM);
    fd.delete("active");
    const state = await createUnitAction(INITIAL, fd);
    expect(state.fieldErrors?.isDefault).toMatch(/ativa/i);
    expect(mocks.db.unit.create).not.toHaveBeenCalled();
  });

  it("não encontra unidade de outra empresa na ativação/desativação", async () => {
    mocks.db.unit.findFirst.mockResolvedValueOnce(null);
    const state = await toggleUnitActiveAction(INITIAL, formData({ unitId: "unit_other", active: "false" }));
    expect(state.error).toMatch(/não encontrada nesta empresa/i);
    expect(mocks.db.unit.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("bloqueia desativar a unidade padrão e atualiza apenas a empresa da sessão", async () => {
    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "unit_1", active: true, isDefault: true });
    const blocked = await toggleUnitActiveAction(INITIAL, formData({ unitId: "unit_1", active: "false" }));
    expect(blocked.error).toMatch(/padrão/i);
    expect(mocks.db.unit.updateMany).not.toHaveBeenCalled();

    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "unit_1", active: true, isDefault: false });
    const ok = await toggleUnitActiveAction(INITIAL, formData({ unitId: "unit_1", active: "false" }));
    expect(ok.success).toBeTruthy();
    expect(mocks.db.unit.updateMany).toHaveBeenCalledWith({
      where: { id: "unit_1", companyId: COMPANY_A },
      data: { active: false },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "unit.updated", companyId: COMPANY_A, entityId: "unit_1" }),
    );
  });

  it("define nova padrão apenas se a unidade estiver ativa e da mesma empresa", async () => {
    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "unit_1", active: false });
    const inactive = await setDefaultUnitAction(INITIAL, formData({ unitId: "unit_1" }));
    expect(inactive.error).toMatch(/ative a unidade/i);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();

    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "unit_1", active: true });
    const state = await setDefaultUnitAction(INITIAL, formData({ unitId: "unit_1" }));
    expect(state.success).toBeTruthy();
    expect(mocks.db.unit.updateMany).toHaveBeenNthCalledWith(1, {
      where: { companyId: COMPANY_A, isDefault: true },
      data: { isDefault: false },
    });
    expect(mocks.db.unit.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: "unit_1", companyId: COMPANY_A },
      data: { isDefault: true },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "unit.updated", metadata: { isDefault: true } }),
    );
  });

  it("remova unidade desvinculando membros somente da mesma empresa", async () => {
    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "unit_1", code: "CENTRO" });
    const state = await deleteUnitAction(INITIAL, formData({ unitId: "unit_1" }));
    expect(state.success).toMatch(/removida/i);
    expect(mocks.db.membership.updateMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, unitId: "unit_1" },
      data: { unitId: null },
    });
    expect(mocks.db.unit.deleteMany).toHaveBeenCalledWith({
      where: { id: "unit_1", companyId: COMPANY_A },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "unit.deleted",
        entity: "Unit",
        entityId: "unit_1",
        metadata: { code: "CENTRO" },
      }),
    );
  });

  it("vincula membro somente a unidade da própria empresa", async () => {
    mocks.db.unit.findFirst.mockResolvedValueOnce(null);
    const crossUnit = await assignMemberUnitAction(
      INITIAL,
      formData({ membershipId: "membership_1", unitId: "unit_other_company" }),
    );
    expect(crossUnit.error).toMatch(/unidade não encontrada/i);
    expect(mocks.db.membership.findFirst).toHaveBeenCalledWith({
      where: { id: "membership_1", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.membership.updateMany).not.toHaveBeenCalled();

    mocks.db.membership.findFirst.mockResolvedValueOnce(null);
    const crossMember = await assignMemberUnitAction(INITIAL, formData({ membershipId: "member_other", unitId: "" }));
    expect(crossMember.error).toMatch(/membro não encontrado/i);
    expect(mocks.db.membership.updateMany).not.toHaveBeenCalled();

    mocks.db.unit.findFirst.mockResolvedValueOnce({ id: "unit_1" });
    const ok = await assignMemberUnitAction(INITIAL, formData({ membershipId: "membership_1", unitId: "unit_1" }));
    expect(ok.success).toBeTruthy();
    expect(mocks.db.membership.updateMany).toHaveBeenCalledWith({
      where: { id: "membership_1", companyId: COMPANY_A },
      data: { unitId: "unit_1" },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "unit.member_assigned",
        companyId: COMPANY_A,
        entityId: "membership_1",
        metadata: { unitId: "unit_1" },
      }),
    );
  });
});

describe("chaves de API", () => {
  it("cria chave guardando apenas hash/prefixo e revela o token uma única vez", async () => {
    const state = await createApiKeyAction(
      INITIAL,
      formData({ name: "ERP", scopes: ["CUSTOMERS_READ", "ORDERS_READ", "CUSTOMERS_READ"] }),
    );

    expect(state.success).toMatch(/não será exibido novamente/i);
    expect(state.revealedSecret).toMatch(/^moc_live_/);
    const token = state.revealedSecret as string;

    expect(mocks.db.apiKey.create).toHaveBeenCalledTimes(1);
    const createArg = mocks.db.apiKey.create.mock.calls[0][0].data;
    expect(createArg.companyId).toBe(COMPANY_A);
    expect(createArg.createdById).toBe(USER_A);
    expect(createArg.scopes).toEqual(["CUSTOMERS_READ", "ORDERS_READ"]);
    expect(createArg.keyHash.startsWith("scrypt$")).toBe(true);
    expect(createArg.keyHash).not.toContain(token);
    expect(token.startsWith(createArg.keyPrefix)).toBe(true);
    expect(createArg.keyPrefix).toHaveLength(API_KEY_PREFIX_LENGTH);
    expect(API_KEY_PREFIX_LENGTH).toBe(24);
    expect(createArg.active).toBeUndefined();

    // O token completo e o hash nunca entram na auditoria.
    const auditArg = mocks.audit.mock.calls[0][0];
    expect(auditArg.action).toBe("api_key.created");
    expect(auditArg.companyId).toBe(COMPANY_A);
    expect(auditArg.metadata).toEqual({
      name: "ERP",
      scopes: ["CUSTOMERS_READ", "ORDERS_READ"],
      keyPrefix: createArg.keyPrefix,
    });
    const serialized = JSON.stringify(auditArg);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(createArg.keyHash);
  });

  it("recusa chave sem nome ou sem escopo", async () => {
    const noScope = await createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: [] }));
    expect(noScope.fieldErrors?.scopes).toBeTruthy();

    const noName = await createApiKeyAction(INITIAL, formData({ name: "E", scopes: ["CUSTOMERS_READ"] }));
    expect(noName.fieldErrors?.name).toBeTruthy();

    const unknownScope = await createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: ["ADMIN_WRITE"] }));
    expect(unknownScope.fieldErrors?.scopes).toBeTruthy();
    expect(mocks.db.apiKey.create).not.toHaveBeenCalled();
  });

  it("respeita o limite de 20 chaves ativas por empresa vindo do plano", async () => {
    mocks.db.apiKey.count.mockResolvedValueOnce(20);
    const state = await createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: ["CUSTOMERS_READ"] }));
    expect(state.error).toMatch(/limite de 20/i);
    expect(mocks.db.apiKey.count).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, active: true, revokedAt: null },
    });
    expect(mocks.db.subscription.findUnique).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A },
      select: { plan: true },
    });
    expect(mocks.db.apiKey.create).not.toHaveBeenCalled();

    mocks.db.apiKey.count.mockResolvedValueOnce(19);
    const ok = await createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: ["CUSTOMERS_READ"] }));
    expect(ok.revealedSecret).toBeTruthy();
  });

  it("falha fechado quando a assinatura tem código de plano desconhecido", async () => {
    mocks.db.subscription.findUnique.mockResolvedValueOnce({ plan: "PLANO_LEGADO" });
    const state = await createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: ["CUSTOMERS_READ"] }));
    expect(state.error).toMatch(/plano/i);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.apiKey.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("usa o plano vigente quando a empresa ainda não tem assinatura registrada", async () => {
    mocks.db.subscription.findUnique.mockResolvedValueOnce(null);
    const state = await createApiKeyAction(INITIAL, formData({ name: "ERP", scopes: ["CUSTOMERS_READ"] }));
    expect(state.revealedSecret).toBeTruthy();
    expect(mocks.db.apiKey.create).toHaveBeenCalledTimes(1);
  });

  it("revoga somente chave ativa da própria empresa e audita", async () => {
    const state = await revokeApiKeyAction(INITIAL, formData({ keyId: "key_1" }));
    expect(state.success).toMatch(/revogada/i);
    expect(mocks.db.apiKey.updateMany).toHaveBeenCalledWith({
      where: { id: "key_1", companyId: COMPANY_A, active: true, revokedAt: null },
      data: { active: false, revokedAt: expect.any(Date) },
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: USER_A,
      action: "api_key.revoked",
      entity: "ApiKey",
      entityId: "key_1",
    });

    mocks.db.apiKey.updateMany.mockResolvedValueOnce({ count: 0 });
    const missing = await revokeApiKeyAction(INITIAL, formData({ keyId: "key_other" }));
    expect(missing.error).toMatch(/não encontrada ou já revogada/i);
  });
});

describe("importação CSV (action)", () => {
  function importForm(kind: string, name: string, content: string, type = "text/csv") {
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("file", new File([content], name, { type }));
    return fd;
  }

  it("valida tipo, arquivo, extensão, Content-Type e tamanho antes de importar", async () => {
    expect((await importCsvAction(INITIAL, importForm("funcionarios", "a.csv", "Nome\nAna"))).error).toMatch(/tipo/i);

    const empty = new FormData();
    empty.set("kind", "clientes");
    expect((await importCsvAction(INITIAL, empty)).error).toMatch(/arquivo CSV/i);

    expect((await importCsvAction(INITIAL, importForm("clientes", "dados.txt", "Nome\nAna"))).error).toMatch(/\.csv/i);

    expect(
      (await importCsvAction(INITIAL, importForm("clientes", "clientes.csv", "Nome\nAna", "text/html"))).error,
    ).toMatch(/tipo de arquivo/i);
    expect(
      (await importCsvAction(INITIAL, importForm("clientes", "clientes.csv", "Nome\nAna", "application/pdf"))).error,
    ).toMatch(/tipo de arquivo/i);

    const big = "x".repeat(512 * 1024 + 1);
    expect((await importCsvAction(INITIAL, importForm("clientes", "grande.csv", big))).error).toMatch(/512 KB/i);
    expect(mocks.db.customer.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("aceita Content-Type vazio ou de planilha do Windows e importa normalmente", async () => {
    const semTipo = await importCsvAction(
      INITIAL,
      importForm("clientes", "clientes.csv", "Nome;Telefone\nAna;111", ""),
    );
    expect(semTipo.success).toMatch(/1 registro\(s\) importado\(s\)/);

    const excel = await importCsvAction(
      INITIAL,
      importForm("clientes", "clientes.csv", "Nome;Telefone\nBia;222", "application/vnd.ms-excel"),
    );
    expect(excel.success).toMatch(/1 registro\(s\) importado\(s\)/);
  });

  it("importa, audita sem dados pessoais e devolve resumo", async () => {
    const state = await importCsvAction(
      INITIAL,
      importForm("clientes", "clientes.csv", "Nome;Telefone;E-mail;Opt-in\nAna Silva;111;ana@example.test;Sim"),
    );
    expect(state.success).toMatch(/1 registro\(s\) importado\(s\)/);
    expect(mocks.db.customer.create).toHaveBeenCalledWith({
      data: {
        companyId: COMPANY_A,
        name: "Ana Silva",
        phone: "111",
        email: "ana@example.test",
        marketingOptIn: true,
      },
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      companyId: COMPANY_A,
      actorUserId: USER_A,
      action: "data.imported",
      entity: "Import",
      entityId: "clientes",
      metadata: { kind: "clientes", imported: 1, skipped: 0, errorCount: 0 },
    });
    expect(JSON.stringify(mocks.audit.mock.calls[0][0])).not.toContain("Ana Silva");
    expect(JSON.stringify(mocks.audit.mock.calls[0][0])).not.toContain("ana@example.test");
  });

  it("devolve erros por linha e não audita quando nada foi importado", async () => {
    const state = await importCsvAction(
      INITIAL,
      importForm("clientes", "clientes.csv", "Nome;E-mail\nA;invalido\nB;tambem-invalido"),
    );
    expect(state.error).toMatch(/Nenhuma linha foi importada/i);
    expect(state.details).toEqual([
      expect.stringMatching(/^Linha 2: /),
      expect.stringMatching(/^Linha 3: /),
    ]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("devolve erro estruturado para CSV malformado", async () => {
    const state = await importCsvAction(
      INITIAL,
      importForm("produtos", "produtos.csv", 'Nome;Código\n"Produto;A1'),
    );
    expect(state.error).toMatch(/CSV inválido/i);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
