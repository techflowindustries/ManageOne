"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { parseMoneyCents, zonedDateTimeToUtc } from "@/lib/format";
import { purchaseOrderSchema, purchaseOrderStatusSchema, supplierSchema } from "@/lib/validation/business";
import { toFieldErrors } from "@/lib/validation/form";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import type { ActionState } from "@/lib/action-state";

const MAX_INT = 2_147_483_647;
const MAX_ITEMS_PAYLOAD = 200_000;

function revalidatePurchases() {
  revalidatePath("/compras");
  revalidatePath("/estoque");
  revalidatePath("/painel");
}

type ParsedOrder = {
  supplierId: string;
  expectedDate?: string;
  notes?: string;
  items: Array<{ productId?: string | null; description: string; quantity: number; unitCostCents: number; totalCents: number }>;
};

function parseOrderForm(formData: FormData):
  | { ok: true; data: ParsedOrder }
  | { ok: false; state: ActionState } {
  const rawItems = String(formData.get("items") ?? "");
  if (rawItems.length > MAX_ITEMS_PAYLOAD) {
    return { ok: false, state: { error: "Os itens do pedido excedem o limite permitido." } };
  }
  let itemsJson: unknown;
  try {
    itemsJson = JSON.parse(rawItems);
  } catch {
    return { ok: false, state: { error: "Itens do pedido inválidos." } };
  }
  if (!Array.isArray(itemsJson)) {
    return { ok: false, state: { error: "Itens do pedido inválidos." } };
  }

  const parsed = purchaseOrderSchema.safeParse({
    supplierId: formData.get("supplierId"),
    expectedDate: formData.get("expectedDate") ?? "",
    notes: formData.get("notes") ?? "",
    items: itemsJson,
  });
  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error.issues);
    // Erros de itens chegam como "items.0.campo" — devolve mensagem geral amigável.
    return { ok: false, state: { error: "Revise os itens do pedido.", fieldErrors } };
  }

  const items: ParsedOrder["items"] = [];
  for (let index = 0; index < parsed.data.items.length; index += 1) {
    const item = parsed.data.items[index];
    const unitCostCents = parseMoneyCents(item.unitCost);
    if (unitCostCents === null || unitCostCents < 0) {
      return {
        ok: false,
        state: { fieldErrors: { [`items.${index}.unitCost`]: "Custo unitário inválido." }, error: "Revise os itens do pedido." },
      };
    }
    const totalCents = unitCostCents * item.quantity;
    if (!Number.isSafeInteger(totalCents) || totalCents > MAX_INT) {
      return {
        ok: false,
        state: { fieldErrors: { [`items.${index}.quantity`]: "Valor total do item acima do limite." }, error: "Revise os itens do pedido." },
      };
    }
    items.push({
      productId: item.productId ?? null,
      description: item.description,
      quantity: item.quantity,
      unitCostCents,
      totalCents,
    });
  }

  const total = items.reduce((sum, item) => sum + item.totalCents, 0);
  if (!Number.isSafeInteger(total) || total > MAX_INT) {
    return { ok: false, state: { error: "Valor total do pedido acima do limite permitido." } };
  }

  return {
    ok: true,
    data: {
      supplierId: parsed.data.supplierId,
      expectedDate: parsed.data.expectedDate || undefined,
      notes: parsed.data.notes || undefined,
      items,
    },
  };
}

export async function createSupplierAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("COMPRAS");
  if (!isManager(session.membership.role)) {
    return { error: "Ação restrita a proprietário ou administrador." };
  }

  const parsed = supplierSchema.safeParse({
    name: formData.get("name"),
    document: formData.get("document") ?? "",
    phone: formData.get("phone") ?? "",
    email: formData.get("email") ?? "",
    notes: formData.get("notes") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const companyId = session.membership.companyId;
  const data = parsed.data;

  const duplicate = await db.supplier.findFirst({
    where: { companyId, name: { equals: data.name, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe um fornecedor com este nome." } };

  const supplier = await db.supplier.create({
    data: {
      companyId,
      name: data.name,
      document: data.document || null,
      phone: data.phone || null,
      email: data.email || null,
      notes: data.notes || null,
    },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "supplier.created",
    entity: "Supplier",
    entityId: supplier.id,
  });
  revalidatePurchases();
  return { success: "Fornecedor cadastrado." };
}

export async function createPurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("COMPRAS");
  if (!isManager(session.membership.role)) {
    return { error: "Ação restrita a proprietário ou administrador." };
  }

  const parsed = parseOrderForm(formData);
  if (!parsed.ok) return parsed.state;
  const data = parsed.data;
  const companyId = session.membership.companyId;

  const supplier = await db.supplier.findFirst({
    where: { id: data.supplierId, companyId, active: true },
    select: { id: true },
  });
  if (!supplier) return { fieldErrors: { supplierId: "Fornecedor não encontrado nesta empresa." } };

  // Produtos vinculados precisam ser da mesma empresa.
  const productIds = Array.from(new Set(data.items.map((item) => item.productId).filter(Boolean))) as string[];
  if (productIds.length > 0) {
    const products = await db.product.findMany({
      where: { companyId, id: { in: productIds } },
      select: { id: true },
    });
    if (products.length !== productIds.length) {
      return { error: "Um ou mais produtos selecionados não pertencem a esta empresa." };
    }
  }

  const totalCents = data.items.reduce((sum, item) => sum + item.totalCents, 0);

  // Número sequencial por empresa; em corrida, tenta novamente em caso de colisão.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const order = await db.$transaction(async (tx) => {
        const last = await tx.purchaseOrder.findFirst({
          where: { companyId },
          orderBy: { number: "desc" },
          select: { number: true },
        });
        const number = (last?.number ?? 0) + 1;
        return tx.purchaseOrder.create({
          data: {
            companyId,
            number,
            supplierId: supplier.id,
            totalCents,
            expectedAt: data.expectedDate ? zonedDateTimeToUtc(data.expectedDate, "23:59") : null,
            notes: data.notes || null,
            createdById: session.user.id,
            items: {
              create: data.items.map((item) => ({
                companyId,
                productId: item.productId ?? null,
                description: item.description,
                quantity: item.quantity,
                unitCostCents: item.unitCostCents,
                totalCents: item.totalCents,
              })),
            },
          },
          select: { id: true, number: true },
        });
      });

      await audit({
        companyId,
        actorUserId: session.user.id,
        action: "purchase_order.created",
        entity: "PurchaseOrder",
        entityId: order.id,
        metadata: { number: order.number, totalCents },
      });
      revalidatePurchases();
      return { success: `Pedido de compra #${order.number} criado.` };
    } catch (error) {
      if (isUniqueConstraintError(error) && attempt < 2) continue;
      return { error: "Não foi possível criar o pedido de compra." };
    }
  }
  return { error: "Não foi possível criar o pedido de compra." };
}

export async function updatePurchaseOrderStatusAction(formData: FormData): Promise<void> {
  const session = await requireModule("COMPRAS");
  if (!isManager(session.membership.role)) return;

  const parsed = purchaseOrderStatusSchema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
  });
  if (!parsed.success) return;

  const companyId = session.membership.companyId;
  const nextStatus = parsed.data.status;
  if (nextStatus === "RECEBIDO") return; // recebimento só pela ação transacional

  const current = await db.purchaseOrder.findFirst({
    where: { id: parsed.data.id, companyId },
    select: { id: true, status: true },
  });
  if (!current) return;

  const allowed =
    (current.status === "RASCUNHO" && nextStatus === "ENVIADO") ||
    ((current.status === "RASCUNHO" || current.status === "ENVIADO") && nextStatus === "CANCELADO");
  if (!allowed) return;

  const changed = await db.purchaseOrder.updateMany({
    where: { id: current.id, companyId, status: current.status },
    data: { status: nextStatus },
  });
  if (changed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "purchase_order.status_changed",
    entity: "PurchaseOrder",
    entityId: current.id,
    metadata: { from: current.status, to: nextStatus },
  });
  revalidatePurchases();
}

export async function receivePurchaseOrderAction(formData: FormData): Promise<void> {
  const session = await requireModule("COMPRAS");
  if (!isManager(session.membership.role)) return;

  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const companyId = session.membership.companyId;

  const result = await db.$transaction(async (tx) => {
    // Reivindica o recebimento de forma condicional: só um recebimento vence.
    const claimed = await tx.purchaseOrder.updateMany({
      where: { id, companyId, status: { in: ["RASCUNHO", "ENVIADO"] } },
      data: { status: "RECEBIDO", receivedAt: new Date() },
    });
    if (claimed.count !== 1) return { ok: false as const, reason: "already_processed" as const };

    const order = await tx.purchaseOrder.findFirst({
      where: { id, companyId },
      select: {
        id: true,
        number: true,
        items: { select: { productId: true, description: true, quantity: true } },
      },
    });
    if (!order) throw new Error("missing_order");

    for (const item of order.items) {
      if (!item.productId) continue;
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) continue;

      // Atualização atômica do saldo com bloqueio implícito da linha.
      const rows = await tx.$queryRawUnsafe<Array<{ quantity: number }>>(
        [
          'UPDATE "Product" SET "quantity" = "quantity" + $1, "updatedAt" = NOW()',
          'WHERE "id" = $2 AND "companyId" = $3',
          '  AND "quantity" + $1 BETWEEN -1000000 AND 1000000',
          'RETURNING "quantity"',
        ].join(" "),
        item.quantity,
        item.productId,
        companyId,
      );
      if (rows.length !== 1) throw new Error("stock_update_failed");
      const newQuantity = rows[0].quantity;
      const previousQuantity = newQuantity - item.quantity;

      await tx.stockMovement.create({
        data: {
          companyId,
          productId: item.productId,
          type: "ENTRADA",
          quantity: item.quantity,
          previousQuantity,
          newQuantity,
          reason: `Recebimento do pedido de compra #${order.number}`,
          userId: session.user.id,
        },
      });
    }

    return { ok: true as const, number: order.number };
  });

  if (!result.ok) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "purchase_order.received",
    entity: "PurchaseOrder",
    entityId: id,
    metadata: { number: result.number },
  });
  revalidatePurchases();
  revalidatePath("/estoque");
  revalidatePath("/lembretes");
}

export async function toggleSupplierAction(formData: FormData): Promise<void> {
  const session = await requireModule("COMPRAS");
  if (!isManager(session.membership.role)) return;

  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const companyId = session.membership.companyId;

  const supplier = await db.supplier.findFirst({
    where: { id, companyId },
    select: { id: true, active: true },
  });
  if (!supplier) return;

  const updated = await db.supplier.updateMany({
    where: { id, companyId, active: supplier.active },
    data: { active: !supplier.active },
  });
  if (updated.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "supplier.toggled",
    entity: "Supplier",
    entityId: id,
    metadata: { active: !supplier.active },
  });
  revalidatePurchases();
}
