"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { productSchema, stockMovementSchema } from "@/lib/validation/operations";
import { parseCents } from "@/lib/format";
import { toFieldErrors } from "@/lib/validation/form";
import { notifyCompany, upsertReminder } from "@/lib/services/notifications";
import type { ActionState } from "@/lib/action-state";
import type { StockMovementType } from "@prisma/client";

function productInput(formData: FormData) {
  return {
    name: formData.get("name"),
    code: formData.get("code") ?? "",
    description: formData.get("description") ?? "",
    categoryId: formData.get("categoryId") ?? "",
    minStock: formData.get("minStock") ?? 0,
    cost: formData.get("cost") ?? "",
    price: formData.get("price") ?? "",
    supplier: formData.get("supplier") ?? "",
  };
}

export async function createProductAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ESTOQUE");
  const companyId = session.membership.companyId;
  const parsed = productSchema.safeParse(productInput(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  if (data.categoryId) {
    const category = await db.category.findFirst({ where: { id: data.categoryId, companyId }, select: { id: true } });
    if (!category) return { fieldErrors: { categoryId: "Categoria não encontrada." } };
  }

  const costCents = parseCents(data.cost) ?? 0;
  const priceCents = parseCents(data.price) ?? 0;

  const initialQuantity = Number(formData.get("quantity") ?? 0);
  if (!Number.isInteger(initialQuantity) || initialQuantity < 0) {
    return { fieldErrors: { quantity: "Quantidade inicial inválida." } };
  }

  let productId: string | null = null;

  try {
    const product = await db.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          companyId,
          name: data.name,
          code: data.code || null,
          description: data.description || null,
          categoryId: data.categoryId ?? null,
          minStock: data.minStock,
          costCents,
          priceCents,
          supplier: data.supplier || null,
          quantity: initialQuantity,
        },
      });

      if (initialQuantity > 0) {
        await tx.stockMovement.create({
          data: {
            companyId,
            productId: created.id,
            type: "ENTRADA",
            quantity: initialQuantity,
            previousQuantity: 0,
            newQuantity: initialQuantity,
            reason: "Saldo inicial de cadastro",
            userId: session.user.id,
          },
        });
      }

      return created;
    });

    await audit({
      companyId,
      actorUserId: session.user.id,
      action: "product.created",
      entity: "Product",
      entityId: product.id,
      metadata: { initialQuantity },
    });

    productId = product.id;
  } catch {
    return { error: "Não foi possível cadastrar o produto. Verifique se o código já existe." };
  }

  // O redirect fica FORA do try: ele sinaliza o fim da action lançando um erro
  // interno do Next (NEXT_REDIRECT), que um catch genérico transformaria em
  // "falha ao cadastrar" mesmo com o produto já gravado no banco.
  revalidatePath("/estoque");
  revalidatePath("/painel");
  redirect(`/estoque/${productId}?criado=1`);
}

export async function updateProductAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ESTOQUE");
  const companyId = session.membership.companyId;
  const id = String(formData.get("id") ?? "");

  const existing = await db.product.findFirst({ where: { id, companyId }, select: { id: true } });
  if (!existing) return { error: "Produto não encontrado nesta empresa." };

  const parsed = productSchema.safeParse(productInput(formData));
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  if (data.categoryId) {
    const category = await db.category.findFirst({ where: { id: data.categoryId, companyId }, select: { id: true } });
    if (!category) return { fieldErrors: { categoryId: "Categoria não encontrada." } };
  }

  try {
    await db.product.update({
      where: { id },
      data: {
        name: data.name,
        code: data.code || null,
        description: data.description || null,
        categoryId: data.categoryId ?? null,
        minStock: data.minStock,
        costCents: parseCents(data.cost) ?? 0,
        priceCents: parseCents(data.price) ?? 0,
        supplier: data.supplier || null,
      },
    });
  } catch {
    return { error: "Não foi possível salvar. Verifique se o código já pertence a outro produto." };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "product.updated",
    entity: "Product",
    entityId: id,
  });

  revalidatePath("/estoque");
  revalidatePath(`/estoque/${id}`);
  redirect(`/estoque/${id}?salvo=1`);
}

export async function createStockMovementAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ESTOQUE");
  const companyId = session.membership.companyId;

  const parsed = stockMovementSchema.safeParse({
    productId: formData.get("productId"),
    type: formData.get("type"),
    quantity: formData.get("quantity"),
    reason: formData.get("reason"),
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const product = await db.product.findFirst({ where: { id: data.productId, companyId } });
  if (!product) return { error: "Produto não encontrado nesta empresa." };

  const type = data.type as StockMovementType;
  let newQuantity: number;

  if (type === "ENTRADA") {
    if (data.quantity <= 0) return { fieldErrors: { quantity: "Informe uma quantidade maior que zero." } };
    newQuantity = product.quantity + data.quantity;
  } else if (type === "SAIDA") {
    if (data.quantity <= 0) return { fieldErrors: { quantity: "Informe uma quantidade maior que zero." } };
    newQuantity = product.quantity - data.quantity;
  } else {
    newQuantity = data.quantity;
  }

  if (newQuantity < 0) {
    const settings = await db.companySettings.findUnique({ where: { companyId }, select: { allowNegativeStock: true } });
    if (!settings?.allowNegativeStock) {
      return { fieldErrors: { quantity: `Saldo insuficiente: disponível ${product.quantity}.` } };
    }
  }

  if (newQuantity < -1_000_000) return { fieldErrors: { quantity: "Quantidade acima do limite permitido." } };
  if (newQuantity > 1_000_000) return { fieldErrors: { quantity: "Quantidade acima do limite permitido." } };

  await db.$transaction(async (tx) => {
    await tx.product.update({ where: { id: product.id }, data: { quantity: newQuantity } });
    await tx.stockMovement.create({
      data: {
        companyId,
        productId: product.id,
        type,
        quantity: data.quantity,
        previousQuantity: product.quantity,
        newQuantity,
        reason: data.reason,
        userId: session.user.id,
      },
    });
  });

  const crossedLowStock = product.quantity > product.minStock && newQuantity <= product.minStock && product.minStock > 0;
  if (crossedLowStock) {
    await notifyCompany({
      companyId,
      type: "ESTOQUE",
      title: "Estoque mínimo atingido",
      message: `${product.name} está com ${newQuantity} unidade(s); mínimo definido: ${product.minStock}.`,
      link: `/estoque/${product.id}`,
      priority: "ALTA",
    });
    await upsertReminder({
      companyId,
      sourceKey: `stock-low:${product.id}`,
      type: "ESTOQUE",
      title: `Repor estoque: ${product.name}`,
      description: `Saldo ${newQuantity}, mínimo ${product.minStock}. Providencie a compra com ${product.supplier ?? "o fornecedor"}.`,
      priority: "ALTA",
      relatedType: "Product",
      relatedId: product.id,
      createdById: session.user.id,
    });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "stock.movement_created",
    entity: "Product",
    entityId: product.id,
    metadata: { type, quantity: data.quantity, previousQuantity: product.quantity, newQuantity },
  });

  revalidatePath("/estoque");
  revalidatePath(`/estoque/${product.id}`);
  revalidatePath("/painel");
  revalidatePath("/lembretes");
  revalidatePath("/notificacoes");
  return { success: `Movimentação registrada. Novo saldo: ${newQuantity}.` };
}

export async function toggleProductAction(formData: FormData): Promise<void> {
  const session = await requireModule("ESTOQUE");
  const id = String(formData.get("id") ?? "");
  const companyId = session.membership.companyId;

  const product = await db.product.findFirst({ where: { id, companyId }, select: { id: true, active: true } });
  if (!product) return;

  await db.product.update({ where: { id }, data: { active: !product.active } });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "product.toggled",
    entity: "Product",
    entityId: id,
    metadata: { active: !product.active },
  });

  revalidatePath("/estoque");
  revalidatePath(`/estoque/${id}`);
}

export async function createCategoryAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ESTOQUE");
  const companyId = session.membership.companyId;
  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2) return { fieldErrors: { name: "Informe um nome com pelo menos 2 caracteres." } };
  if (name.length > 60) return { fieldErrors: { name: "Nome muito longo." } };

  const existing = await db.category.findFirst({ where: { companyId, name: { equals: name, mode: "insensitive" } } });
  if (existing) return { fieldErrors: { name: "Já existe uma categoria com este nome." } };

  const category = await db.category.create({ data: { companyId, name } });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "category.created",
    entity: "Category",
    entityId: category.id,
  });

  revalidatePath("/estoque/categorias");
  revalidatePath("/estoque");
  return { success: "Categoria criada." };
}
