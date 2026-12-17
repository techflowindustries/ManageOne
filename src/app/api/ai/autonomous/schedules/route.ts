import { z } from "zod";
import { SPECIALIZED_AGENT_IDS } from "@/lib/ai/agents";
import { isManager } from "@/lib/permissions";
import {
  AUTONOMOUS_SCHEDULE_FREQUENCIES,
  autonomousOperationsEngine,
  isValidIanaTimeZone,
} from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const createScheduleSchema = z.strictObject({
  name: z.string().trim().min(3).max(100),
  description: z.string().trim().max(240).optional(),
  requestPrompt: z.string().trim().min(5).max(800),
  agentId: z.enum(SPECIALIZED_AGENT_IDS),
  frequency: z.enum(AUTONOMOUS_SCHEDULE_FREQUENCIES),
  timezone: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .refine((tz) => isValidIanaTimeZone(tz), {
      message: "Timezone IANA inválido.",
    })
    .optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  maxRuns: z.number().int().min(1).max(365).nullable().optional(),
});

export async function GET(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const rawLimit = Number(searchParams.get("limit") ?? 30);
  const rawOffset = Number(searchParams.get("offset") ?? 0);

  const page = await autonomousOperationsEngine.listSchedules(auth.data.ctx.companyId, {
    limit: Number.isFinite(rawLimit) ? rawLimit : 30,
    offset: Number.isFinite(rawOffset) ? rawOffset : 0,
  });
  return jsonNoStore(
    { ok: true, schedules: page.items, pagination: page.pagination },
    200,
  );
}

export async function POST(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  if (!isManager(auth.data.ctx.role)) {
    return jsonNoStore(
      { ok: false, code: "FORBIDDEN", message: "Apenas gestores podem criar automações agendadas." },
      403,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." }, 400);
  }

  const parsed = createScheduleSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Parâmetros inválidos para agendamento." },
      400,
    );
  }

  const result = await autonomousOperationsEngine.createSchedule({
    ctx: auth.data.ctx,
    name: parsed.data.name,
    description: parsed.data.description,
    requestPrompt: parsed.data.requestPrompt,
    agentId: parsed.data.agentId,
    frequency: parsed.data.frequency,
    timezone: parsed.data.timezone,
    startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : undefined,
    endsAt: parsed.data.endsAt ? new Date(parsed.data.endsAt) : null,
    maxRuns: parsed.data.maxRuns ?? null,
  });

  if (!result.ok) {
    return jsonNoStore(result, 400);
  }

  return jsonNoStore({ ok: true, schedule: result.schedule }, 201);
}
