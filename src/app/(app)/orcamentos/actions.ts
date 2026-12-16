"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { quoteSchema, quoteStatusSchema } from "@/lib/validation/operations";
import { parseCents, parseMoneyCents, zonedDateTimeToUtc } from "@/lib/format";
import { notifyCompany, upsertReminder } from "@/lib/services/notifications";
import { isManager } from "@/lib/auth/session";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";
import type { QuoteStatus } from "@prisma/client";

type RawItem = { description?: unknown; quantity?: unknown; unitPrice?: unknown };

const MAX_ITEMS_PAYLOAD = 200_000;
const MAX_INT = 2_147_483_647;

function parseItems(formData: FormData): { items?: unknown[]; error?: string } {
  const raw = String(formData.get("items") ?? "");
  if (raw.length > MAX_ITEMS_PAYLOAD) {
    return { error: "Os itens do orçamento excedem o limite permitido." };
  }
  try {
    const parsed = JSON.parse(raw) as RawItem[];
    if (!Array.isArray(parsed)) return { error: "Itens inválidos." };
    return {
      items: parsed.map((item) => ({
        description: String(item.description ?? ""),
        quantity: String(item.quantity ?? ""),
        unitPrice: String(item.unitPrice ?? ""),
      })),
    };
  } catch {
    return { error: "Não foi possível ler os itens do orçamento." };
  }
}

function quoteInput(formData: FormData) {
  return {
    customerId: formData.get("customerId"),
    validUntil: formData.get("validUntil") ?? "",
    discount: formData.get("discount") ?? "",
    notes: formData.get("notes") ?? "",
  };
}

function computeTotals(items: { description: string; quantity: number; unitPriceCents: number }[], discountCents: number) {
  const subtotalCents = items.reduce((sum, item) => sum + Math.round(item.quantity * item.unitPriceCents), 0);
  const safeDiscount = Math.min(Math.max(discountCents, 0), subtotalCents);
  return { subtotalCents, discountCents: safeDiscount, totalCents: subtotalCents - safeDiscount };
}

function validateItems(rawItems: { description: string; quantity: number; unitPrice: string }[]) {
  const normalized: { description: string; quantity: number; unitPriceCents: number }[] = [];
  for (const item of rawItems) {
    // A quantidade já chega como número do schema (z.coerce.number), então não
    // passe por parseQuantity: ele espera texto e quebra se receber número.
    const quantity = item.quantity;
    const unitPriceCents = parseCents(item.unitPrice);
    if (!item.description || !Number.isFinite(quantity) || quantity <= 0 || unitPriceCents === null || unitPriceCents < 0) {
      return null;
    }
    normalized.push({ description: item.description, quantity, unitPriceCents });
  }
  return normalized.length > 0 ? normalized : null;
}

export async function createQuoteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ORCAMENTOS");
  const companyId = session.membership.companyId;
  const parsedItems = parseItems(formData);
  if (parsedItems.error || !parsedItems.items) return { error: parsedItems.error ?? "Adicione pelo menos um item." };

  const parsed = quoteSchema.safeParse({
    ...quoteInput(formData),
    items: parsedItems.items,
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const customer = await db.customer.findFirst({
    where: { id: parsed.data.customerId, companyId },
    select: { id: true, name: true },
  });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  const items = validateItems(parsed.data.items);
  if (!items) return { fieldErrors: { items: "Verifique descrição, quantidade e valor de cada item." } };

  const discountCents = parseMoneyCents(parsed.data.discount);
  if (discountCents === null) return { fieldErrors: { discount: "Desconto inválido." } };

  const totals = computeTotals(items, discountCents);
  if (discountCents > totals.subtotalCents) return { fieldErrors: { discount: "Desconto maior que o subtotal." } };
  if (totals.subtotalCents > MAX_INT || totals.totalCents > MAX_INT) {
    return { fieldErrors: { items: "O valor total do orçamento excede o limite permitido." } };
  }

  const validUntil = parsed.data.validUntil ? zonedDateTimeToUtc(parsed.data.validUntil, "23:59") : null;
  let quote;
  try {
    quote = await db.$transaction(async (tx) => {
      // Bloqueio por empresa evita números duplicados em criações simultâneas.
      await tx.$queryRawUnsafe('SELECT "id" FROM "Company" WHERE "id" = $1 FOR UPDATE', companyId);
      const last = await tx.quote.findFirst({
        where: { companyId },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      const number = (last?.number ?? 0) + 1;
      return tx.quote.create({
        data: {
          companyId,
          number,
          customerId: customer.id,
          validUntil,
          notes: parsed.data.notes || null,
          subtotalCents: totals.subtotalCents,
          discountCents: totals.discountCents,
          totalCents: totals.totalCents,
          createdById: session.user.id,
          items: {
            create: items.map((item) => ({
              description: item.description,
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              totalCents: Math.round(item.quantity * item.unitPriceCents),
            })),
          },
        },
      });
    });
  } catch {
    return { error: "Não foi possível salvar o orçamento. Tente novamente." };
  }
  const number = quote.number;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "quote.created",
    entity: "Quote",
    entityId: quote.id,
    metadata: { number, totalCents: totals.totalCents },
  });

  revalidatePath("/orcamentos");
  revalidatePath("/painel");
  redirect(`/orcamentos/${quote.id}?criado=1`);
}

export async function updateQuoteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ORCAMENTOS");
  const companyId = session.membership.companyId;
  const id = String(formData.get("id") ?? "");

  const existing = await db.quote.findFirst({ where: { id, companyId }, include: { items: true } });
  if (!existing) return { error: "Orçamento não encontrado nesta empresa." };
  if (!isManager(session.membership.role) && existing.createdById !== session.user.id) {
    return { error: "Você não tem permissão para editar este orçamento." };
  }
  if (existing.status === "APROVADO" || existing.status === "RECUSADO") {
    return { error: "Orçamentos aprovados ou recusados não podem ser editados." };
  }

  const parsedItems = parseItems(formData);
  if (parsedItems.error || !parsedItems.items) return { error: parsedItems.error ?? "Adicione pelo menos um item." };

  const parsed = quoteSchema.safeParse({ ...quoteInput(formData), items: parsedItems.items });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const customer = await db.customer.findFirst({
    where: { id: parsed.data.customerId, companyId },
    select: { id: true },
  });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  const items = validateItems(parsed.data.items);
  if (!items) return { fieldErrors: { items: "Verifique descrição, quantidade e valor de cada item." } };

  const discountCents = parseMoneyCents(parsed.data.discount);
  if (discountCents === null) return { fieldErrors: { discount: "Desconto inválido." } };
  const totals = computeTotals(items, discountCents);
  if (discountCents > totals.subtotalCents) return { fieldErrors: { discount: "Desconto maior que o subtotal." } };
  if (totals.subtotalCents > MAX_INT || totals.totalCents > MAX_INT) {
    return { fieldErrors: { items: "O valor total do orçamento excede o limite permitido." } };
  }

  const validUntil = parsed.data.validUntil ? zonedDateTimeToUtc(parsed.data.validUntil, "23:59") : null;

  let updated: boolean;
  try {
    updated = await db.$transaction(async (tx) => {
      const result = await tx.quote.updateMany({
        where: { id, companyId, status: existing.status },
        data: {
          customerId: customer.id,
          validUntil,
          notes: parsed.data.notes || null,
          subtotalCents: totals.subtotalCents,
          discountCents: totals.discountCents,
          totalCents: totals.totalCents,
        },
      });
      if (result.count !== 1) return false;

      await tx.quoteItem.deleteMany({ where: { quoteId: id } });
      await tx.quoteItem.createMany({
        data: items.map((item) => ({
          quoteId: id,
          description: item.description,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          totalCents: Math.round(item.quantity * item.unitPriceCents),
        })),
      });
      return true;
    });
  } catch {
    // Mesmo tratamento do create: overflow de Int ou falha de concorrência
    // viram mensagem amigável em vez de erro 500.
    return { error: "Não foi possível salvar o orçamento. Tente novamente." };
  }
  if (!updated) {
    return { error: "O orçamento foi alterado por outra operação. Atualize a página e tente novamente." };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "quote.updated",
    entity: "Quote",
    entityId: id,
    metadata: { totalCents: totals.totalCents },
  });

  revalidatePath("/orcamentos");
  revalidatePath(`/orcamentos/${id}`);
  redirect(`/orcamentos/${id}?salvo=1`);
}

const ALLOWED_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  RASCUNHO: ["ENVIADO", "AGUARDANDO"],
  ENVIADO: ["AGUARDANDO", "APROVADO", "RECUSADO", "EXPIRADO"],
  AGUARDANDO: ["APROVADO", "RECUSADO", "EXPIRADO"],
  APROVADO: [],
  RECUSADO: ["RASCUNHO"],
  EXPIRADO: ["RASCUNHO"],
};

export async function updateQuoteStatusAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("ORCAMENTOS");
  const parsed = quoteStatusSchema.safeParse({
    id: formData.get("id"),
    status: formData.get("status"),
  });
  if (!parsed.success) return { error: "Status inválido." };

  const companyId = session.membership.companyId;
  const quote = await db.quote.findFirst({
    where: { id: parsed.data.id, companyId },
    include: { customer: { select: { name: true } } },
  });
  if (!quote) return { error: "Orçamento não encontrado." };
  if (!isManager(session.membership.role) && quote.createdById !== session.user.id) {
    return { error: "Você não tem permissão para alterar este orçamento." };
  }

  const next = parsed.data.status as QuoteStatus;
  if (next === quote.status) return { success: "Status já está atualizado." };

  if (!ALLOWED_TRANSITIONS[quote.status].includes(next)) {
    return { error: "Transição de status não permitida para este orçamento." };
  }

  if ((next === "RECUSADO" || next === "APROVADO") && !isManager(session.membership.role)) {
    return { error: "Somente proprietário ou administrador pode aprovar ou recusar orçamentos." };
  }

  const updated = await db.quote.updateMany({
    where: { id: quote.id, companyId, status: quote.status },
    data: {
      status: next,
      ...(next === "ENVIADO" ? { sentAt: new Date() } : {}),
      ...(next === "APROVADO" || next === "RECUSADO" ? { decidedAt: new Date() } : {}),
      ...(next === "RASCUNHO" ? { decidedAt: null, sentAt: null } : {}),
    },
  });
  if (updated.count !== 1) {
    return { error: "O orçamento foi alterado por outra operação. Atualize a página e tente novamente." };
  }

  if (next === "APROVADO") {
    await db.customer.updateMany({
      where: { id: quote.customerId, companyId },
      data: { lastInteractionAt: new Date() },
    });
    await notifyCompany({
      companyId,
      type: "ORCAMENTO",
      title: "Orçamento aprovado",
      message: `${quote.customer.name} aprovou o orçamento #${String(quote.number).padStart(4, "0")}.`,
      link: `/orcamentos/${quote.id}`,
      priority: "ALTA",
    });
  }

  if (next === "RECUSADO" || next === "EXPIRADO") {
    await upsertReminder({
      companyId,
      sourceKey: `quote-followup:${quote.id}`,
      type: "ORCAMENTO",
      title: `Revisar orçamento #${String(quote.number).padStart(4, "0")}`,
      description: `Orçamento de ${quote.customer.name} ${next === "RECUSADO" ? "foi recusado" : "venceu"}. Avalie uma nova proposta.`,
      priority: "MEDIA",
      relatedType: "Quote",
      relatedId: quote.id,
      createdById: session.user.id,
    });
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "quote.status_changed",
    entity: "Quote",
    entityId: quote.id,
    metadata: { from: quote.status, to: next },
  });

  revalidatePath("/orcamentos");
  revalidatePath(`/orcamentos/${quote.id}`);
  revalidatePath("/painel");
  revalidatePath("/lembretes");
  return { success: `Status alterado para ${next.toLowerCase()}.` };
}
