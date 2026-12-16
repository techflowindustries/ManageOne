import { isManager } from "@/lib/permissions";
import { getAiUsage } from "@/lib/services/ai";
import {
  buildAiPermissionProfile,
  defaultAgentRegistry,
  defaultToolRegistry,
  getAiPublicConfig,
  getCompanyAiMetrics,
} from "@/lib/ai/core";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Diagnóstico autenticado do Manage One Intelligence Core.
 * Nunca expõe chaves de API, segredos ou variáveis sensíveis.
 */
export async function GET() {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  const publicConfig = getAiPublicConfig();
  const usage = await getAiUsage(ctx.companyId);
  const permissions = buildAiPermissionProfile(ctx);

  const metrics = isManager(ctx.role)
    ? await getCompanyAiMetrics(ctx.companyId, { days: 30 }).catch(() => null)
    : null;

  return jsonNoStore(
    {
      ok: true,
      core: {
        name: "Manage One Intelligence Core",
        stage: 1,
        configured: publicConfig.configured,
        provider: publicConfig.provider,
        model: publicConfig.model || null,
        contextLimit: publicConfig.contextLimit,
        maxTokens: publicConfig.maxTokens,
        temperature: publicConfig.temperature,
      },
      usage,
      permissions: {
        canUseAi: permissions.canUseAi,
        canReadModules: permissions.canReadModules,
        canExecuteWriteTools: permissions.canExecuteWriteTools,
        requireApprovalForWrites: permissions.requireApprovalForWrites,
      },
      agents: {
        registered: defaultAgentRegistry.listRegistered(),
        planned: defaultAgentRegistry.listPlannedDomains().map((a) => ({
          id: a.id,
          domain: a.domain,
          name: a.name,
          status: a.status,
        })),
      },
      tools: defaultToolRegistry.list(),
      metrics,
    },
    200,
  );
}
