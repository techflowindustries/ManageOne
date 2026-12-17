"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireManager } from "@/lib/auth/guards";
import { audit } from "@/lib/audit";
import { toFieldErrors } from "@/lib/validation/form";
import {
  aiAvailabilitySchema,
  aiRolePermissionSchema,
  updateAiAgentConfigSchema,
} from "@/lib/validation/ai-governance";
import type { ActionState } from "@/lib/action-state";

const PATH = "/configuracoes/ia";

/**
 * Lê um booleano explícito do formulário. Ausente ou fora dos valores aceitos
 * vira `undefined` para o Zod recusar — nunca interpretado como "false".
 */
function parseBoolean(value: FormDataEntryValue | null): boolean | undefined {
  if (value === null) return undefined;
  const raw = String(value).trim().toLowerCase();
  if (raw === "true" || raw === "on" || raw === "1") return true;
  if (raw === "false" || raw === "off" || raw === "0") return false;
  return undefined;
}

/** Campo numérico opcional: vazio limpa o override (`null`); omitido não altera. */
function parseOptionalNumber(value: FormDataEntryValue | null): number | null | undefined {
  if (value === null) return undefined;
  const raw = String(value).trim();
  if (raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * Ativa/desativa o uso da IA na empresa (`AiSettings.enabled`). A empresa vem
 * sempre da sessão; nenhum companyId de formulário é aceito.
 */
export async function updateAiAvailabilityAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = aiAvailabilitySchema.safeParse({
    enabled: parseBoolean(formData.get("enabled")),
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const enabled = parsed.data.enabled;
  const saved = await db.aiSettings.upsert({
    where: { companyId },
    create: { companyId, enabled },
    update: { enabled },
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "ai.settings_updated",
    entity: "AiSettings",
    entityId: saved.id,
    metadata: { enabled },
  });

  revalidatePath(PATH);
  revalidatePath("/ia");
  return {
    success: enabled ? "Uso da IA habilitado para a empresa." : "Uso da IA desativado para a empresa.",
  };
}

/**
 * Permite ou bloqueia a IA por perfil (`AiPermissionSetting.canUseAi`),
 * preservando os demais campos já configurados do registro.
 */
export async function updateAiRolePermissionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = aiRolePermissionSchema.safeParse({
    role: String(formData.get("role") ?? "").trim(),
    canUseAi: parseBoolean(formData.get("canUseAi")),
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const { role, canUseAi } = parsed.data;
  const saved = await db.aiPermissionSetting.upsert({
    where: { companyId_role: { companyId, role } },
    create: { companyId, role, canUseAi },
    update: { canUseAi },
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "ai.permission_updated",
    entity: "AiPermissionSetting",
    entityId: saved.id,
    metadata: { role, canUseAi },
  });

  revalidatePath(PATH);
  revalidatePath("/ia");
  return {
    success: canUseAi
      ? "Permissão de IA liberada para o perfil."
      : "Permissão de IA bloqueada para o perfil.",
  };
}

/**
 * Ativa/desativa um agente especializado ou ajusta seus limites
 * (`AiAgentConfig`), usando o mesmo contrato estrito do `PATCH /api/ai/agents`.
 */
export async function updateAiAgentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const parsed = updateAiAgentConfigSchema.safeParse({
    agentId: String(formData.get("agentId") ?? "").trim(),
    enabled: parseBoolean(formData.get("enabled")),
    maxTokens: parseOptionalNumber(formData.get("maxTokens")),
    temperature: parseOptionalNumber(formData.get("temperature")),
    contextLimit: parseOptionalNumber(formData.get("contextLimit")),
  });
  if (!parsed.success) {
    return { fieldErrors: toFieldErrors(parsed.error.issues), error: "Revise os campos destacados." };
  }

  const { agentId, enabled, maxTokens, temperature, contextLimit } = parsed.data;
  const saved = await db.aiAgentConfig.upsert({
    where: { companyId_agentId: { companyId, agentId } },
    create: {
      companyId,
      agentId,
      enabled,
      maxTokens: maxTokens ?? null,
      temperature: temperature ?? null,
      contextLimit: contextLimit ?? null,
    },
    update: {
      enabled,
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(contextLimit !== undefined ? { contextLimit } : {}),
    },
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "ai.agent_config_updated",
    entity: "AiAgentConfig",
    entityId: saved.id,
    metadata: { agentId, enabled },
  });

  revalidatePath(PATH);
  revalidatePath("/ia");
  return { success: "Configuração do agente salva." };
}
