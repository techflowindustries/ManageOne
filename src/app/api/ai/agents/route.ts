import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { isManager } from "@/lib/permissions";
import {
  defaultSpecializedAgentRegistry,
  getCompanyAgentMetrics,
  loadCompanyAgentOverrides,
  SPECIALIZED_AGENT_IDS,
  specializedToolRegistry,
} from "@/lib/ai/agents";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const updateAgentConfigSchema = z.strictObject({
  agentId: z.enum(SPECIALIZED_AGENT_IDS),
  enabled: z.boolean(),
  maxTokens: z.number().int().min(150).max(1500).nullable().optional(),
  temperature: z.number().min(0).max(1).nullable().optional(),
  contextLimit: z.number().int().min(2).max(16).nullable().optional(),
});

/**
 * Lista os 12 Agentes Especializados do Manage One e sua disponibilidade real
 * para a empresa e perfil autenticados na sessão.
 */
export async function GET() {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  const overrides = await loadCompanyAgentOverrides(ctx.companyId);
  const agents = defaultSpecializedAgentRegistry.listForContext(ctx, overrides);
  const metrics = isManager(ctx.role)
    ? await getCompanyAgentMetrics(ctx.companyId, 30)
    : null;

  return jsonNoStore(
    {
      ok: true,
      stage: 2,
      totalAgents: agents.length,
      availableCount: agents.filter((a) => a.available).length,
      agents,
      tools: specializedToolRegistry.list(),
      metrics,
    },
    200,
  );
}

/**
 * Permite que Proprietários/Administradores ativem, desativem ou ajustem limites
 * de um agente especializado para sua empresa (`AiAgentConfig`).
 */
export async function PATCH(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  if (!isManager(ctx.role)) {
    return jsonNoStore(
      {
        ok: false,
        code: "FORBIDDEN",
        message: "Apenas Proprietários e Administradores podem configurar agentes especializados.",
      },
      403,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." },
      400,
    );
  }

  const parsed = updateAgentConfigSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Parâmetros inválidos para configuração do agente." },
      400,
    );
  }

  const { agentId, enabled, maxTokens, temperature, contextLimit } = parsed.data;

  const saved = await db.aiAgentConfig.upsert({
    where: { companyId_agentId: { companyId: ctx.companyId, agentId } },
    create: {
      companyId: ctx.companyId,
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
  });

  await audit({
    companyId: ctx.companyId,
    actorUserId: ctx.userId,
    action: "ai.agent_config_updated",
    entity: "AiAgentConfig",
    entityId: saved.id,
    metadata: { agentId, enabled },
  });

  const overrides = await loadCompanyAgentOverrides(ctx.companyId);
  const updated = defaultSpecializedAgentRegistry
    .listForContext(ctx, overrides)
    .find((a) => a.agentId === agentId);

  return jsonNoStore({ ok: true, agent: updated }, 200);
}
