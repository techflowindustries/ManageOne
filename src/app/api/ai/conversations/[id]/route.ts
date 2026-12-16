import { archiveConversation, getConversationById } from "@/lib/ai/core";
import { jsonNoStore, requireAiApiSession } from "@/app/api/ai/_auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id || id.length > 120) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Identificador de conversa inválido." },
      400,
    );
  }

  const conversation = await getConversationById(
    { companyId: auth.data.ctx.companyId, userId: auth.data.ctx.userId },
    id,
  );

  if (!conversation) {
    return jsonNoStore(
      { ok: false, code: "CONVERSATION_NOT_FOUND", message: "Conversa não encontrada." },
      404,
    );
  }

  return jsonNoStore({ ok: true, conversation }, 200);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAiApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id || id.length > 120) {
    return jsonNoStore(
      { ok: false, code: "INVALID_INPUT", message: "Identificador de conversa inválido." },
      400,
    );
  }

  const archived = await archiveConversation(
    { companyId: auth.data.ctx.companyId, userId: auth.data.ctx.userId },
    id,
  );

  if (!archived) {
    return jsonNoStore(
      { ok: false, code: "CONVERSATION_NOT_FOUND", message: "Conversa não encontrada." },
      404,
    );
  }

  return jsonNoStore({ ok: true, archived: true }, 200);
}
