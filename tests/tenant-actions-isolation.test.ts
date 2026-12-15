import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Isolamento multi-tenant nas Server Actions operacionais.
 *
 * Sessão = Empresa A. Em cada cenário, um ID da Empresa B (ou um companyId
 * adulterado no FormData) é enviado pelo "navegador". O banco é simulado de
 * forma "estrita": só encontra registros quando o filtro inclui a empresa A.
 * Assim, qualquer consulta sem companyId vinda da sessão falharia no teste.
 */

const mocks = vi.hoisted(() => {
  const db = {
    customer: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    reminder: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    quote: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    quoteItem: { deleteMany: vi.fn(), createMany: vi.fn() },
    workOrder: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    appointment: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    service: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    product: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    stockMovement: { create: vi.fn() },
    category: { findFirst: vi.fn(), create: vi.fn() },
    membership: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    user: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    session: { deleteMany: vi.fn() },
    companySettings: { findUnique: vi.fn() },
    $queryRawUnsafe: vi.fn(),
    $transaction: vi.fn(),
  };

  return {
    db,
    redirect: vi.fn(),
    revalidatePath: vi.fn(),
    audit: vi.fn(),
    notifyCompany: vi.fn(),
    upsertReminder: vi.fn(),
    requireModule: vi.fn(),
    requireManager: vi.fn(),
    requireActiveSubscription: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ db: mocks.db }));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirect(url);
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));

vi.mock("@/lib/services/notifications", () => ({
  notifyCompany: mocks.notifyCompany,
  upsertReminder: mocks.upsertReminder,
}));

vi.mock("@/lib/auth/guards", () => ({
  requireModule: mocks.requireModule,
  requireManager: mocks.requireManager,
}));

vi.mock("@/lib/auth/session", () => ({
  requireActiveSubscription: mocks.requireActiveSubscription,
  isManager: (role: string) => role === "PROPRIETARIO" || role === "ADMINISTRADOR",
  safeNextPath: (value: string | null | undefined, fallback: string) => value ?? fallback,
}));

import { createCustomerAction, registerContactAction, toggleMarketingAction, updateCustomerAction } from "@/app/(app)/clientes/actions";
import { completeReminderAction, createReminderAction, snoozeReminderAction } from "@/app/(app)/lembretes/actions";
import { createQuoteAction, updateQuoteAction, updateQuoteStatusAction } from "@/app/(app)/orcamentos/actions";
import { createWorkOrderAction, updateWorkOrderAction, updateWorkOrderStatusAction } from "@/app/(app)/ordens/actions";
import {
  createAppointmentAction,
  toggleServiceAction,
  updateAppointmentAction,
  updateAppointmentStatusAction,
} from "@/app/(app)/agenda/actions";
import {
  createProductAction,
  createStockMovementAction,
  toggleProductAction,
  updateProductAction,
} from "@/app/(app)/estoque/actions";
import { resetMemberPasswordAction, updateMemberAction } from "@/app/(app)/equipe/actions";

const COMPANY_A = "company_a";

type Role = "PROPRIETARIO" | "ADMINISTRADOR" | "FUNCIONARIO";

function sessionOf(role: Role = "PROPRIETARIO") {
  return {
    sessionId: "sess_a",
    user: {
      id: "user_a",
      name: "Ana",
      email: "ana@example.com",
      status: "ATIVO",
      isPlatformAdmin: false,
    },
    membership: {
      id: "mem_a",
      userId: "user_a",
      companyId: COMPANY_A,
      role,
      active: true,
      moduleAccess: ["AGENDA", "ORCAMENTOS", "CLIENTES", "ESTOQUE", "ORDENS", "RELATORIOS", "IA"],
      company: { id: COMPANY_A, name: "Empresa A", settings: null, modules: [] },
    },
    subscription: { id: "sub_a", companyId: COMPANY_A, status: "ATIVA" },
  };
}

function formData(entries: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) form.set(key, value);
  return form;
}

function configureTransaction() {
  mocks.db.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function"
      ? await (arg as (tx: unknown) => Promise<unknown>)(mocks.db)
      : Promise.all(arg as Promise<unknown>[]),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  configureTransaction();
  mocks.requireModule.mockResolvedValue(sessionOf());
  mocks.requireManager.mockResolvedValue(sessionOf());
  mocks.requireActiveSubscription.mockResolvedValue(sessionOf());
  mocks.audit.mockResolvedValue(undefined);
  mocks.notifyCompany.mockResolvedValue(undefined);
  mocks.upsertReminder.mockResolvedValue(undefined);
  mocks.revalidatePath.mockReturnValue(undefined);
  for (const method of [
    mocks.db.customer.findFirst,
    mocks.db.reminder.findFirst,
    mocks.db.quote.findFirst,
    mocks.db.quote.create,
    mocks.db.workOrder.findFirst,
    mocks.db.workOrder.create,
    mocks.db.appointment.findFirst,
    mocks.db.service.findFirst,
    mocks.db.product.findFirst,
    mocks.db.category.findFirst,
    mocks.db.membership.findFirst,
  ]) {
    method.mockResolvedValue(null);
  }
  for (const method of [
    mocks.db.customer.updateMany,
    mocks.db.customer.create,
    mocks.db.reminder.create,
    mocks.db.reminder.updateMany,
    mocks.db.quote.updateMany,
    mocks.db.quoteItem.deleteMany,
    mocks.db.quoteItem.createMany,
    mocks.db.workOrder.updateMany,
    mocks.db.appointment.updateMany,
    mocks.db.service.updateMany,
    mocks.db.product.updateMany,
    mocks.db.stockMovement.create,
    mocks.db.category.create,
    mocks.db.membership.updateMany,
    mocks.db.user.updateMany,
    mocks.db.session.deleteMany,
    mocks.db.$queryRawUnsafe,
  ]) {
    method.mockResolvedValue({ count: 1 });
  }
  mocks.db.customer.create.mockResolvedValue({ id: "customer_novo" });
});

describe("clientes", () => {
  it("updateCustomerAction ignora companyId adulterado e não altera cliente de outra empresa", async () => {
    const result = await updateCustomerAction(
      {},
      formData({
        id: "customer_b",
        companyId: "company_b",
        name: "Cliente Alterado",
        phone: "",
        email: "",
        notes: "",
      }),
    );

    expect(result).toEqual({ error: "Cliente não encontrado nesta empresa." });
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "customer_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.customer.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("não confirma alteração quando o update condicionado não atinge nenhuma linha", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "customer_a" });
    mocks.db.customer.updateMany.mockResolvedValue({ count: 0 });

    const result = await updateCustomerAction(
      {},
      formData({ id: "customer_a", name: "Cliente A", phone: "", email: "", notes: "" }),
    );

    expect(result).toEqual({ error: "Cliente não encontrado nesta empresa." });
    expect(mocks.db.customer.updateMany).toHaveBeenCalledWith({
      where: { id: "customer_a", companyId: COMPANY_A },
      data: expect.objectContaining({ name: "Cliente A" }),
    });
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("registerContactAction e toggleMarketingAction não tocam em cliente de outra empresa", async () => {
    await registerContactAction(formData({ id: "customer_b", companyId: "company_b" }));
    await toggleMarketingAction(formData({ id: "customer_b", companyId: "company_b" }));

    expect(mocks.db.customer.findFirst).toHaveBeenNthCalledWith(1, {
      where: { id: "customer_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.customer.findFirst).toHaveBeenNthCalledWith(2, {
      where: { id: "customer_b", companyId: COMPANY_A },
      select: { id: true, marketingOptIn: true },
    });
    expect(mocks.db.customer.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("createCustomerAction grava sempre na empresa da sessão", async () => {
    await expect(
      createCustomerAction(
        {},
        formData({ name: "Cliente Novo", phone: "", email: "", notes: "", companyId: "company_b" }),
      ),
    ).rejects.toThrow("NEXT_REDIRECT:/clientes/customer_novo?criado=1");

    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_A }),
      }),
    );
    expect(mocks.db.customer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ companyId: COMPANY_A, name: "Cliente Novo" }),
    });
    expect(mocks.db.customer.create.mock.calls[0][0].data.companyId).toBe(COMPANY_A);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: COMPANY_A, action: "customer.created", entityId: "customer_novo" }),
    );
  });
});

describe("lembretes", () => {
  it("createReminderAction ignora companyId do formulário", async () => {
    mocks.db.reminder.create.mockResolvedValue({ id: "rem_novo" });

    const result = await createReminderAction(
      {},
      formData({ title: "Ligar para cliente", priority: "MEDIA", companyId: "company_b" }),
    );

    expect(result).toEqual({ success: "Lembrete criado." });
    expect(mocks.db.reminder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: COMPANY_A,
        title: "Ligar para cliente",
        createdById: "user_a",
        assignedToId: "user_a",
      }),
    });
  });

  it("não altera lembrete de outra empresa, mesmo com id manipulado", async () => {
    await completeReminderAction(formData({ id: "reminder_b", companyId: "company_b" }));

    expect(mocks.db.reminder.findFirst).toHaveBeenCalledWith({
      where: { id: "reminder_b", companyId: COMPANY_A },
      select: { id: true, status: true, createdById: true, assignedToId: true },
    });
    expect(mocks.db.reminder.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("snooze também exige o lembrete na empresa ativa", async () => {
    await snoozeReminderAction(formData({ id: "reminder_b" }));

    expect(mocks.db.reminder.findFirst).toHaveBeenCalledWith({
      where: { id: "reminder_b", companyId: COMPANY_A },
      select: { id: true, dueAt: true, status: true, createdById: true, assignedToId: true },
    });
    expect(mocks.db.reminder.updateMany).not.toHaveBeenCalled();
  });

  it("funcionário não altera lembrete de outro integrante da mesma empresa", async () => {
    mocks.requireActiveSubscription.mockResolvedValue(sessionOf("FUNCIONARIO"));
    mocks.db.reminder.findFirst.mockResolvedValue({
      id: "rem_1",
      status: "PENDENTE",
      createdById: "user_b",
      assignedToId: "user_b",
    });

    await completeReminderAction(formData({ id: "rem_1" }));

    expect(mocks.db.reminder.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("orçamentos", () => {
  const items = JSON.stringify([{ description: "Serviço", quantity: "1", unitPrice: "100,00" }]);

  it("createQuoteAction recusa cliente de outra empresa e ignora companyId do formulário", async () => {
    const result = await createQuoteAction(
      {},
      formData({
        customerId: "customer_b",
        companyId: "company_b",
        discount: "",
        notes: "",
        items,
      }),
    );

    expect(result).toEqual({ fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } });
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "customer_b", companyId: COMPANY_A },
      select: { id: true, name: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.quote.create).not.toHaveBeenCalled();
  });

  it("updateQuoteAction não carrega orçamento de outra empresa", async () => {
    const result = await updateQuoteAction(
      {},
      formData({
        id: "quote_b",
        companyId: "company_b",
        customerId: "customer_b",
        discount: "",
        notes: "",
        items,
      }),
    );

    expect(result).toEqual({ error: "Orçamento não encontrado nesta empresa." });
    expect(mocks.db.quote.findFirst).toHaveBeenCalledWith({
      where: { id: "quote_b", companyId: COMPANY_A },
      include: { items: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.quote.updateMany).not.toHaveBeenCalled();
  });

  it("updateQuoteAction rejeita cliente de outra empresa ao editar orçamento próprio", async () => {
    mocks.db.quote.findFirst.mockResolvedValue({
      id: "quote_a",
      companyId: COMPANY_A,
      status: "RASCUNHO",
      createdById: "user_a",
      items: [],
    });

    const result = await updateQuoteAction(
      {},
      formData({
        id: "quote_a",
        customerId: "customer_b",
        discount: "",
        notes: "",
        items,
      }),
    );

    expect(result).toEqual({ fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } });
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "customer_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.quote.updateMany).not.toHaveBeenCalled();
  });

  it("updateQuoteStatusAction não altera nem notifica orçamento de outra empresa", async () => {
    const result = await updateQuoteStatusAction(
      {},
      formData({ id: "quote_b", status: "ENVIADO", companyId: "company_b" }),
    );

    expect(result).toEqual({ error: "Orçamento não encontrado." });
    expect(mocks.db.quote.findFirst).toHaveBeenCalledWith({
      where: { id: "quote_b", companyId: COMPANY_A },
      include: { customer: { select: { name: true } } },
    });
    expect(mocks.db.quote.updateMany).not.toHaveBeenCalled();
    expect(mocks.notifyCompany).not.toHaveBeenCalled();
    expect(mocks.upsertReminder).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("updateQuoteStatusAction não confirma status quando a gravação condicionada perde a corrida", async () => {
    mocks.db.quote.findFirst.mockResolvedValue({
      id: "quote_a",
      number: 1,
      companyId: COMPANY_A,
      status: "RASCUNHO",
      createdById: "user_a",
      customerId: "customer_a",
      customer: { name: "Cliente A" },
    });
    mocks.db.quote.updateMany.mockResolvedValue({ count: 0 });

    const result = await updateQuoteStatusAction({}, formData({ id: "quote_a", status: "ENVIADO" }));

    expect(result).toEqual({
      error: "O orçamento foi alterado por outra operação. Atualize a página e tente novamente.",
    });
    expect(mocks.db.quote.updateMany).toHaveBeenCalledWith({
      where: { id: "quote_a", companyId: COMPANY_A, status: "RASCUNHO" },
      data: expect.objectContaining({ status: "ENVIADO", sentAt: expect.any(Date) }),
    });
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("ordens de serviço", () => {
  const orderForm = {
    customerId: "customer_a",
    assigneeId: "",
    description: "Reparo completo do equipamento",
    dueDate: "",
    priority: "MEDIA",
    value: "150,00",
    notes: "",
  };

  it("createWorkOrderAction recusa cliente de outra empresa", async () => {
    const result = await createWorkOrderAction(
      {},
      formData({ ...orderForm, customerId: "customer_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } });
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "customer_b", companyId: COMPANY_A },
      select: { id: true, name: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("createWorkOrderAction recusa responsável que não é da equipe da empresa", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "customer_a", name: "Cliente A" });
    mocks.db.membership.findFirst.mockResolvedValue(null);

    const result = await createWorkOrderAction(
      {},
      formData({ ...orderForm, assigneeId: "user_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ fieldErrors: { assigneeId: "Responsável não encontrado na equipe." } });
    expect(mocks.db.membership.findFirst).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, userId: "user_b", active: true },
      select: { userId: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("updateWorkOrderAction não carrega OS de outra empresa", async () => {
    const result = await updateWorkOrderAction(
      {},
      formData({ ...orderForm, id: "order_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ error: "Ordem de serviço não encontrada nesta empresa." });
    expect(mocks.db.workOrder.findFirst).toHaveBeenCalledWith({
      where: { id: "order_b", companyId: COMPANY_A },
    });
    expect(mocks.db.workOrder.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("updateWorkOrderStatusAction não altera OS de outra empresa", async () => {
    const result = await updateWorkOrderStatusAction(
      {},
      formData({ id: "order_b", status: "EM_ANDAMENTO", companyId: "company_b" }),
    );

    expect(result).toEqual({ error: "Ordem de serviço não encontrada." });
    expect(mocks.db.workOrder.findFirst).toHaveBeenCalledWith({
      where: { id: "order_b", companyId: COMPANY_A },
      include: { customer: { select: { name: true } } },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.workOrder.updateMany).not.toHaveBeenCalled();
  });
});

describe("agenda", () => {
  const appointmentForm = {
    customerId: "customer_a",
    serviceId: "",
    employeeId: "",
    date: "2026-12-20",
    time: "10:00",
    durationMin: "60",
    price: "80,00",
    notes: "",
  };

  it("createAppointmentAction recusa cliente de outra empresa", async () => {
    const result = await createAppointmentAction(
      {},
      formData({ ...appointmentForm, customerId: "customer_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } });
    expect(mocks.db.customer.findFirst).toHaveBeenCalledWith({
      where: { id: "customer_b", companyId: COMPANY_A },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("createAppointmentAction recusa serviço de outra empresa", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "customer_a" });

    const result = await createAppointmentAction(
      {},
      formData({ ...appointmentForm, serviceId: "service_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ fieldErrors: { serviceId: "Serviço não encontrado." } });
    expect(mocks.db.service.findFirst).toHaveBeenCalledWith({
      where: { id: "service_b", companyId: COMPANY_A },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("createAppointmentAction recusa funcionário de outra empresa", async () => {
    mocks.db.customer.findFirst.mockResolvedValue({ id: "customer_a" });
    mocks.db.membership.findFirst.mockResolvedValue(null);

    const result = await createAppointmentAction(
      {},
      formData({ ...appointmentForm, employeeId: "user_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ fieldErrors: { employeeId: "Funcionário não encontrado." } });
    expect(mocks.db.membership.findFirst).toHaveBeenCalledWith({
      where: { userId: "user_b", companyId: COMPANY_A, active: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("updateAppointmentAction não carrega agendamento de outra empresa", async () => {
    const result = await updateAppointmentAction(
      {},
      formData({ ...appointmentForm, id: "appointment_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ error: "Agendamento não encontrado." });
    expect(mocks.db.appointment.findFirst).toHaveBeenCalledWith({
      where: { id: "appointment_b", companyId: COMPANY_A },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.appointment.updateMany).not.toHaveBeenCalled();
  });

  it("updateAppointmentStatusAction não altera agendamento de outra empresa", async () => {
    const result = await updateAppointmentStatusAction(
      {},
      formData({ id: "appointment_b", status: "CONFIRMADO", companyId: "company_b" }),
    );

    expect(result).toEqual({ error: "Agendamento não encontrado." });
    expect(mocks.db.appointment.findFirst).toHaveBeenCalledWith({
      where: { id: "appointment_b", companyId: COMPANY_A },
      include: { customer: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.appointment.updateMany).not.toHaveBeenCalled();
  });

  it("toggleServiceAction não ativa/desativa serviço de outra empresa", async () => {
    await toggleServiceAction(formData({ id: "service_b", companyId: "company_b" }));

    expect(mocks.db.service.findFirst).toHaveBeenCalledWith({
      where: { id: "service_b", companyId: COMPANY_A },
    });
    expect(mocks.db.service.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("estoque", () => {
  const productForm = {
    name: "Produto X",
    code: "",
    description: "",
    categoryId: "",
    minStock: "1",
    cost: "10,00",
    price: "20,00",
    supplier: "",
  };

  it("createProductAction recusa categoria de outra empresa", async () => {
    const result = await createProductAction(
      {},
      formData({ ...productForm, categoryId: "category_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ fieldErrors: { categoryId: "Categoria não encontrada." } });
    expect(mocks.db.category.findFirst).toHaveBeenCalledWith({
      where: { id: "category_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.product.create).not.toHaveBeenCalled();
  });

  it("updateProductAction não carrega produto de outra empresa", async () => {
    const result = await updateProductAction(
      {},
      formData({ ...productForm, id: "product_b", companyId: "company_b" }),
    );

    expect(result).toEqual({ error: "Produto não encontrado nesta empresa." });
    expect(mocks.db.product.findFirst).toHaveBeenCalledWith({
      where: { id: "product_b", companyId: COMPANY_A },
      select: { id: true },
    });
    expect(mocks.db.product.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("createStockMovementAction recusa produto de outra empresa sem iniciar transação", async () => {
    const result = await createStockMovementAction(
      {},
      formData({
        productId: "product_b",
        type: "ENTRADA",
        quantity: "2",
        reason: "Compra de reposição",
        companyId: "company_b",
      }),
    );

    expect(result).toEqual({ error: "Produto não encontrado nesta empresa." });
    expect(mocks.db.product.findFirst).toHaveBeenCalledWith({
      where: { id: "product_b", companyId: COMPANY_A },
      select: { id: true, name: true, minStock: true, supplier: true },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.stockMovement.create).not.toHaveBeenCalled();
  });

  it("toggleProductAction não ativa/desativa produto de outra empresa", async () => {
    await toggleProductAction(formData({ id: "product_b", companyId: "company_b" }));

    expect(mocks.db.product.findFirst).toHaveBeenCalledWith({
      where: { id: "product_b", companyId: COMPANY_A },
      select: { id: true, active: true },
    });
    expect(mocks.db.product.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("funcionário não cria produto mesmo informando dados válidos ou companyId alheio", async () => {
    mocks.requireModule.mockResolvedValue(sessionOf("FUNCIONARIO"));

    const result = await createProductAction(
      {},
      formData({ ...productForm, companyId: "company_b" }),
    );

    expect(result).toEqual({
      error: "Somente proprietário ou administrador pode alterar o cadastro de produtos e categorias.",
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.product.create).not.toHaveBeenCalled();
  });
});

describe("equipe", () => {
  it("updateMemberAction não carrega vínculo de outra empresa", async () => {
    const result = await updateMemberAction(
      {},
      formData({
        membershipId: "member_b",
        companyId: "company_b",
        role: "FUNCIONARIO",
        active: "on",
        module_AGENDA: "on",
      }),
    );

    expect(result).toEqual({ error: "Vínculo não encontrado nesta empresa." });
    expect(mocks.db.membership.findFirst).toHaveBeenCalledWith({
      where: { id: "member_b", companyId: COMPANY_A },
      include: { user: { select: { id: true, name: true } } },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.membership.updateMany).not.toHaveBeenCalled();
  });

  it("resetMemberPasswordAction não carrega vínculo de outra empresa", async () => {
    const result = await resetMemberPasswordAction(
      {},
      formData({
        membershipId: "member_b",
        companyId: "company_b",
        password: "SenhaMuitoForte123!",
      }),
    );

    expect(result).toEqual({ error: "Vínculo não encontrado nesta empresa." });
    expect(mocks.db.membership.findFirst).toHaveBeenCalledWith({
      where: { id: "member_b", companyId: COMPANY_A },
      include: {
        user: {
          select: {
            id: true,
            status: true,
            isPlatformAdmin: true,
            memberships: {
              where: { active: true, companyId: { not: COMPANY_A } },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.user.updateMany).not.toHaveBeenCalled();
  });

  it("gestor não redefine a senha global de quem também tem vínculo ativo em outra empresa", async () => {
    mocks.db.membership.findFirst.mockResolvedValue({
      id: "member_a2",
      companyId: COMPANY_A,
      userId: "user_shared",
      role: "FUNCIONARIO",
      active: true,
      user: {
        id: "user_shared",
        status: "ATIVO",
        isPlatformAdmin: false,
        memberships: [{ id: "member_b" }],
      },
    });

    const result = await resetMemberPasswordAction(
      {},
      formData({ membershipId: "member_a2", password: "SenhaMuitoForte123!" }),
    );

    expect(result).toEqual({
      error:
        "Esta conta também possui acesso ativo em outra empresa. Peça à pessoa para redefinir a senha pelo link de recuperação.",
    });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    expect(mocks.db.user.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.session.deleteMany).not.toHaveBeenCalled();
  });
});
