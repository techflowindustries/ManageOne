"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { parseMoneyCents, zonedDateTimeToUtc } from "@/lib/format";
import { crmOpportunitySchema, crmStageSchema, customerTagLinkSchema, customerTagSchema } from "@/lib/validation/business";
import { toFieldErrors } from "@/lib/validation/form";
import type { ActionState } from "@/lib/action-state";
import type { CrmStage } from "@prisma/client";

const MAX_INT = 2_147_483_647;
const TERMINAL_STAGES: CrmStage[] = ["GANHO", "PERDIDO"];

function revalidateCrm() {
  revalidatePath("/crm");
  revalidatePath("/painel");
}

export async function createOpportunityAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("CRM");
  const companyId = session.membership.companyId;

  const parsed = crmOpportunitySchema.safeParse({
    customerId: formData.get("customerId"),
    title: formData.get("title"),
    value: formData.get("value") ?? "",
    probability: formData.get("probability") ?? 0,
    expectedCloseDate: formData.get("expectedCloseDate") ?? "",
    source: formData.get("source") ?? "",
    notes: formData.get("notes") ?? "",
    ownerId: formData.get("ownerId") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const data = parsed.data;
  const valueCents = parseMoneyCents(data.value);
  if (valueCents === null || valueCents > MAX_INT) {
    return { fieldErrors: { value: "Valor inválido." } };
  }

  const customer = await db.customer.findFirst({
    where: { id: data.customerId, companyId },
    select: { id: true },
  });
  if (!customer) return { fieldErrors: { customerId: "Cliente não encontrado nesta empresa." } };

  if (data.ownerId) {
    const owner = await db.membership.findFirst({
      where: { companyId, userId: data.ownerId, active: true },
      select: { userId: true },
    });
    if (!owner) return { fieldErrors: { ownerId: "Responsável não é membro ativo desta empresa." } };
  }

  const opportunity = await db.crmOpportunity.create({
    data: {
      companyId,
      customerId: customer.id,
      title: data.title,
      valueCents,
      probability: data.probability,
      expectedCloseDate: data.expectedCloseDate ? zonedDateTimeToUtc(data.expectedCloseDate, "23:59") : null,
      source: data.source || null,
      notes: data.notes || null,
      ownerId: data.ownerId || null,
      createdById: session.user.id,
    },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "crm_opportunity.created",
    entity: "CrmOpportunity",
    entityId: opportunity.id,
    metadata: { valueCents },
  });

  revalidateCrm();
  return { success: "Oportunidade criada." };
}

export async function updateOpportunityStageAction(formData: FormData): Promise<void> {
  const session = await requireModule("CRM");
  const companyId = session.membership.companyId;

  const parsed = crmStageSchema.safeParse({
    id: formData.get("id"),
    stage: formData.get("stage"),
  });
  if (!parsed.success) return;

  const current = await db.crmOpportunity.findFirst({
    where: { id: parsed.data.id, companyId },
    select: { id: true, stage: true },
  });
  if (!current) return;

  const nextStage = parsed.data.stage;
  const closedAt = TERMINAL_STAGES.includes(nextStage) ? new Date() : null;

  // Update condicional evita sobrescrever mudança concorrente de estágio.
  const changed = await db.crmOpportunity.updateMany({
    where: { id: current.id, companyId, stage: current.stage },
    data: { stage: nextStage, closedAt },
  });
  if (changed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "crm_opportunity.stage_changed",
    entity: "CrmOpportunity",
    entityId: current.id,
    metadata: { from: current.stage, to: nextStage },
  });
  revalidateCrm();
}

export async function createCustomerTagAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("CRM");
  const companyId = session.membership.companyId;

  const parsed = customerTagSchema.safeParse({
    name: formData.get("name"),
    color: formData.get("color") || "#2563eb",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const duplicate = await db.customerTag.findFirst({
    where: { companyId, name: parsed.data.name },
    select: { id: true },
  });
  if (duplicate) return { fieldErrors: { name: "Já existe uma tag com este nome." } };

  const tag = await db.customerTag.create({
    data: { companyId, name: parsed.data.name, color: parsed.data.color },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer_tag.created",
    entity: "CustomerTag",
    entityId: tag.id,
  });
  revalidateCrm();
  return { success: "Tag criada." };
}

export async function assignCustomerTagAction(formData: FormData): Promise<void> {
  const session = await requireModule("CRM");
  const companyId = session.membership.companyId;

  const parsed = customerTagLinkSchema.safeParse({
    customerId: formData.get("customerId"),
    tagId: formData.get("tagId"),
  });
  if (!parsed.success) return;

  // Ambos precisam pertencer à empresa da sessão.
  const [customer, tag] = await Promise.all([
    db.customer.findFirst({ where: { id: parsed.data.customerId, companyId }, select: { id: true } }),
    db.customerTag.findFirst({ where: { id: parsed.data.tagId, companyId }, select: { id: true } }),
  ]);
  if (!customer || !tag) return;

  const existing = await db.customerTagLink.findFirst({
    where: { companyId, customerId: customer.id, tagId: tag.id },
    select: { id: true },
  });
  if (existing) return;

  const link = await db.customerTagLink.create({
    data: { companyId, customerId: customer.id, tagId: tag.id },
  });
  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer_tag.assigned",
    entity: "CustomerTagLink",
    entityId: link.id,
    metadata: { customerId: customer.id, tagId: tag.id },
  });
  revalidateCrm();
}

export async function removeCustomerTagAction(formData: FormData): Promise<void> {
  const session = await requireModule("CRM");
  const companyId = session.membership.companyId;

  const parsed = customerTagLinkSchema.safeParse({
    customerId: formData.get("customerId"),
    tagId: formData.get("tagId"),
  });
  if (!parsed.success) return;

  const removed = await db.customerTagLink.deleteMany({
    where: { companyId, customerId: parsed.data.customerId, tagId: parsed.data.tagId },
  });
  if (removed.count < 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "customer_tag.removed",
    entity: "CustomerTagLink",
    entityId: `${parsed.data.customerId}:${parsed.data.tagId}`,
    metadata: { customerId: parsed.data.customerId, tagId: parsed.data.tagId },
  });
  revalidateCrm();
}
