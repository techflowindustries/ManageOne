"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { parseMoneyCents, zonedDateTimeToUtc } from "@/lib/format";
import {
  bankAccountSchema,
  costCenterSchema,
  financialCategorySchema,
  financialEntrySchema,
} from "@/lib/validation/business";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";

const MAX_INT = 2_147_483_647;

function revalidateFinance() {
  revalidatePath("/financeiro");
  revalidatePath("/painel");
}

/** Financeiro: leitura liberada pelo módulo; mutações restritas a gestores. */
async function requireFinanceAccess() {
  const session = await requireModule("FINANCEIRO");
  return { session, canManage: isManager(session.membership.role) };
}

export async function createFinancialCategoryAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { session, canManage } = await requireFinanceAccess();
  if (!canManage) return { error: "Ação restrita a proprietário ou administrador." };

  const parsed = financialCategorySchema.safeParse({
    name: formData.get("name"),
    kind: formData.get("kind"),
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const companyId = session.membership.companyId;
  const duplicate = await db.financialCategory.findFirst({
    where: { companyId, name: parsed.data.name, kind: parsed.data.kind },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe uma categoria com este nome e tipo." } };

  const category = await db.financialCategory.create({
    data: { companyId, name: parsed.data.name, kind: parsed.data.kind },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "financial_category.created",
    entity: "FinancialCategory",
    entityId: category.id,
  });
  revalidateFinance();
  return { success: "Categoria criada." };
}

export async function createCostCenterAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { session, canManage } = await requireFinanceAccess();
  if (!canManage) return { error: "Ação restrita a proprietário ou administrador." };

  const parsed = costCenterSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const companyId = session.membership.companyId;
  const duplicate = await db.costCenter.findFirst({
    where: { companyId, name: parsed.data.name },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe um centro de custo com este nome." } };

  const costCenter = await db.costCenter.create({
    data: { companyId, name: parsed.data.name },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "cost_center.created",
    entity: "CostCenter",
    entityId: costCenter.id,
  });
  revalidateFinance();
  return { success: "Centro de custo criado." };
}

export async function createBankAccountAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { session, canManage } = await requireFinanceAccess();
  if (!canManage) return { error: "Ação restrita a proprietário ou administrador." };

  const parsed = bankAccountSchema.safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    openingBalance: formData.get("openingBalance") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const openingBalanceCents = parseMoneyCents(parsed.data.openingBalance);
  if (openingBalanceCents === null || openingBalanceCents > MAX_INT) {
    return { fieldErrors: { openingBalance: "Saldo inicial inválido." } };
  }

  const companyId = session.membership.companyId;
  const duplicate = await db.bankAccount.findFirst({
    where: { companyId, name: parsed.data.name },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe uma conta com este nome." } };

  const account = await db.bankAccount.create({
    data: {
      companyId,
      name: parsed.data.name,
      type: parsed.data.type,
      openingBalanceCents,
    },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "bank_account.created",
    entity: "BankAccount",
    entityId: account.id,
  });
  revalidateFinance();
  return { success: "Conta criada." };
}

export async function createFinancialEntryAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { session, canManage } = await requireFinanceAccess();
  if (!canManage) return { error: "Ação restrita a proprietário ou administrador." };

  const parsed = financialEntrySchema.safeParse({
    kind: formData.get("kind"),
    description: formData.get("description"),
    amount: formData.get("amount"),
    dueDate: formData.get("dueDate"),
    categoryId: formData.get("categoryId") ?? "",
    costCenterId: formData.get("costCenterId") ?? "",
    bankAccountId: formData.get("bankAccountId") ?? "",
    customerId: formData.get("customerId") ?? "",
    supplierId: formData.get("supplierId") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const amountCents = parseMoneyCents(data.amount);
  if (amountCents === null || amountCents <= 0) {
    return { fieldErrors: { amount: "Informe um valor maior que zero." } };
  }
  if (amountCents > MAX_INT) {
    return { fieldErrors: { amount: "Valor acima do limite permitido." } };
  }

  const companyId = session.membership.companyId;

  // Toda referência recebida do formulário é revalidada dentro da empresa da sessão.
  if (data.categoryId) {
    const category = await db.financialCategory.findFirst({
      where: { id: data.categoryId, companyId, kind: data.kind },
      select: { id: true },
    });
    if (!category) {
      return { fieldErrors: { categoryId: "Categoria não encontrada para este tipo nesta empresa." } };
    }
  }
  if (data.costCenterId) {
    const costCenter = await db.costCenter.findFirst({
      where: { id: data.costCenterId, companyId },
      select: { id: true },
    });
    if (!costCenter) return { fieldErrors: { costCenterId: "Centro de custo não encontrado nesta empresa." } };
  }
  if (data.bankAccountId) {
    const account = await db.bankAccount.findFirst({
      where: { id: data.bankAccountId, companyId },
      select: { id: true },
    });
    if (!account) return { fieldErrors: { bankAccountId: "Conta não encontrada nesta empresa." } };
  }
  if (data.customerId) {
    const customer = await db.customer.findFirst({
      where: { id: data.customerId, companyId },
      select: { id: true },
    });
    if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };
  }
  if (data.supplierId) {
    const supplier = await db.supplier.findFirst({
      where: { id: data.supplierId, companyId },
      select: { id: true },
    });
    if (!supplier) return { fieldErrors: { supplierId: "Fornecedor não encontrado nesta empresa." } };
  }

  const entry = await db.financialEntry.create({
    data: {
      companyId,
      kind: data.kind,
      description: data.description,
      amountCents,
      dueDate: zonedDateTimeToUtc(data.dueDate, "23:59"),
      categoryId: data.categoryId || null,
      costCenterId: data.costCenterId || null,
      bankAccountId: data.bankAccountId || null,
      customerId: data.customerId || null,
      supplierId: data.supplierId || null,
      createdById: session.user.id,
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "financial_entry.created",
    entity: "FinancialEntry",
    entityId: entry.id,
    metadata: { kind: data.kind, amountCents },
  });

  revalidateFinance();
  return { success: "Conta lançada." };
}

export async function settleFinancialEntryAction(formData: FormData): Promise<void> {
  const { session, canManage } = await requireFinanceAccess();
  if (!canManage) return;
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const companyId = session.membership.companyId;
  const now = new Date();
  // Update condicional: só quita o que ainda está PENDENTE na empresa da sessão.
  const changed = await db.financialEntry.updateMany({
    where: { id, companyId, status: "PENDENTE" },
    data: { status: "PAGO", paidAt: now },
  });
  if (changed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "financial_entry.settled",
    entity: "FinancialEntry",
    entityId: id,
  });
  revalidateFinance();
}

export async function cancelFinancialEntryAction(formData: FormData): Promise<void> {
  const { session, canManage } = await requireFinanceAccess();
  if (!canManage) return;
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const companyId = session.membership.companyId;
  const changed = await db.financialEntry.updateMany({
    where: { id, companyId, status: "PENDENTE" },
    data: { status: "CANCELADO" },
  });
  if (changed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "financial_entry.cancelled",
    entity: "FinancialEntry",
    entityId: id,
  });
  revalidateFinance();
}
