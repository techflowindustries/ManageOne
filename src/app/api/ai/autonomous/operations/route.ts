import { autonomousOperationsEngine } from "@/lib/ai/autonomous";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const operations = autonomousOperationsEngine.listOperations();
  return jsonNoStore(
    {
      ok: true,
      stage: 3,
      total: operations.length,
      availableCount: operations.filter((o) => o.available).length,
      operations,
    },
    200,
  );
}
