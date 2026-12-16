import { z } from "zod";
import { createConversation, listConversations } from "@/lib/ai/core";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const createConversationSchema = z.strictObject({
  title: z.string().trim().min(1).max(80).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const rawLimit = Number(url.searchParams.get("limit") ?? 20);
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;

  const conversations = await listConversations(
    { companyId: auth.data.ctx.companyId, userId: auth.data.ctx.userId },
    limit,
  );

  return jsonNoStore({ ok: true, conversations }, 200);
}

export async function POST(request: Request) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  let body: unknown = {};
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > 0) {
    try {
      body = await request.json();
    } catch {
      return jsonNoStore(
        { ok: false, code: "INVALID_INPUT", message: "Corpo JSON inválido." },
        400,
      );
    }
  }

  const parsed = createConversationSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Dados inválidos para criar conversa." },
      400,
    );
  }

  const conversation = await createConversation(
    { companyId: auth.data.ctx.companyId, userId: auth.data.ctx.userId },
    { title: parsed.data.title },
  );

  return jsonNoStore({ ok: true, conversation }, 201);
}
