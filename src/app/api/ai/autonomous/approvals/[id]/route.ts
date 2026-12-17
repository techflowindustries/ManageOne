import { z } from "zod";
import { autonomousOperationsEngine } from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const decisionSchema = z.strictObject({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().max(300).optional(),
});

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

  const parsed = decisionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Informe `decision: approve | reject`." },
      400,
    );
  }

  const { id } = await context.params;

  if (parsed.data.decision === "approve") {
    const result = await autonomousOperationsEngine.approveAndResume(auth.data.ctx, id);
    if (!result.ok) {
      const status =
        result.code === "NOT_FOUND"
          ? 404
          : result.code === "FORBIDDEN"
            ? 403
            : 409;
      return jsonNoStore(result, status);
    }
    return jsonNoStore(result, 200);
  }

  const result = await autonomousOperationsEngine.rejectApproval(
    auth.data.ctx,
    id,
    parsed.data.reason,
  );
  if (!result.ok) {
    const status =
      result.code === "NOT_FOUND"
        ? 404
        : result.code === "FORBIDDEN"
          ? 403
          : 409;
    return jsonNoStore(result, status);
  }
  return jsonNoStore(result, 200);
}
