import { z } from "zod";
import { SPECIALIZED_AGENT_IDS } from "@/lib/ai/agents";
import {
  AUTONOMOUS_TASK_STATUSES,
  autonomousOperationsEngine,
  type AutonomousTaskStatus,
} from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const submitTaskSchema = z.strictObject({
  request: z.string().trim().min(3).max(1200),
  agentId: z.enum(SPECIALIZED_AGENT_IDS).nullable().optional(),
  idempotencyKey: z.string().trim().min(4).max(120).nullable().optional(),
  source: z.enum(["UI", "API", "IA_CHAT"]).optional(),
  explicitOperation: z
    .strictObject({
      operationId: z.string().trim().min(2).max(80),
      parameters: z.record(z.string(), z.unknown()),
      description: z.string().trim().max(160).optional(),
    })
    .nullable()
    .optional(),
});

export async function GET(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  const { searchParams } = new URL(request.url);
  const rawStatus = searchParams.get("status");
  const status =
    rawStatus && (AUTONOMOUS_TASK_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as AutonomousTaskStatus)
      : undefined;
  const limit = Number(searchParams.get("limit") ?? 25);
  const offset = Number(searchParams.get("offset") ?? 0);

  const [stats, taskPage] = await Promise.all([
    autonomousOperationsEngine.getDashboardStats(ctx.companyId),
    autonomousOperationsEngine.listTasks(ctx.companyId, {
      status,
      limit: Number.isFinite(limit) ? limit : 25,
      offset: Number.isFinite(offset) ? offset : 0,
    }),
  ]);

  return jsonNoStore(
    { ok: true, stage: 3, stats, tasks: taskPage.items, pagination: taskPage.pagination },
    200,
  );
}

export async function POST(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." }, 400);
  }

  const parsed = submitTaskSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Parâmetros inválidos para criação da tarefa autônoma." },
      400,
    );
  }

  const result = await autonomousOperationsEngine.submitRequest({
    ctx: auth.data.ctx,
    request: parsed.data.request,
    explicitAgentId: parsed.data.agentId ?? null,
    explicitOperation: parsed.data.explicitOperation ?? null,
    idempotencyKey: parsed.data.idempotencyKey ?? null,
    source: parsed.data.source ?? "API",
  });

  if (!result.ok) {
    const status =
      result.code === "CONCURRENCY_LIMIT_EXCEEDED" || result.code === "DAILY_LIMIT_EXCEEDED"
        ? 429
        : result.code === "EMERGENCY_STOP" || result.code === "POLICY_DISABLED"
          ? 403
          : 400;
    return jsonNoStore(result, status);
  }

  return jsonNoStore(result, 201);
}
