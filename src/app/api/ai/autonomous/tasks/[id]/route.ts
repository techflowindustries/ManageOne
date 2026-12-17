import { z } from "zod";
import { autonomousOperationsEngine } from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const taskActionSchema = z.strictObject({
  action: z.enum(["cancel"]),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const task = await autonomousOperationsEngine.getTaskDetail(auth.data.ctx.companyId, id);
  if (!task) {
    return jsonNoStore({ ok: false, code: "NOT_FOUND", message: "Tarefa não encontrada." }, 404);
  }

  return jsonNoStore({ ok: true, task }, 200);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." }, 400);
  }

  const parsed = taskActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Ação inválida." }, 400);
  }

  const { id } = await context.params;
  const result = await autonomousOperationsEngine.cancelTask(auth.data.ctx, id);
  if (!result.ok) {
    return jsonNoStore({ ok: false, code: "CANNOT_CANCEL", message: result.message }, 400);
  }

  return jsonNoStore({ ok: true, taskId: id, status: "CANCELLED" }, 200);
}
