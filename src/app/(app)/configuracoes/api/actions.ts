"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { generateApiKeyToken } from "@/lib/security/api-keys";
import { toFieldErrors } from "@/lib/validation/form";
import { apiKeyIdSchema, apiKeySchema } from "@/lib/validation/platform";
import { CURRENT_PLAN, isApiKeyLimitReached, resolvePlan } from "@/lib/plans";
import type { ActionState } from "@/lib/action-state";

const PATH = "/configuracoes/api";

export async function createApiKeyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const scopes = Array.from(
    new Set(formData.getAll("scopes").map((value) => String(value))),
  );
  const parsed = apiKeySchema.safeParse({
    name: String(formData.get("name") ?? ""),
    scopes,
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const subscription = await db.subscription.findUnique({
    where: { companyId },
    select: { plan: true },
  });
  // Sem assinatura registrada, usa o plano vigente; com assinatura em código
  // desconhecido, falha fechado em vez de conceder limites por engano.
  const plan = resolvePlan(subscription?.plan ?? CURRENT_PLAN.code);
  if (!plan) {
    return {
      error:
        "O plano registrado para a empresa não está no catálogo atual. Fale com o suporte antes de criar novas chaves de API.",
    };
  }

  const generated = await generateApiKeyToken();
  // Contagem e criação na mesma transação com lock da empresa: duas abas
  // simultâneas não conseguem ultrapassar o limite de chaves ativas.
  const created = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Company" WHERE "id" = ${companyId} FOR UPDATE`;
    const activeCount = await tx.apiKey.count({
      where: { companyId, active: true, revokedAt: null },
    });
    if (isApiKeyLimitReached(activeCount, plan)) return null;
    return tx.apiKey.create({
      data: {
        companyId,
        name: parsed.data.name,
        keyPrefix: generated.prefix,
        keyHash: generated.hash,
        scopes: parsed.data.scopes,
        createdById: session.user.id,
      },
      select: { id: true },
    });
  });
  if (!created) {
    return {
      error: `Limite de ${plan.maxActiveApiKeys} chaves ativas por empresa. Revogue uma chave antes de criar outra.`,
    };
  }

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "api_key.created",
    entity: "ApiKey",
    entityId: created.id,
    metadata: {
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      keyPrefix: generated.prefix,
    },
  });

  revalidatePath(PATH);
  return {
    success: "Chave criada. Copie o token agora: ele não será exibido novamente.",
    revealedSecret: generated.token,
  };
}

export async function revokeApiKeyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = apiKeyIdSchema.safeParse({ keyId: String(formData.get("keyId") ?? "") });
  if (!parsed.success) return { error: "Chave inválida." };

  const revoked = await db.apiKey.updateMany({
    where: { id: parsed.data.keyId, companyId, active: true, revokedAt: null },
    data: { active: false, revokedAt: new Date() },
  });
  if (revoked.count === 0) return { error: "Chave não encontrada ou já revogada." };

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "api_key.revoked",
    entity: "ApiKey",
    entityId: parsed.data.keyId,
  });

  revalidatePath(PATH);
  return { success: "Chave revogada. Novas requisições com ela serão recusadas." };
}
