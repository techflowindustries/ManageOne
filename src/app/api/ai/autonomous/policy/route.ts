import { z } from "zod";
import { isManager } from "@/lib/permissions";
import { SPECIALIZED_AGENT_IDS } from "@/lib/ai/agents";
import {
  autonomousOperationsEngine,
  type AutonomyLevel,
} from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const updatePolicySchema = z.strictObject({
  autonomyLevel: z.number().int().min(0).max(3).optional(),
  enabled: z.boolean().optional(),
  emergencyStop: z.boolean().optional(),
  allowedAgents: z.array(z.enum(SPECIALIZED_AGENT_IDS)).max(12).optional(),
  allowedOperations: z.array(z.string().trim().min(2).max(80)).max(40).optional(),
  approvalRequiredOps: z.array(z.string().trim().min(2).max(80)).max(40).optional(),
  maxFinancialCents: z.number().int().min(0).max(100_000_000).optional(),
  maxQuantityPerOperation: z.number().int().min(1).max(500).optional(),
  maxConcurrentTasks: z.number().int().min(1).max(10).optional(),
  maxStepsPerPlan: z.number().int().min(1).max(6).optional(),
  maxDailyExecutions: z.number().int().min(1).max(200).optional(),
  maxScheduledAutomations: z.number().int().min(1).max(30).optional(),
  allowedHoursStart: z.number().int().min(0).max(23).optional(),
  allowedHoursEnd: z.number().int().min(0).max(23).optional(),
  allowedDaysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  approverRoles: z
    .array(z.enum(["PROPRIETARIO", "ADMINISTRADOR", "FUNCIONARIO"]))
    .min(1)
    .max(3)
    .optional(),
  notifyOnApproval: z.boolean().optional(),
  notifyOnCompletion: z.boolean().optional(),
  notifyOnFailure: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const policy = await autonomousOperationsEngine.getCompanyPolicy(auth.data.ctx.companyId);
  return jsonNoStore({ ok: true, policy }, 200);
}

export async function PATCH(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  if (!isManager(ctx.role)) {
    return jsonNoStore(
      {
        ok: false,
        code: "FORBIDDEN",
        message: "Apenas Proprietários e Administradores podem alterar políticas de autonomia.",
      },
      403,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." }, 400);
  }

  const parsed = updatePolicySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Parâmetros inválidos para política de autonomia." },
      400,
    );
  }

  const updated = await autonomousOperationsEngine.updateCompanyPolicy(ctx, {
    ...parsed.data,
    autonomyLevel:
      parsed.data.autonomyLevel !== undefined
        ? (parsed.data.autonomyLevel as AutonomyLevel)
        : undefined,
  });

  return jsonNoStore({ ok: true, policy: updated }, 200);
}
