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

  const approvals = await autonomousOperationsEngine.listApprovals(
    auth.data.ctx.companyId,
    status,
  );

  return jsonNoStore({ ok: true, approvals }, 200);
}
