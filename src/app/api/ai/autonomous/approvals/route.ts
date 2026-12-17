import {
  AUTONOMOUS_APPROVAL_STATUSES,
  autonomousOperationsEngine,
  type AutonomousApprovalStatus,
} from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const rawStatus = searchParams.get("status");
  const status =
    rawStatus && (AUTONOMOUS_APPROVAL_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as AutonomousApprovalStatus)
      : undefined;
  const rawLimit = Number(searchParams.get("limit") ?? 40);
  const rawOffset = Number(searchParams.get("offset") ?? 0);

  const page = await autonomousOperationsEngine.listApprovals(
    auth.data.ctx.companyId,
    status,
    {
      limit: Number.isFinite(rawLimit) ? rawLimit : 40,
      offset: Number.isFinite(rawOffset) ? rawOffset : 0,
    },
  );

  return jsonNoStore(
    { ok: true, approvals: page.items, pagination: page.pagination },
    200,
  );
}
