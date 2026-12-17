import { beforeEach, describe, expect, it, vi } from "vitest";
import { File as NodeFile } from "node:buffer";

/**
 * Etapa 5 — Gestão empresarial.
 *
 * Sessão = Empresa A. O banco é simulado de forma "estrita": quando um teste
 * representa um registro da Empresa B, a consulta com o companyId da sessão
 * retorna null/vazio. Assim, qualquer referência cruzada rejeitada pelas
 * actions/rotas é validada junto com o filtro de empresa aplicado.
 */

const mocks = vi.hoisted(() => {
  const db = {
    financialCategory: { findFirst: vi.fn(), create: vi.fn() },
    costCenter: { findFirst: vi.fn(), create: vi.fn() },
    bankAccount: { findFirst: vi.fn(), create: vi.fn() },
    financialEntry: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), aggregate: vi.fn() },
    supplier: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    purchaseOrder: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    product: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    stockMovement: { create: vi.fn() },
    customer: { findFirst: vi.fn() },
    membership: { findFirst: vi.fn() },
    crmOpportunity: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    customerTag: { findFirst: vi.fn(), create: vi.fn() },
    customerTagLink: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    department: { findFirst: vi.fn(), create: vi.fn() },
    position: { findFirst: vi.fn(), create: vi.fn() },
    employeeProfile: { upsert: vi.fn() },
    document: { create: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(),
    $queryRawUnsafe: vi.fn(),
  };

  return {
    db,
    revalidatePath: vi.fn(),
    audit: vi.fn(),
    requireModule: vi.fn(),
    requireManager: vi.fn(),
    getSession: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/guards", () => ({
  requireModule: mocks.requireModule,
  requireManager: mocks.requireManager,
}));
vi.mock("@/lib/auth/session", () => ({
  isManager: (role: string) => role === "PROPRIETARIO" || role === "ADMINISTRADOR",
  getSession: mocks.getSession,
}));

import {
  cancelFinancialEntryAction,
  createBankAccountAction,
  createCostCenterAction,
  createFinancialCategoryAction,
  createFinancialEntryAction,
  settleFinancialEntryAction,
} from "@/app/(app)/financeiro/actions";
import {
  assignCustomerTagAction,
  createCustomerTagAction,
  createOpportunityAction,
  removeCustomerTagAction,
  updateOpportunityStageAction,
} from "@/app/(app)/crm/actions";
import {
  createPurchaseOrderAction,
  createSupplierAction,
  receivePurchaseOrderAction,
  toggleSupplierAction,
  updatePurchaseOrderStatusAction,
} from "@/app/(app)/compras/actions";
import {
  createDepartmentAction,
  createPositionAction,
  upsertEmployeeProfileAction,
} from "@/app/(app)/rh/actions";
import { deleteDocumentAction, uploadDocumentAction } from "@/app/(app)/documentos/actions";
import { GET as downloadDocument } from "@/app/api/documents/[id]/route";
import {
  MAX_DOCUMENT_BYTES,
  contentDispositionAttachment,
  isAllowedDocumentType,
  sanitizeDocumentFileName,
} from "@/lib/document-files";

const COMPANY_A = "company_a";
const USER_A = "user_a";

type Role = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";
const ALL_MODULES = [
  "AGENDA",
  "ORCAMENTOS",
  "CLIENTES",
  "ESTOQUE",
  "ORDENS",
  "RELATORIOS",
  "IA",
  "FINANCEIRO",
  "CRM",
  "COMPRAS",
  "DOCUMENTOS",
];

function sessionOf(role: Role = "PROPRIETARIO", moduleAccess: string[] = ALL_MODULES) {
  return {
    sessionId: "sess_a",
    user: {
      id: USER_A,
      name: "Ana",
      email: "ana@example.com",
      status: "ATIVO",
      isPlatformAdmin: false,
    },
    membership: {
      id: "mem_a",
      userId: USER_A,
      companyId: COMPANY_A,
      role,
      active: true,
      moduleAccess,
      company: { id: COMPANY_A, name: "Empresa A", settings: null, modules: [] },
    },
    subscription: {
      id: "sub_a",
      companyId: COMPANY_A,
      status: "ATIVA",
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    },
  };
}

function formData(entries: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) form.set(key, value);
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function"
      ? await (arg as (tx: unknown) => Promise<unknown>)(mocks.db)
      : Promise.all(arg as Promise<unknown>[]),
  );
  mocks.requireModule.mockResolvedValue(sessionOf());
  mocks.requireManager.mockResolvedValue(sessionOf());
  mocks.getSession.mockResolvedValue(sessionOf());
  mocks.audit.mockResolvedValue(undefined);
  mocks.revalidatePath.mockReturnValue(undefined);
});

// ---------------------------------------------------------------------------
// Financeiro
// ---------------------------------------------------------------------------

describe("Etapa 5 — Financeiro", () => {
  it("bloqueia mutações para funcionário sem tocar no banco", async () => {
    mocks.requireModule.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const result = await createFinancialEntryAction(
      {},
      formData({
        kind: "PAGAR",
        description: "Aluguel",
        amount: "1.200,50",
        dueDate: "2026-12-31",
      }),
    );

    expect(result.error).toMatch(/restrita/i);
    expect(mocks.db.financialEntry.create).not.toHaveBeenCalled();
  });

  it("cria lançamento com valor em centavos e todas as referências filtradas pela empresa", async () => {
    mocks.db.financialCategory.findFirst.mockResolvedValue({ id: "cat_a" });
    mocks.db.costCenter.findFirst.mockResolvedValue({ id: "cc_a" });
    mocks.db.bankAccount.findFirst.mockResolvedValue({ id: "ba_a" });
    mocks.db.customer.findFirst.mockResolvedValue({ id: "cust_a" });
    mocks.db.supplier.findFirst.mockResolvedValue({ id: "sup_a" });
    mocks.db.financialEntry.create.mockResolvedValue({ id: "entry_a" });

    const result = await createFinancialEntryAction(
      {},
      formData({
        kind: "PAGAR",
        description: "Compra de material",
        amount: "1.234,56",
        dueDate: "2026-12-20",
        categoryId: "cat_a",
        costCenterId: "cc_a",
        bankAccountId: "ba_a",
        customerId: "cust_a",
        supplierId: "sup_a",
      }),
    );

    expect(result.success).toBeTruthy();
    expect(mocks.db.financialCategory.findFirst).toHaveBeenCalledWith({
      where: { id: "cat_a", companyId: COMPANY_A, kind: "PAGAR" },
      select: { id: true },
    });
    expect(mocks.db.costCenter.findFirst).toHaveBeenCalledWith({
      where: { id: "cc_a", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.bankAccount.findFirst).toHaveBeenCalledWith({
      where: { id: "ba_a", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.financialEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: COMPANY_A,
        amountCents: 123456,
        kind: "PAGAR",
        createdById: USER_A,
      }),
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "financial_entry.created", companyId: COMPANY_A }),
    );
  });

  it("rejeita categoria de outra empresa (ou de tipo diferente)", async () => {
    mocks.db.financialCategory.findFirst.mockResolvedValue(null);

    const result = await createFinancialEntryAction(
      {},
      formData({
        kind: "RECEBER",
        description: "Serviço",
        amount: "100,00",
        dueDate: "2026-12-20",
        categoryId: "cat_empresa_b",
      }),
    );

    expect(result.fieldErrors?.categoryId).toBeTruthy();
    expect(mocks.db.financialEntry.create).not.toHaveBeenCalled();
  });

  it("baixa e cancelamento usam update condicional por empresa e status PENDENTE", async () => {
    mocks.db.financialEntry.updateMany.mockResolvedValueOnce({ count: 1 });
    await settleFinancialEntryAction(formData({ id: "entry_a" }));

    expect(mocks.db.financialEntry.updateMany).toHaveBeenCalledWith({
      where: { id: "entry_a", companyId: COMPANY_A, status: "PENDENTE" },
      data: expect.objectContaining({ status: "PAGO", paidAt: expect.any(Date) }),
    });
    expect(mocks.audit).toHaveBeenCalledTimes(1);

    // Corrida: outra requisição já baixou — não audita novamente.
    mocks.audit.mockClear();
    mocks.db.financialEntry.updateMany.mockResolvedValueOnce({ count: 0 });
    await settleFinancialEntryAction(formData({ id: "entry_a" }));
    expect(mocks.audit).not.toHaveBeenCalled();

    mocks.db.financialEntry.updateMany.mockResolvedValueOnce({ count: 1 });
    await cancelFinancialEntryAction(formData({ id: "entry_a" }));
    expect(mocks.db.financialEntry.updateMany).toHaveBeenLastCalledWith({
      where: { id: "entry_a", companyId: COMPANY_A, status: "PENDENTE" },
      data: { status: "CANCELADO" },
    });
  });

  it("funcionário não consegue baixar nem cancelar lançamentos", async () => {
    mocks.requireModule.mockResolvedValue(sessionOf("FUNCIONARIO"));
    await settleFinancialEntryAction(formData({ id: "entry_a" }));
    await cancelFinancialEntryAction(formData({ id: "entry_a" }));
    expect(mocks.db.financialEntry.updateMany).not.toHaveBeenCalled();
  });

  it("cadastros auxiliares rejeitam duplicidade na mesma empresa", async () => {
    mocks.db.financialCategory.findFirst.mockResolvedValue({ id: "dup" });
    const category = await createFinancialCategoryAction({}, formData({ name: "Aluguel", kind: "PAGAR" }));
    expect(category.fieldErrors?.name).toBeTruthy();
    expect(mocks.db.financialCategory.create).not.toHaveBeenCalled();

    mocks.db.costCenter.findFirst.mockResolvedValue({ id: "dup" });
    const center = await createCostCenterAction({}, formData({ name: "Matriz" }));
    expect(center.fieldErrors?.name).toBeTruthy();
    expect(mocks.db.costCenter.create).not.toHaveBeenCalled();

    mocks.db.bankAccount.findFirst.mockResolvedValue({ id: "dup" });
    const account = await createBankAccountAction({}, formData({ name: "Principal", type: "CAIXA" }));
    expect(account.fieldErrors?.name).toBeTruthy();
    expect(mocks.db.bankAccount.create).not.toHaveBeenCalled();
  });

  it("saldo inicial inválido da conta é rejeitado", async () => {
    mocks.db.bankAccount.findFirst.mockResolvedValue(null);
    const result = await createBankAccountAction(
      {},
      formData({ name: "Caixa", type: "CAIXA", openingBalance: "abc" }),
    );
    expect(result.fieldErrors?.openingBalance).toBeTruthy();
    expect(mocks.db.bankAccount.create).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// CRM
// ---------------------------------------------------------------------------

describe("Etapa 5 — CRM", () => {
  it("rejeita oportunidade para cliente de outra empresa", async () => {
    mocks.db.customer.findFirst.mockResolvedValue(null);

    const result = await createOpportunityAction(
      {},
      formData({
        customerId: "cust_empresa_b",
        title: "Proposta anual",
        value: "5.000,00",
        probability: "40",
      }),
    );

    expect(result.fieldErrors?.customerId).toBeTruthy();
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "cust_empresa_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.crmOpportunity.create).not.toHaveBeenCalled();
  });

  it("rejeita responsável que não é membro ativo da empresa", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "cust_a" });
    mocks.db.membership.findFirst.mockResolvedValue(null);

    const result = await createOpportunityAction(
      {},
      formData({
        customerId: "cust_a",
        title: "Proposta",
        value: "100,00",
        probability: "20",
        ownerId: "user_empresa_b",
      }),
    );

    expect(result.fieldErrors?.ownerId).toBeTruthy();
    expect(mocks.db.crmOpportunity.create).not.toHaveBeenCalled();
  });

  it("cria oportunidade válida na empresa da sessão", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "cust_a" });
    mocks.db.membership.findFirst.mockResolvedValue({ userId: "user_b" });
    mocks.db.crmOpportunity.create.mockResolvedValue({ id: "opp_a" });

    const result = await createOpportunityAction(
      {},
      formData({
        customerId: "cust_a",
        title: "Manutenção mensal",
        value: "2.500,00",
        probability: "60",
        expectedCloseDate: "2026-12-30",
        ownerId: "user_b",
      }),
    );

    expect(result.success).toBeTruthy();
    expect(mocks.db.crmOpportunity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: COMPANY_A,
        customerId: "cust_a",
        valueCents: 250000,
        probability: 60,
        ownerId: "user_b",
        createdById: USER_A,
      }),
    });
  });

  it("muda estágio com update condicional e define closedAt em GANHO/PERDIDO", async () => {
    mocks.db.crmOpportunity.findFirst.mockResolvedValue({ id: "opp_a", stage: "PROPOSTA" });
    mocks.db.crmOpportunity.updateMany.mockResolvedValue({ count: 1 });

    await updateOpportunityStageAction(formData({ id: "opp_a", stage: "GANHO" }));

    expect(mocks.db.crmOpportunity.updateMany).toHaveBeenCalledWith({
      where: { id: "opp_a", companyId: COMPANY_A, stage: "PROPOSTA" },
      data: { stage: "GANHO", closedAt: expect.any(Date) },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "crm_opportunity.stage_changed" }),
    );

    // Mudança concorrente: o estágio atual já não é o lido — não sobrescreve.
    mocks.audit.mockClear();
    mocks.db.crmOpportunity.findFirst.mockResolvedValue({ id: "opp_a", stage: "PROPOSTA" });
    mocks.db.crmOpportunity.updateMany.mockResolvedValue({ count: 0 });
    await updateOpportunityStageAction(formData({ id: "opp_a", stage: "PERDIDO" }));
    expect(mocks.audit).not.toHaveBeenCalled();

    // Reabertura limpa closedAt.
    mocks.db.crmOpportunity.findFirst.mockResolvedValue({ id: "opp_a", stage: "GANHO" });
    mocks.db.crmOpportunity.updateMany.mockResolvedValue({ count: 1 });
    await updateOpportunityStageAction(formData({ id: "opp_a", stage: "NEGOCIACAO" }));
    expect(mocks.db.crmOpportunity.updateMany).toHaveBeenLastCalledWith({
      where: { id: "opp_a", companyId: COMPANY_A, stage: "GANHO" },
      data: { stage: "NEGOCIACAO", closedAt: null },
    });
  });

  it("não aplica tag quando cliente ou tag são de outra empresa", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "cust_a" });
    mocks.db.customerTag.findFirst.mockResolvedValue(null);

    await assignCustomerTagAction(formData({ customerId: "cust_a", tagId: "tag_empresa_b" }));

    expect(mocks.db.customerTag.findFirst).toHaveBeenCalledWith({
      where: { id: "tag_empresa_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.customerTagLink.create).not.toHaveBeenCalled();
  });

  it("não duplica vínculo de tag e remove apenas na empresa da sessão", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "cust_a" });
    mocks.db.customerTag.findFirst.mockResolvedValue({ id: "tag_a" });
    mocks.db.customerTagLink.findFirst.mockResolvedValue({ id: "link_existente" });

    await assignCustomerTagAction(formData({ customerId: "cust_a", tagId: "tag_a" }));
    expect(mocks.db.customerTagLink.create).not.toHaveBeenCalled();

    mocks.db.customerTagLink.deleteMany.mockResolvedValue({ count: 1 });
    await removeCustomerTagAction(formData({ customerId: "cust_a", tagId: "tag_a" }));
    expect(mocks.db.customerTagLink.deleteMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, customerId: "cust_a", tagId: "tag_a" },
    });
  });

  it("rejeita tag duplicada e cor inválida", async () => {
    mocks.db.customerTag.findFirst.mockResolvedValue({ id: "tag_dup" });
    const duplicated = await createCustomerTagAction({}, formData({ name: "VIP", color: "#112233" }));
    expect(duplicated.fieldErrors?.name).toBeTruthy();

    const invalidColor = await createCustomerTagAction({}, formData({ name: "Novo", color: "vermelho" }));
    expect(invalidColor.fieldErrors?.color).toBeTruthy();
    expect(mocks.db.customerTag.create).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Compras
// ---------------------------------------------------------------------------

describe("Etapa 5 — Compras", () => {
  const orderItems = JSON.stringify([
    { productId: "prod_a", description: "Parafuso", quantity: "3", unitCost: "10,00" },
  ]);

  it("funcionário não cria fornecedor, pedido nem recebe compra", async () => {
    mocks.requireModule.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const supplier = await createSupplierAction({}, formData({ name: "Fornecedor X" }));
    expect(supplier.error).toMatch(/restrita/i);

    const order = await createPurchaseOrderAction(
      {},
      formData({ supplierId: "sup_a", items: orderItems }),
    );
    expect(order.error).toMatch(/restrita/i);

    await receivePurchaseOrderAction(formData({ id: "po_a" }));
    await updatePurchaseOrderStatusAction(formData({ id: "po_a", status: "ENVIADO" }));
    await toggleSupplierAction(formData({ id: "sup_a" }));

    expect(mocks.db.supplier.create).not.toHaveBeenCalled();
    expect(mocks.db.purchaseOrder.create).not.toHaveBeenCalled();
    expect(mocks.db.purchaseOrder.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.supplier.updateMany).not.toHaveBeenCalled();
  });

  it("fornecedor duplicado na empresa é rejeitado", async () => {
    mocks.db.supplier.findFirst.mockResolvedValue({ id: "dup" });
    const result = await createSupplierAction({}, formData({ name: "ACME" }));
    expect(result.fieldErrors?.name).toBeTruthy();
    expect(mocks.db.supplier.findFirst).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, name: { equals: "ACME", mode: "insensitive" } },
      select: { id: true },
    });
    expect(mocks.db.supplier.create).not.toHaveBeenCalled();
  });

  it("rejeita pedido com produto de outra empresa antes da transação", async () => {
    mocks.db.supplier.findFirst.mockResolvedValue({ id: "sup_a" });
    mocks.db.product.findMany.mockResolvedValue([{ id: "prod_a" }]); // prod_b não pertence à empresa A

    const items = JSON.stringify([
      { productId: "prod_a", description: "A", quantity: "1", unitCost: "10,00" },
      { productId: "prod_b", description: "B", quantity: "1", unitCost: "20,00" },
    ]);
    const result = await createPurchaseOrderAction({}, formData({ supplierId: "sup_a", items }));

    expect(result.error).toMatch(/não pertencem/i);
    expect(mocks.db.product.findMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, id: { in: ["prod_a", "prod_b"] } },
      select: { id: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("cria pedido com numeração sequencial por empresa e itens com companyId", async () => {
    mocks.db.supplier.findFirst.mockResolvedValue({ id: "sup_a" });
    mocks.db.product.findMany.mockResolvedValue([{ id: "prod_a" }]);
    mocks.db.purchaseOrder.findFirst.mockResolvedValue({ number: 4 });
    mocks.db.purchaseOrder.create.mockResolvedValue({ id: "po_a", number: 5 });

    const result = await createPurchaseOrderAction(
      {},
      formData({ supplierId: "sup_a", items: orderItems, expectedDate: "2026-12-28" }),
    );

    expect(result.success).toContain("#5");
    const createArgs = mocks.db.purchaseOrder.create.mock.calls[0][0];
    expect(createArgs.data).toEqual(
      expect.objectContaining({
        companyId: COMPANY_A,
        number: 5,
        supplierId: "sup_a",
        totalCents: 3000,
        createdById: USER_A,
      }),
    );
    expect(createArgs.data.items.create).toEqual([
      {
        companyId: COMPANY_A,
        productId: "prod_a",
        description: "Parafuso",
        quantity: 3,
        unitCostCents: 1000,
        totalCents: 3000,
      },
    ]);
  });

  it("recebimento atualiza estoque e cria StockMovement de ENTRADA uma única vez", async () => {
    mocks.db.purchaseOrder.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.db.purchaseOrder.findFirst.mockResolvedValue({
      id: "po_a",
      number: 7,
      items: [
        { productId: "prod_a", description: "Parafuso", quantity: 3 },
        { productId: null, description: "Serviço avulso", quantity: 1 },
      ],
    });
    mocks.db.$queryRawUnsafe.mockResolvedValueOnce([{ quantity: 10 }]);
    mocks.db.stockMovement.create.mockResolvedValue({ id: "mov_a" });

    await receivePurchaseOrderAction(formData({ id: "po_a" }));

    expect(mocks.db.purchaseOrder.updateMany).toHaveBeenCalledWith({
      where: { id: "po_a", companyId: COMPANY_A, status: { in: ["RASCUNHO", "ENVIADO"] } },
      data: { status: "RECEBIDO", receivedAt: expect.any(Date) },
    });
    expect(mocks.db.$queryRawUnsafe).toHaveBeenCalledTimes(1);
    expect(mocks.db.$queryRawUnsafe.mock.calls[0].slice(1)).toEqual([3, "prod_a", COMPANY_A]);
    expect(mocks.db.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: COMPANY_A,
        productId: "prod_a",
        type: "ENTRADA",
        quantity: 3,
        previousQuantity: 7,
        newQuantity: 10,
        userId: USER_A,
      }),
    });
    expect(mocks.db.stockMovement.create.mock.calls[0][0].data.reason).toContain("#7");
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "purchase_order.received", companyId: COMPANY_A }),
    );

    // Segunda tentativa: pedido já saiu de RASCUNHO/ENVIADO — nada é movimentado.
    mocks.db.purchaseOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    mocks.db.$queryRawUnsafe.mockClear();
    mocks.db.stockMovement.create.mockClear();
    mocks.audit.mockClear();

    await receivePurchaseOrderAction(formData({ id: "po_a" }));
    expect(mocks.db.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(mocks.db.stockMovement.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("transição inválida de status é ignorada (ex.: receber via status ou cancelar recebido)", async () => {
    await updatePurchaseOrderStatusAction(formData({ id: "po_a", status: "RECEBIDO" }));
    expect(mocks.db.purchaseOrder.findFirst).not.toHaveBeenCalled();

    mocks.db.purchaseOrder.findFirst.mockResolvedValue({ id: "po_a", status: "RECEBIDO" });
    await updatePurchaseOrderStatusAction(formData({ id: "po_a", status: "CANCELADO" }));
    expect(mocks.db.purchaseOrder.updateMany).not.toHaveBeenCalled();

    mocks.db.purchaseOrder.findFirst.mockResolvedValue({ id: "po_a", status: "RASCUNHO" });
    mocks.db.purchaseOrder.updateMany.mockResolvedValue({ count: 1 });
    await updatePurchaseOrderStatusAction(formData({ id: "po_a", status: "ENVIADO" }));
    expect(mocks.db.purchaseOrder.updateMany).toHaveBeenCalledWith({
      where: { id: "po_a", companyId: COMPANY_A, status: "RASCUNHO" },
      data: { status: "ENVIADO" },
    });
  });

  it("rejeita itens com custo inválido ou lista vazia", async () => {
    const invalidCost = await createPurchaseOrderAction(
      {},
      formData({
        supplierId: "sup_a",
        items: JSON.stringify([{ productId: "", description: "Item", quantity: "1", unitCost: "abc" }]),
      }),
    );
    expect(invalidCost.error).toBeTruthy();
    expect(mocks.db.$transaction).not.toHaveBeenCalled();

    const empty = await createPurchaseOrderAction({}, formData({ supplierId: "sup_a", items: "[]" }));
    expect(empty.error).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// RH
// ---------------------------------------------------------------------------

describe("Etapa 5 — RH", () => {
  it("exige gestor e valida referências dentro da empresa", async () => {
    mocks.db.department.findFirst.mockResolvedValue(null);
    const positionResult = await createPositionAction(
      {},
      formData({ name: "Vendedor", departmentId: "dept_empresa_b" }),
    );
    expect(positionResult.fieldErrors?.departmentId).toBeTruthy();
    expect(mocks.db.department.findFirst).toHaveBeenCalledWith({
      where: { id: "dept_empresa_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.position.create).not.toHaveBeenCalled();

    mocks.db.membership.findFirst.mockResolvedValue(null);
    const profileResult = await upsertEmployeeProfileAction(
      {},
      formData({ userId: "user_empresa_b", contractType: "CLT" }),
    );
    expect(profileResult.fieldErrors?.userId).toBeTruthy();
    expect(mocks.db.membership.findFirst).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, userId: "user_empresa_b" },
      select: { userId: true },
    });
    expect(mocks.db.employeeProfile.upsert).not.toHaveBeenCalled();
  });

  it("salva perfil com salário em centavos sem gravar salário na auditoria", async () => {
    mocks.db.membership.findFirst.mockResolvedValue({ userId: "user_b" });
    mocks.db.department.findFirst.mockResolvedValue({ id: "dept_a" });
    mocks.db.position.findFirst.mockResolvedValue({ id: "pos_a" });
    mocks.db.employeeProfile.upsert.mockResolvedValue({ id: "profile_a" });

    const result = await upsertEmployeeProfileAction(
      {},
      formData({
        userId: "user_b",
        departmentId: "dept_a",
        positionId: "pos_a",
        admissionDate: "2026-01-10",
        contractType: "CLT",
        salary: "3.500,00",
        notes: "Turno manhã",
      }),
    );

    expect(result.success).toBeTruthy();
    expect(mocks.db.employeeProfile.upsert).toHaveBeenCalledWith({
      where: { companyId_userId: { companyId: COMPANY_A, userId: "user_b" } },
      create: expect.objectContaining({
        companyId: COMPANY_A,
        userId: "user_b",
        salaryCents: 350000,
        contractType: "CLT",
      }),
      update: expect.objectContaining({ salaryCents: 350000 }),
      select: { id: true },
    });
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("350000");
  });

  it("rejeita desligamento anterior à admissão", async () => {
    mocks.db.membership.findFirst.mockResolvedValue({ userId: "user_b" });
    const result = await upsertEmployeeProfileAction(
      {},
      formData({
        userId: "user_b",
        contractType: "CLT",
        admissionDate: "2026-06-01",
        terminationDate: "2026-05-01",
      }),
    );
    expect(result.fieldErrors?.terminationDate).toBeTruthy();
    expect(mocks.db.employeeProfile.upsert).not.toHaveBeenCalled();
  });

  it("rejeita departamento e cargo duplicados", async () => {
    mocks.db.department.findFirst.mockResolvedValue({ id: "dup" });
    const dept = await createDepartmentAction({}, formData({ name: "Comercial" }));
    expect(dept.fieldErrors?.name).toBeTruthy();
    expect(mocks.db.department.create).not.toHaveBeenCalled();

    mocks.db.department.findFirst.mockResolvedValue({ id: "dept_a" });
    mocks.db.position.findFirst.mockResolvedValue({ id: "dup" });
    const pos = await createPositionAction(
      {},
      formData({ name: "Vendedor", departmentId: "dept_a" }),
    );
    expect(pos.fieldErrors?.name).toBeTruthy();
    expect(mocks.db.position.create).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Documentos (upload, exclusão e download autenticado)
// ---------------------------------------------------------------------------

function documentForm(overrides: Record<string, string>, file?: { name: string; type: string; bytes: Buffer | string }) {
  const form = formData({ title: "Contrato", category: "CONTRATO", ...overrides });
  if (file) {
    const nodeFile = new NodeFile([file.bytes], file.name, { type: file.type });
    form.set("file", nodeFile as unknown as Blob);
  }
  return form;
}

describe("Etapa 5 — Documentos", () => {
  it("funcionário não envia nem exclui documentos", async () => {
    mocks.requireModule.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const upload = await uploadDocumentAction(
      {},
      documentForm({}, { name: "contrato.pdf", type: "application/pdf", bytes: "%PDF-1.4" }),
    );
    expect(upload.error).toMatch(/restrita/i);
    expect(mocks.db.document.create).not.toHaveBeenCalled();

    await deleteDocumentAction(formData({ id: "doc_a" }));
    expect(mocks.db.document.deleteMany).not.toHaveBeenCalled();
  });

  it("rejeita tipo não permitido, extensão divergente e arquivo ausente", async () => {
    const missing = await uploadDocumentAction({}, documentForm({}));
    expect(missing.fieldErrors?.file).toBeTruthy();

    const executable = await uploadDocumentAction(
      {},
      documentForm({}, { name: "virus.exe", type: "application/x-msdownload", bytes: "MZ" }),
    );
    expect(executable.fieldErrors?.file).toBeTruthy();

    const mismatched = await uploadDocumentAction(
      {},
      documentForm({}, { name: "nota.exe", type: "application/pdf", bytes: "%PDF" }),
    );
    expect(mismatched.fieldErrors?.file).toBeTruthy();
    expect(mocks.db.document.create).not.toHaveBeenCalled();
  });

  it("rejeita arquivo acima de 10 MB", async () => {
    const oversized = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);
    const result = await uploadDocumentAction(
      {},
      documentForm({}, { name: "grande.pdf", type: "application/pdf", bytes: oversized }),
    );
    expect(result.fieldErrors?.file).toMatch(/10 MB/);
    expect(mocks.db.document.create).not.toHaveBeenCalled();
  });

  it("armazena conteúdo com nome saneado e tamanho calculado no servidor", async () => {
    mocks.db.document.create.mockResolvedValue({ id: "doc_a" });

    const result = await uploadDocumentAction(
      {},
      documentForm(
        { description: "Contrato assinado", expiryDate: "2027-12-31" },
        { name: "..\\..\\pasta/contrato final.pdf", type: "application/pdf", bytes: "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n" },
      ),
    );

    expect(result.success).toBeTruthy();
    const data = mocks.db.document.create.mock.calls[0][0].data;
    expect(data).toEqual(
      expect.objectContaining({
        companyId: COMPANY_A,
        title: "Contrato",
        category: "CONTRATO",
        fileName: "contrato final.pdf",
        mimeType: "application/pdf",
        sizeBytes: Buffer.byteLength("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n"),
        createdById: USER_A,
      }),
    );
    expect(Buffer.isBuffer(data.content)).toBe(true);
    expect(data.expiryDate).toBeInstanceOf(Date);
    expect(data.fileName).not.toContain("..");
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("%PDF-1.7");
  });

  it("exclusão é filtrada pela empresa da sessão", async () => {
    mocks.db.document.deleteMany.mockResolvedValueOnce({ count: 1 });
    await deleteDocumentAction(formData({ id: "doc_a" }));
    expect(mocks.db.document.deleteMany).toHaveBeenCalledWith({
      where: { id: "doc_a", companyId: COMPANY_A },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "document.deleted", companyId: COMPANY_A }),
    );

    mocks.audit.mockClear();
    mocks.db.document.deleteMany.mockResolvedValueOnce({ count: 0 });
    await deleteDocumentAction(formData({ id: "doc_empresa_b" }));
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("download exige autenticação, módulo liberado e retorna 404 para documento de outra empresa", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    const unauthenticated = await downloadDocument(new Request("http://localhost/api/documents/doc_a"), {
      params: Promise.resolve({ id: "doc_a" }),
    });
    expect(unauthenticated.status).toBe(401);

    mocks.getSession.mockResolvedValueOnce(sessionOf("FUNCIONARIO", ["CRM"]));
    const forbidden = await downloadDocument(new Request("http://localhost/api/documents/doc_a"), {
      params: Promise.resolve({ id: "doc_a" }),
    });
    expect(forbidden.status).toBe(403);

    mocks.getSession.mockResolvedValueOnce(sessionOf("PROPRIETARIO"));
    mocks.db.document.findFirst.mockResolvedValueOnce(null);
    const notFound = await downloadDocument(new Request("http://localhost/api/documents/doc_empresa_b"), {
      params: Promise.resolve({ id: "doc_empresa_b" }),
    });
    expect(notFound.status).toBe(404);
    expect(mocks.db.document.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: "doc_empresa_b", companyId: COMPANY_A } }),
    );
  });

  it("download entrega anexo com cabeçalhos seguros e conteúdo do documento da empresa", async () => {
    const bytes = Buffer.from("%PDF-1.7 conteúdo");
    mocks.getSession.mockResolvedValue(sessionOf("FUNCIONARIO", ["DOCUMENTOS"]));
    mocks.db.document.findFirst.mockResolvedValue({
      fileName: "contrato ç.pdf",
      mimeType: "application/pdf",
      content: new Uint8Array(bytes),
      sizeBytes: bytes.byteLength,
    });

    const response = await downloadDocument(new Request("http://localhost/api/documents/doc_a"), {
      params: Promise.resolve({ id: "doc_a" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const disposition = response.headers.get("content-disposition") ?? "";
    expect(disposition).toMatch(/^attachment; filename="/);
    expect(disposition).toContain("filename*=UTF-8''");
    expect(await response.text()).toBe(bytes.toString("utf8"));
  });

  it("helpers de arquivo sanitizam caminhos e normalizam tipo/Content-Disposition", () => {
    expect(sanitizeDocumentFileName("..\\..\\dir/foto.PNG")).toBe("foto.PNG");
    expect(sanitizeDocumentFileName("")).toBe("documento");
    expect(sanitizeDocumentFileName("a\u0000b.pdf")).toBe("ab.pdf");
    expect(isAllowedDocumentType("application/pdf", "a.pdf")).toBe(true);
    expect(isAllowedDocumentType("application/pdf", "a.exe")).toBe(false);
    expect(isAllowedDocumentType("text/html", "a.pdf")).toBe(false);

    const disposition = contentDispositionAttachment("nota ç\"\r\n.pdf");
    expect(disposition).toMatch(/^attachment; filename="/);
    expect(disposition).toContain("filename*=UTF-8''");
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(disposition).not.toContain("\r");
  });
});
