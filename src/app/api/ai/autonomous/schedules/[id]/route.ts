import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { isManager } from "@/lib/permissions";
import { recordAutonomousAudit } from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const patchScheduleSchema = z.strictObject({
  enabled: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  if (!isManager(ctx.role)) {
    return jsonNoStore(
      { ok: false, code: "FORBIDDEN", message: "Apenas gestores podem alterar automações agendadas." },
      403,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." }, 400);
  }

  const parsed = patchScheduleSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Informe `enabled: boolean`." }, 400);
  }

  const { id } = await context.params;
  const existing = await db.autonomousSchedule.findFirst({
    where: { id, companyId: ctx.companyId },
    select: { id: true, name: true, enabled: true },
  });
  if (!existing) {
    return jsonNoStore({ ok: false, code: "NOT_FOUND", message: "Automação não encontrada." }, 404);
  }

  const updated = await db.autonomousSchedule.update({
    where: { id: existing.id },
    data: {
      enabled: parsed.data.enabled,
      ...(parsed.data.enabled ? { nextRunAt: new Date() } : {}),
    },
  });

  await recordAutonomousAudit({
    correlationId: randomUUID(),
    companyId: ctx.companyId,
    actorUserId: ctx.userId,
    action: parsed.data.enabled ? "schedule_resumed" : "schedule_paused",
    outcome: "SUCCESS",
    previousState: { enabled: existing.enabled },
    nextState: { enabled: updated.enabled },
  });

  return jsonNoStore({ ok: true, schedule: updated }, 200);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { ctx } = auth.data;
  if (!isManager(ctx.role)) {
    return jsonNoStore(
      { ok: false, code: "FORBIDDEN", message: "Apenas gestores podem remover automações." },
      403,
    );
  }

  const { id } = await context.params;
  const deleted = await db.$transaction(async (tx) => {
    await tx.autonomousTask.updateMany({
      where: { companyId: ctx.companyId, scheduleId: id },
      data: { scheduleId: null },
    });
    return tx.autonomousSchedule.deleteMany({
      where: { id, companyId: ctx.companyId },
    });
  });
  if (deleted.count === 0) {
    return jsonNoStore({ ok: false, code: "NOT_FOUND", message: "Automação não encontrada." }, 404);
  }

  await recordAutonomousAudit({
    correlationId: randomUUID(),
    companyId: ctx.companyId,
    actorUserId: ctx.userId,
    action: "schedule_deleted",
    outcome: "SUCCESS",
    parameters: { scheduleId: id },
  });

  return jsonNoStore({ ok: true, deletedId: id }, 200);
}
